// Ported from <upstream> scripts/ops/lib/dispatch-ledger.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l1a) are listed in docs/rozhodnuti/T2l1a-spousteni.md
// scripts/ops/lib/dispatch-ledger.mjs — TOVÁRNA T2 (#938, spec #887 KROK 4): evidence běhů Dispečera (JSONL, jeden řádek = jedno spuštění / stínový záznam).
// 🔴 Do evidence NIKDY token, hlavičky ani text z GitHubu — jen čísla, klíče, modely, HTTP kód, id/URL session a výsledek.
// Výsledek se dopočítá v dalších ticích jen ze stavu GitHubu (`resolveResults`). Řádky starší než ledgerRetentionDays se při zápisu zahodí.

// Port change (T2l1a): every open of the ledger (read, tmp write, append) goes through ONE descriptor with O_NOFOLLOW (a symlink planted at the path is an error, never followed),
// the path comes from the caller (`ledgerFile` in ledger-path.mjs: config files.dispatchLedger), never from a constant.
import { closeSync, constants as fsConst, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { redactSecrets } from '#core/redact/index.mjs';
import { personToldFor } from './head-facts.mjs';
import { stopMarks } from './owner-names.mjs';
import { REPAIR_NO_MARK, isSessionBot } from './session-bots.mjs';
import { IDEA_ASK_MARK } from '#core/human/constants.mjs';
import { UNCLAIMED_MINUTES, isUnclaimedFire, unclaimedCount } from './start-watch.mjs';
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';
import { endedByAsking, projectSecond } from './dispatch-recenzent.mjs';
import { zadavatelOutcome } from './dispatch-zadavatel.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';

// `neprevzato` (DLUH-173): session spadla před claim — není to neúspěch kódu (mimo FAILED), uvolní místo a klíč smí 1× znovu.
// `beze-zmeny` (#1004): session doběhla, ale nic nerozhodla (recenzent-skip / recenzent-wait) — klíč blokuje jako `uspech`, neúspěch to není.
// `otazka` (T257, #1580): the bot of a session asked in the task; the run did its work, and after the answer the same key starts again (WAITING_LABEL holds the task until then).
export const VYSLEDKY = ['ceka', 'uspech', 'beze-zmeny', 'ceka-kontroly', 'neuspech', 'bez-vysledku', 'nezname', 'stin', 'chyba', 'neprevzato', 'otazka'];
const FAILED = new Set(['neuspech', 'bez-vysledku']);
const FIELDS = ['ts', 'mode', 'stupen', 'druh', 'routine', 'model', 'target', 'key', 'http', 'started', 'sessionId', 'sessionUrl', 'vysledek', 'vysledekTs', 'retryAfterTs', 'tokenMtime', 'odhadJednotek', 'ucet', 'zadavatel', 'tokeny', 'error']; // T8i: `ucet` = id of the account, `zadavatel` = login of the requester, `tokeny` = tokens of the run when the adapter reports them (never a guess)

/** Jen povolená pole, krátké řetězce, redakce tokenů (pojistka navíc — token se sem nikdy nemá dostat). */
export function sanitizeEntry(e) {
  const out = {};
  for (const k of FIELDS) {
    if (e[k] === undefined || e[k] === null) continue;
    out[k] = typeof e[k] === 'string' ? redact(e[k]).slice(0, 300) : e[k];
  }
  return out;
}

export const redact = (s) => redactSecrets(s, { marker: '[redacted]' });

const NOFOLLOW = fsConst.O_NOFOLLOW ?? 0;

/** Read the whole file through one O_NOFOLLOW descriptor; `null` = no such file. */
function readNoFollow(file) {
  let fd;
  try { fd = openSync(file, fsConst.O_RDONLY | NOFOLLOW); } catch (err) { if (err?.code === 'ENOENT') return null; throw err; }
  try { return readFileSync(fd, 'utf8'); } finally { closeSync(fd); }
}

export function readLedger(file) {
  const text = readNoFollow(file);
  if (text === null) return [];
  return text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

/** Atomický zápis celé evidence (tmp + rename) s rotací. */
export function writeLedger(file, entries, { now = new Date(), retentionDays = 60 } = {}) {
  const cut = now.getTime() - retentionDays * 86_400_000;
  const kept = entries.filter((e) => !(Date.parse(e.ts) < cut)).map(sanitizeEntry);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = openSync(tmp, fsConst.O_WRONLY | fsConst.O_CREAT | fsConst.O_TRUNC | NOFOLLOW, 0o640);
  try {
    writeSync(fd, kept.map((e) => JSON.stringify(e)).join('\n') + (kept.length ? '\n' : ''));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
  return kept;
}

/**
 * Okamžitý zápis JEDNOHO řádku (append + fsync) hned po `/fire` — API nemá idempotenci, takže výjimka později v ticku nesmí spuštění ztratit
 * (jinak by další tick Routine spustil znovu). Celý soubor na konci ticku přepíše `writeLedger` (řádek v `entries` už je, nezdvojí se).
 */
export function appendLedgerEntry(file, entry) {
  mkdirSync(dirname(file), { recursive: true });
  const fd = openSync(file, fsConst.O_WRONLY | fsConst.O_APPEND | fsConst.O_CREAT | NOFOLLOW, 0o640);
  try {
    writeSync(fd, `${JSON.stringify(sanitizeEntry(entry))}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** T258: ids of the accounts whose sessions may have written the change (the Implementer of its task, the Fixer and the Rebaser of the PR); a start nobody took over wrote nothing. */
export function writersOf(entries, pr) {
  const tasks = parseRefs(pr?.body);
  const wrote = (e) => e.mode === 'live' && e.ucet && !['chyba', 'neprevzato'].includes(e.vysledek) && ((e.druh === 'implementator' && tasks.includes(e.target)) || (['opravar', 'dorovnani'].includes(e.druh) && e.target === pr?.number));
  return [...new Set(entries.filter(wrote).map((e) => e.ucet))];
}

const lastFor = (entries, key) => entries.filter((e) => e.key === key && e.mode === 'live').at(-1);

/** SHA z klíče `<druh>:<cíl>:<sha>[:<podnět>]` (u Implementátora hash těla issue). */
export const keyShaOf = (key) => String(key ?? '').split(':')[2] ?? '';

/**
 * MODEL-USPORA-1: jen chyba modelu (`neuspech`) — `bez-vysledku` (session nedoběhla / infra) model neeskaluje. Jinak jako `failuresOf`.
 * `escalationOf`: počet pro `escalate` + `infra` (≥ 3× `bez-vysledku` téhož cíle a hlavy bez `neuspech` u Implementátora / Opraváře / Recenzenta → nespouštět).
 * Revize: beze změny (`failuresOf`). `failuresOf` a `FAILED` se nemění (limity hlavy a blokace).
 * POUCENI(#2133): `bez-vysledku` Recenzenta = infra, ne chyba modelu; 2 nedoběhnuté sessions zamykaly hlavu PR navždy.
 */
export const modelFailuresOf = (entries, druh, target, sha = null) => entries.filter((e) => e.mode === 'live' && e.druh === druh && e.target === target
  && e.vysledek === 'neuspech' && (sha === null || keyShaOf(e.key) === sha)).length;
export const INFRA_STOP_AFTER = 3;
export function escalationOf(entries, druh, target, sha = null) {
  if (druh !== 'implementator' && druh !== 'opravar' && druh !== 'recenzent') return { count: failuresOf(entries, druh, target, sha), infra: false };
  const count = modelFailuresOf(entries, druh, target, sha);
  return { count, infra: count === 0 && failuresOf(entries, druh, target, sha) >= INFRA_STOP_AFTER };
}

/**
 * Neúspěchy druhu a cíle v živém režimu — pro eskalaci a strop. S `sha` (#1004) jen pro tutéž hlavu (SHA z klíče; u Implementátora
 * hash těla): nová hlava čítač nuluje sama. Bez `sha` = všechna SHA (dřívější chování).
 */
export const failuresOf = (entries, druh, target, sha = null) => entries.filter((e) => e.mode === 'live' && e.druh === druh && e.target === target
  && FAILED.has(e.vysledek) && (sha === null || keyShaOf(e.key) === sha)).length;

/**
 * Smí se klíč spustit? Ne, když poslední živý běh čeká / uspěl / je `nezname` v cooldownu. Stínový záznam téhož klíče se v `shadow`
 * zapíše jen jednou (jinak 96 duplicit denně).
 */
export function keyBlocked(entries, key, { now, cooldownMin, mode }) {
  if (mode === 'shadow' && entries.some((e) => e.key === key && e.mode === 'shadow')) return 'stínový záznam už je';
  const last = lastFor(entries, key);
  if (!last) return null;
  if (last.vysledek === 'ceka') return 'běh čeká na výsledek';
  if (last.vysledek === 'uspech') return 'už uspělo';
  // POUCENI(#1925): `recenzent-wait` (čekání na PR testy) blokuje jen cooldownMin — po dokončení testů se Recenzent musí vrátit na tutéž hlavu.
  if (last.vysledek === 'ceka-kontroly') return now.getTime() - Date.parse(last.ts) < cooldownMin * 60_000 ? 'čeká na kontroly — cooldown' : null;
  if (last.vysledek === 'beze-zmeny') return 'doběhlo beze změny — čeká na nový podnět';
  if (last.vysledek === 'neprevzato') return unclaimedCount(entries, key, now) >= 2 ? 'nepřevzato 2× — čeká na vlastníka' : null; // DLUH-173: 1. nepřevzetí za 24 h bez cooldownu
  if (['nezname', 'chyba'].includes(last.vysledek) && now.getTime() - Date.parse(last.ts) < cooldownMin * 60_000) return 'cooldown po nejisté odpovědi';
  return null;
}

/** Routine dočasně mimo hru: 429 do Retry-After; 400/401/403/404 do změny souboru tokenu (mtime). */
export function routineBlocked(entries, routine, { now, tokenMtime, ucet }) {
  // T8i: with accounts the block belongs to (account, Routine): the credentials of one account must not block the others; `ucet` undefined = the single account of today.
  const last = entries.filter((e) => e.routine === routine && e.mode === 'live' && e.http && (ucet === undefined || e.ucet === ucet)).at(-1);
  if (!last) return null;
  if (last.http === 429 && Number.isFinite(Date.parse(last.retryAfterTs)) && now.getTime() < Date.parse(last.retryAfterTs)) return `429 do ${last.retryAfterTs}`;
  if (REJECT_HTTP.includes(last.http) && last.tokenMtime === tokenMtime) return `HTTP ${last.http} — čeká na opravu Routine / tokenu`;
  return null;
}

/** HTTP codes that mean "the Routine refuses" until the token file changes (same set as `routineBlocked`). */
export const REJECT_HTTP = [400, 401, 403, 404];

/**
 * T12d (#268): the state of the AI for a person, from the ledger alone (no token, no GitHub text is read):
 * `token` = the last call of some (account, Routine) was refused (401 …) — a person must check the token / the Routine;
 * `resting` = the last call hit the limit (429) and its `retryAfterTs` is still in the future (`resumeAt` = the latest such time);
 * `running` = only with evidence: the last live call of some (account, Routine) succeeded (2xx);
 * `unknown` = no evidence (missing / empty / unreadable ledger, only shadow entries, or no successful last call): never a false "running" (T12d2, #305).
 * Only what the ledger already holds; nothing is added to it.
 * @returns {{ state: 'running'|'resting'|'token'|'unknown', resumeAt: string|null }}
 */
export function aiLimitState(entries, { now = new Date() } = {}) {
  const last = new Map();
  for (const e of entries) if (e.mode === 'live' && e.routine && Number.isInteger(e.http) && e.http > 0) last.set(`${e.ucet ?? ''}|${e.routine}`, e); // the later entry wins
  let resumeMs = null;
  let succeeded = false;
  for (const e of last.values()) {
    if (e.http >= 200 && e.http < 300) succeeded = true;
    if (REJECT_HTTP.includes(e.http)) return { state: 'token', resumeAt: null };
    const t = Date.parse(e.retryAfterTs);
    if (e.http === 429 && Number.isFinite(t) && t > now.getTime()) resumeMs = Math.max(resumeMs ?? 0, t);
  }
  if (resumeMs !== null) return { state: 'resting', resumeAt: new Date(resumeMs).toISOString() };
  return { state: succeeded ? 'running' : 'unknown', resumeAt: null };
}

/** Pomocníci = druhy, které nejsou Implementátor (recenzent / opravar / dorovnani); mají vlastní strop (#1139). */
const HELPER_DRUHY = new Set(['recenzent', 'opravar', 'dorovnani', 'chat', 'revize', 'zadavatel']);

/**
 * Běhy v letu = živé `ceka` + běžící issue (prompt:bezi), které nemají čekající záznam Implementátora (nepočítat dvakrát).
 * `druh` (volitelný filtr, #1139): 'implementator' = Implementátor + prompt:bezi, 'pomocnik' = recenzent / opravar / dorovnani; bez filtru = součet.
 */
export function inFlight(entries, bezi = [], { druh } = {}) {
  const waiting = entries.filter((e) => e.mode === 'live' && e.vysledek === 'ceka');
  const impl = waiting.filter((e) => e.druh === 'implementator');
  const implTargets = new Set(impl.map((e) => e.target));
  const runningIssues = bezi.filter((n) => !implTargets.has(n)).length;
  if (druh === 'implementator') return impl.length + runningIssues;
  if (druh === 'pomocnik') return waiting.filter((e) => HELPER_DRUHY.has(e.druh)).length;
  return waiting.length + runningIssues;
}

/**
 * Strop souběhu pro druh kandidáta (#1139): Implementátor `maxParallelSessions`, pomocníci `tick.maxParallelHelpers`.
 * Chybí-li `maxParallelHelpers` nebo není kladné celé číslo → jeden společný strop (dnešní chování, fail safe). `key` = klíč počítadla stínových spuštění.
 */
export function slotFor(druh, cfg, wq, caps = null) {
  const helpers = cfg.tick?.maxParallelHelpers;
  const all = caps?.impl ?? wq.limits.maxParallelSessions; // #1246: plovoucí strop (planCaps) přebíjí pevný, bez něj dnešní chování
  if (!Number.isInteger(helpers) || helpers < 1) return { key: 'all', filter: undefined, cap: all, label: 'běží' };
  return druh === 'implementator' ? { key: 'implementator', filter: 'implementator', cap: all, label: 'impl běží' } : { key: 'pomocnik', filter: 'pomocnik', cap: caps?.helpers ?? helpers, label: 'pomocníci běží' };
}

/** Řádek `stav`: „v letu impl x/5 · pomocníci y/4“ (s odděleným stropem), jinak „v letu n/cap“. */
export function flightText(entries, bezi, cap, helperCap, reason = null) {
  const why = reason ? ` (plovoucí: ${reason})` : ''; // #1246
  if (!Number.isInteger(helperCap) || (helperCap < 1 && !reason)) return `v letu ${inFlight(entries, bezi)}/${cap}${why}`;
  return `v letu impl ${inFlight(entries, bezi, { druh: 'implementator' })}/${cap} · pomocníci ${inFlight(entries, bezi, { druh: 'pomocnik' })}/${helperCap}${why}`;
}

/**
 * Dopočítání výsledků čekajících běhů ze snímku GitHubu (žádný text z GitHubu se nepřebírá, jen se hledají značky / štítky / čas).
 * `outcome(entry, snap)` → 'uspech' | 'neuspech' | null. Bez výsledku po inFlightTimeoutMin = 'bez-vysledku'.
 */
export function resolveResults(entries, snap, { now, inFlightTimeoutMin, outcome }) {
  return entries.map((e) => {
    if (e.mode !== 'live' || e.vysledek !== 'ceka') return e;
    const r = outcome(e, snap);
    if (r) return { ...e, vysledek: r, vysledekTs: now.toISOString() };
    if (now.getTime() - Date.parse(e.ts) > inFlightTimeoutMin * 60_000) return { ...e, vysledek: 'bez-vysledku', vysledekTs: now.toISOString() };
    return e;
  });
}

/**
 * POUCENI(#1365): nepřevzaté spuštění Implementátora (session spadla před claim) uvolní místo hned a zkusí se 1×; claim dvojí běh odmítne.
 * Predikát sdílí hlídač START (`isUnclaimedFire`). Jen `ceka` → `neprevzato`; ostatní druhy a záznamy beze změny.
 */
export function resolveUnclaimed(entries, snap, { now, minutes = UNCLAIMED_MINUTES, bezi, pripraveno }) {
  const o = { issues: snap?.issues, now, minutes, bezi, pripraveno };
  return entries.map((e) => (e.vysledek === 'ceka' && isUnclaimedFire(e, o) ? { ...e, vysledek: 'neprevzato', vysledekTs: now.toISOString() } : e));
}

const created = (c, iso) => Date.parse(c?.created_at) > Date.parse(iso);
const startsWith = (c, m) => startsWithMark(c?.body, m);

/** Výsledek podle druhu (#887 KROK 4). Snímek nese PR (i nedávno zavřená v `recentPrs`) a issue s komentáři. */
export function outcomeFromSnapshot(e, snap, { actors = [], wq = null, second, sessionBots = [] } = {}) { // T2l4: `actors` = trust.actors (the owner's STOP mark, owner-names.mjs); T252: `second` = settings of the second AI (null = off; missing = from the project)
  const pr = [...(snap.prs ?? []), ...(snap.recentPrs ?? [])].find((p) => p.number === e.target);
  const labels = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
  const isNavrh = (x) => accepts('label.navrh', wq).some((l) => labels(x).includes(l));
  if (e.druh === 'implementator') {
    const refd = [...(snap.prs ?? []), ...(snap.recentPrs ?? [])].some((p) => new RegExp(`\\brefs:?\\s+(?:#\\d+[\\s,]*)*#${e.target}(?!\\d)`, 'i').test(String(p.body ?? '')) && created(p, e.ts));
    if (refd) return 'uspech';
    const issue = (snap.issues ?? []).find((i) => i.number === e.target);
    if (issue && (isNavrh(issue) || (issue.comments ?? []).some((c) => startsWith(c, accepts('heading.dayStop')) && created(c, e.ts)))) return 'neuspech';
    const asked = (c) => created(c, e.ts) && isSessionBot(c?.user?.login, sessionBots, actors) && startsWith(c, IDEA_ASK_MARK);
    return (issue?.comments ?? []).some(asked) ? 'otazka' : null;
  }
  if (e.druh === 'zadavatel') return zadavatelOutcome(e, snap, actors); // T10h (#281): the idea issue is in `snap.ideas`, not in the PRs
  if (e.druh === 'revize') return 'uspech'; // DLUH-105: session nic nepíše, když není co opravit; přijaté HTTP 200 = hotovo
  if (!pr && e.druh === 'chat') { // NONSTOP-1: běh Hlídky nad issue (DEN — STOP) — uspech = issue už není prompt:navrh, nebo vlastník po běhu napsal Revizi / STOP → vlastník
    const issue = (snap.issues ?? []).find((i) => i.number === e.target);
    if (!issue) return null;
    if (!isNavrh(issue)) return 'uspech';
    return (issue.comments ?? []).some((c) => created(c, e.ts) && (startsWith(c, accepts('heading.queueRevision')) || startsWith(c, stopMarks(actors)))) ? 'uspech' : null;
  }
  if (!pr) return null;
  if (e.druh === 'chat') { // SAMOCHOD-9: uspech = nová `## RECENZE`, nebo doplněná značka SHA hlavy (PATCH nevytváří komentář)
    const sha = String(pr.head?.sha ?? ''); // klíč nese jen otisk podnětů, SHA bere ze snímku
    const mark = (c) => startsWith(c, accepts('review.fix')) && sha.length >= 7 && String(c.body).includes(`<!-- recenzent:${sha} -->`);
    return (pr.comments ?? []).some((c) => (created(c, e.ts) && startsWith(c, accepts('heading.review'))) || mark(c)) || created(personToldFor(pr, actors), e.ts) ? 'uspech' : null; // T236: a person was told
  }
  if (labels(pr).includes('needs-human') && e.druh !== 'recenzent') return 'neuspech';
  if (e.druh === 'recenzent') {
    // #1004: `## RECENZE` nebo štítek ready-to-ship = uspech; jen recenzent-skip / recenzent-wait = beze-zmeny (blokuje klíč, nepočítá se).
    if ((pr.comments ?? []).some((c) => created(c, e.ts) && startsWith(c, accepts('heading.review'))) || labels(pr).includes('ready-to-ship')) return 'uspech';
    if (endedByAsking(e, pr, second === undefined ? projectSecond() : second, actors)) return 'ceka-kontroly'; // T252 (#1563): waits, no failure; recenzentCandidates holds the head until the answer or the time
    const fresh = (pr.comments ?? []).filter((c) => created(c, e.ts));
    if (fresh.some((c) => /recenzent-wait:[0-9a-f]{7,40}\b/.test(String(c.body ?? '')))) return 'ceka-kontroly'; // wait:<SHA> = čeká na PR testy
    return fresh.some((c) => /recenzent-skip:|recenzent-wait/.test(String(c.body ?? ''))) ? 'beze-zmeny' : null; // vč. wait:opus: (vlastní klíč :opus, #1017)
  }
  if (e.druh === 'opravar') {
    const fresh = (pr.comments ?? []).filter((c) => created(c, e.ts));
    if (fresh.some((c) => startsWith(c, accepts('heading.reportOpravar')))) return 'uspech';
    return fresh.some((c) => isSessionBot(c?.user?.login, sessionBots, actors) && startsWith(c, REPAIR_NO_MARK)) ? 'beze-zmeny' : null; // T257: the workflow refused and said why; a new review = a new key
  }
  if (e.druh === 'dorovnani') return !labels(pr).includes('needs-rebase') && pr.head?.sha && !String(e.key).endsWith(`:${pr.head.sha}`) ? 'uspech' : null;
  return null;
}
