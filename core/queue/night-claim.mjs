// Ported from <upstream> scripts/ops/lib/night-claim.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// scripts/ops/lib/night-claim.mjs — NOC-1: čistá rozhodnutí noční směny (rezervace issue, platnost revize zadání, citlivé cesty, štítky po práci).
// Bez sítě; čte jen deploy/work-queue.json a deploy/risk.json. 🔴 FAIL CLOSED: cokoli nejasného = issue se v noci nebere.

import { createHash } from 'node:crypto';
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { LEGACY_LANGUAGE, translator } from '#core/i18n/index.mjs';
import { headingVariants, markPattern } from '#core/protocol/tokens.mjs';
import { classifyRisk, entriesCollide, loadRisk } from '#core/risk/risk.mjs';
import { loadReleaseLabels, loadWorkQueue, minutesInZone, parseMeta, runnable, sortQueue, toMin } from './prompt-issue.mjs';

const normalize = (s) => String(s ?? '').replace(/\r\n?/g, '\n');
const labelsOf = (i) => (i?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
/** GitHub Apps through which the owner's tasks and comments are created (the `claude` app). Another app is added by a conscious decision, here, in one place. */
export const OWNER_APPS = ['claude'];

/** Trusted logins: the explicit list, else `trust.actors` of the project config (empty list = nobody; unreadable config = nobody — fail closed). */
function trustedActors(actors) {
  if (Array.isArray(actors)) return actors;
  try { return loadProjectConfig().trust?.actors ?? []; } catch { return []; }
}

/**
 * POUCENI(#1255): the author is really the owner. The OWNER role is not enough — the login must be in `trust.actors` and a possible GitHub App must be allowed.
 * A missing `user` fails (fail closed). @returns reasons (empty = the author is valid), never the comment content
 */
export function ownerActorProblems(obj, config = loadWorkQueue(), actors, lang = LEGACY_LANGUAGE) {
  const problems = [];
  const T = translator(lang);
  if (!config.nightShift.authorAssociations.includes(obj?.author_association)) problems.push(T('queue.claim.authorAssociation', { allowed: config.nightShift.authorAssociations.join('/'), value: obj?.author_association ?? T('queue.claim.authorUnknown') }));
  const login = obj?.user?.login;
  if (!trustedActors(actors).includes(login)) problems.push(T('queue.claim.authorNotActor', { login: login ?? T('queue.claim.authorUnknown') }));
  const app = obj?.performed_via_github_app;
  if (app && !OWNER_APPS.includes(app?.slug)) problems.push(T('queue.claim.appNotAllowed', { slug: app?.slug ?? T('queue.claim.appUnknown') }));
  return problems;
}

/** Is the object (issue / comment) from the real owner? */
export const isOwnerActor = (obj, config = loadWorkQueue(), actors) => ownerActorProblems(obj, config, actors).length === 0;

const commentNo = (c) => Number(/\d+/.exec(String(c?.id ?? ''))?.[0] ?? NaN);

/** Otisk textu issue (SHA-256 hex, CRLF → LF), který Revizor zadání zapíše do komentáře `## REVIZE ZADÁNÍ` řádkem `body-sha256:`. */
export const bodySha256 = (body) => createHash('sha256').update(normalize(body), 'utf8').digest('hex');

/** Začátek poslední noční směny (limits.night.start v pražském čase) před `now`; hledá po minutách zpět nejvýš 24 h. */
export function nightStart(now, config = loadWorkQueue()) {
  const target = toMin(config.limits.night.start);
  const t = new Date(Math.floor(now.getTime() / 60000) * 60000);
  for (let i = 0; i <= 24 * 60; i += 1, t.setTime(t.getTime() - 60000)) if (minutesInZone(t, config.timezone) === target) return new Date(t);
  throw new Error('začátek noční směny se nepodařilo určit');
}

/**
 * Prošlo issue Revizorem zadání v AKTUÁLNÍM znění? Štítek prompt:pripraveno to nedokazuje (úprava textu ho neodebere), proto se čtou komentáře od `nightShift.authorAssociations`:
 * poslední `## REVIZE ZADÁNÍ` musí mít `Verdikt: **OK**`, `body-sha256:` shodný s dnešním textem a řádek `Poslední zahrnutý komentář:`; žádný novější komentář
 * (kromě `## REVIZE ZADÁNÍ` a `## NOC …`) nesmí existovat. `comments` = [{ id, body, author_association, created_at? }] ve vzestupném pořadí.
 * @returns seznam důvodů (prázdný = revize platí)
 */
export function reviewProblems(issue, config = loadWorkQueue(), actors) {
  const mark = config.nightShift.reviewHeading;
  const marks = headingVariants(mark); // T7r: the heading of the project data in every language (a token of the registry), else itself
  const notes = headingVariants(config.nightShift.noteHeading);
  const starts = (c, list) => list.some((m) => String(c.body ?? '').startsWith(m));
  const owner = (issue.comments ?? []).filter((c) => isOwnerActor(c, config, actors));
  const revisions = owner.filter((c) => starts(c, marks));
  const last = revisions.at(-1);
  if (!last) return ['chybí revize zadání (komentář od OWNER začínající „' + mark + '“)'];
  const text = normalize(last.body);
  const problems = [];
  if (!new RegExp(`^\\s*[-*]?\\s*(?:${markPattern('word.verdictLine')}):\\s*\\*\\*OK\\*\\*`, 'm').test(text)) problems.push('poslední revize zadání nemá verdikt OK');
  const hash = /^\s*[-*]?\s*body-sha256:\s*`?([0-9a-f]{64})`?\s*$/im.exec(text)?.[1];
  if (!hash) problems.push('revize zadání nemá řádek body-sha256');
  else if (hash.toLowerCase() !== bodySha256(issue.body)) problems.push('text issue se změnil po revizi zadání (body-sha256 nesedí)');
  const inc = new RegExp(`^\\s*[-*]?\\s*(?:${markPattern('word.lastIncludedLine')}):\\s*(.+?)\\s*$`, 'im').exec(text)?.[1];
  if (inc === undefined) problems.push('revize zadání nemá řádek „Poslední zahrnutý komentář“');
  else {
    const included = /\d+/.test(inc) ? commentNo({ id: inc }) : 0;
    const fresh = owner.filter((c) => !starts(c, marks) && !starts(c, notes) && !(commentNo(c) <= included));
    if (fresh.length > 0) problems.push(`po revizi přibyl komentář od OWNER (#${fresh[0].id}) — revize ho nezahrnula`);
    // Úprava komentáře nemění jeho id: zahrnutý komentář i sama revize nesmí být upravené po vzniku revize (chybějící čas = upraveno, fail closed).
    const t0 = Date.parse(last.created_at);
    const editedAfter = (c) => !Number.isFinite(t0) || !(Date.parse(c.updated_at) <= t0);
    const edited = owner.filter((c) => c === last || (!starts(c, marks) && !starts(c, notes) && commentNo(c) <= included)).filter(editedAfter);
    if (edited.length > 0) problems.push(`komentář od OWNER (#${edited[0].id}) byl po revizi zadání upraven nebo nemá updated_at — revize ho neviděla`);
  }
  return problems;
}

/**
 * Cesty z `touches`, které `deploy/risk.json` řadí do rizika B (hlavička `risk: A` se bez toho jen věří). Fail closed — každá cesta se posuzuje, jako by mohla být
 * souborem i složkou (kolize `touches` ji bere jako složku, i když nekončí `/`): (a) soubor = přesná shoda se vzorem `b.paths`, kód s možným endpointem bez čtečky obsahu je B;
 * (b) složka nebo glob = překryv s KTERÝMKOLI vzorem `b.paths` (i „kdekoli“, např. kořen + `/CLAUDE.md`) nebo s `b.contentScope`. Cesta s příponou (`x.tsx`) je jen soubor,
 * cesta bez přípony (`scripts/release`, `.github`) i složka. Raději falešně citlivé než falešně A.
 */
export function sensitiveTouches(touches, riskConfig) {
  const hits = [];
  const isFile = (t) => !/[*?]/.test(t) && !t.endsWith('/');
  const hasExt = (t) => /[^/]\.[A-Za-z0-9]+$/.test(t);
  const scope = riskConfig.b.contentScope ?? [];
  for (const t of touches) {
    const asFile = isFile(t) ? riskConfig.b.paths.find((g) => globToRegExp(g, { ignoreCase: true }).test(t)) : undefined;
    const asDir = !isFile(t) || !hasExt(t) ? [...riskConfig.b.paths, ...scope].find((g) => entriesCollide(t, g, { ignoreCase: true })) : undefined;
    const glob = asFile ?? asDir;
    if (glob) hits.push(`${t} (${glob})`);
  }
  for (const f of touches.filter(isFile)) {
    if (!hits.some((h) => h.startsWith(`${f} `)) && classifyRisk([f], riskConfig, {}).level === 'B') hits.push(`${f} (kód s možným endpointem)`);
  }
  return hits;
}

/**
 * Rezervace noční práce: první spustitelné issue (pořadí jako `list --night`). Navíc k `runnable({ night: true })` platí podmínky z `nightShift`:
 * autor issue má `author_association` z `nightShift.authorAssociations` (OWNER) — cizí issue nikdy; revize zadání platí pro dnešní text (reviewProblems);
 * `touches` nesahá na cesty rizika B (sensitiveTouches); noc dnes (od 22:00) nerezervovala víc než limits.night.maxIssues issue (komentáře `## NOC rezervace`).
 * Riziko A, model sonnet a štítek prompt:pripraveno hlídá `runnable` (limits.night). Kolize `touches` se počítá s issue, která už mají štítek prompt:bezi.
 * `issues` = otevřená issue se štítkem `prompt` ({ number, state, labels, body, author_association, comments, pull_request? }); `closedOrMerged` = Set splněných závislostí.
 * @returns { number: číslo | null, rows: [{ number, ok, reasons }] }
 */
export function pickNightClaim(issues, { closedOrMerged = new Set(), now = new Date(), actors, lang = LEGACY_LANGUAGE } = {}, config = loadWorkQueue(), releaseLabels = loadReleaseLabels(), riskConfig = loadRisk()) {
  const open = issues.filter((i) => !i.pull_request);
  const running = open.filter((i) => labelsOf(i).includes(config.labels.state.bezi)).map((i) => {
    const { meta } = parseMeta(i.body, config);
    return { number: i.number, touches: meta?.touches ?? [], shared: meta?.shared ?? [] };
  });
  const since = nightStart(now, config);
  const isOwner = (c) => isOwnerActor(c, config, actors);
  const nightStarted = open.flatMap((i) => i.comments ?? []).filter((c) => isOwner(c) && String(c.body ?? '').startsWith(`${config.nightShift.reservationHeading} `) && new Date(c.created_at) >= since).length;
  const rows = open.map((i) => {
    const reasons = [];
    reasons.push(...ownerActorProblems(i, config, actors, lang));
    reasons.push(...runnable({ number: i.number, state: i.state, labels: labelsOf(i), body: i.body }, { closedOrMerged, running, now, night: true, nightStarted, lang }, config).reasons);
    reasons.push(...reviewProblems(i, config, actors));
    const meta = parseMeta(i.body, config).meta ?? {};
    const sensitive = sensitiveTouches(meta.touches ?? [], riskConfig);
    if (sensitive.length > 0) reasons.push(translator(lang)('queue.claim.sensitive', { files: sensitive.slice(0, 3).join(', ') }));
    return { number: i.number, ok: reasons.length === 0, reasons, meta, labels: labelsOf(i) };
  });
  const first = sortQueue(rows.filter((r) => r.ok), config, releaseLabels)[0];
  return { number: first?.number ?? null, rows: rows.map(({ number, ok, reasons }) => ({ number, ok, reasons })) };
}

/**
 * Štítky po noční práci. S PR: pryč prompt:bezi i prompt:pripraveno (jinak by fronta issue vzala znovu), přibude prompt:review.
 * Bez PR: pryč prompt:bezi i prompt:pripraveno, přibude prompt:navrh — zadání musí znovu projít Revizorem a noc se neopakuje dokola.
 * Vrací jen to, co se opravdu mění: { remove, add }.
 */
export function releasedLabels(labels, { withPr }, config = loadWorkQueue()) {
  const S = config.labels.state;
  const have = new Set(labels);
  const remove = [S.bezi, S.pripraveno].filter((l) => have.has(l));
  const target = withPr ? S.review : S.navrh;
  return { remove, add: have.has(target) ? [] : [target] };
}
