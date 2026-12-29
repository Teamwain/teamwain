// Ported from <upstream> scripts/release/lib/review-record.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/review-record.mjs — SHIP-SHA-1: schválení (štítek ready-to-ship) vázané na přesné SHA a důvěryhodného aktéra.
//
// Tok (docs/platform/release-train.md § Vazba review na SHA):
//   1. review-record.yml (pull_request_target › labeled, kód PR se nečte) zapíše na `pull_request.head.sha` z payloadu commit status
//      `release-train/review-sha` = success. Popis nese `by=<kdo štítek dal>` a otisk HMAC-SHA256(klíč, `review:<PR>:<sha>:<login>`).
//      Čas štítku se s datem commitu porovnat nedá; hlavu v okamžiku štítku dává spolehlivě jen payload události.
//   2. job `verify` kapitána (captain-review.mjs) najde nejnovější záznam s platným otiskem → zrevidované SHA X a aktér L.
//      Chybí / neplatný otisk / L mimo `trust.actors` → odmítnuto. Hlava PR pak musí být X nebo od X odvozená (head-derivation.mjs).
//
// Proč HMAC (ne holý status od github-actions[bot]): status jako github-actions[bot] umí založit i workflow v PR. Klíč je secret
// ENVIRONMENTU captain-workflows (jen větev master); oddělená doména `review:` od `wfa` (workflows-approval.mjs), stejný klíč.
//
// Čisté funkce + funkce nad vloženým klientem GitHubu (testy: __tests__/review-record.test.mjs).

import { createHmac, timingSafeEqual } from 'node:crypto';
import { isLoginOrBot } from '#core/github/login.mjs';
import { isAcceptedHead } from '#core/merge/head-derivation.mjs';
import { translator, isLanguage, pickLanguage, LEGACY_LANGUAGE } from '#core/i18n/index.mjs';

export const REVIEW_CONTEXT = 'release-train/review-sha';
/** The check GitHub shows for the run that writes it: `<job id of the caller review-record.yml> / <job name of the reusable workflow>` (a test compares it with the files). */
export const REVIEW_RECORD_CHECK = 'record / Record the reviewed SHA';
export const REVIEW_CREATOR = 'github-actions[bot]';
export const REVIEW_KEY_NAME = 'RELEASE_APPROVAL_HMAC_KEY';
// Kolik posledních commitů PR se prohledá kvůli záznamu (hlava se od review mohla posunout o merge masteru).
export const REVIEW_LOOKBACK = 100;
// VETO-B2-1: strop HTTP volání jednoho hledání. Běžné PR stojí 1 stránku seznamu commitů + 1 stránku statusů na commit; prohledává se nejvýš
// REVIEW_LOOKBACK + 1 commitů (hlava + lookback), takže 2 × (LOOKBACK + 1) dává každému commitu v průměru dvě stránky (nebo seznamu commitů
// jeho až 3 stránky) a stále drží PR, které statusy nafukuje, daleko pod limitem API a minut. Záznam review leží nejvýš MAX_DERIVATION_STEPS (5)
// kroků od hlavy, takže strop běžné PR nikdy nezasáhne. Kontrola je PŘED čtením dalšího commitu; jeden commit přidá nejvýš 30 stránek (strict).
export const REVIEW_MAX_CALLS = 2 * (REVIEW_LOOKBACK + 1);

/** Ref of the default branch in the review clone (replaces the hard-coded `refs/remotes/origin/master`). */
export const baseRef = (defaultBranch) => `refs/remotes/origin/${defaultBranch}`;

const SHA_RE = /^[0-9a-f]{40}$/;
const DESC_RE = /^by=(\S{1,44}) · r=([0-9a-f]{32})$/; // who it is, is checked by isLoginOrBot

/** Otisk do statusu: prvních 32 hex HMAC-SHA256 přes `review:<PR>:<sha>:<login>`. Bez klíče nejde spočítat ani zvrátit. */
export function reviewMark(key, { n, sha, login }) {
  if (!key || String(key).length < 32) throw new Error(`${REVIEW_KEY_NAME} chybí nebo je kratší než 32 znaků`);
  return createHmac('sha256', String(key)).update(`review:${n}:${sha}:${login}`).digest('hex').slice(0, 32);
}

export const reviewDescription = ({ login, mark }) => `by=${login} · r=${mark}`;

/** Popis statusu → { by, mark } | null. */
export function parseReviewDescription(desc) {
  const m = DESC_RE.exec(String(desc ?? ''));
  return m && isLoginOrBot(m[1]) ? { by: m[1], mark: m[2] } : null;
}

function sameMark(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Je aktér v `trust.actors`? Chybějící nebo prázdný seznam = nikdo (fail closed). */
export const isTrustedActor = (login, trust) => Array.isArray(trust?.actors) && trust.actors.length > 0 && trust.actors.includes(login);

/**
 * KROK 1 (review-record.yml): zapíše status na SHA z payloadu. Vstupy z události jsou nedůvěryhodné → striktní tvary.
 * @returns { ok: true, mark } | { ok: false, reason, quiet? }
 */
export async function recordReview(gh, { n, sha, login, label, readyLabel, headRepo, key }) {
  if (label !== readyLabel) return { ok: false, quiet: true, reason: `jiný štítek (${String(label).slice(0, 40)})` };
  if (!Number.isInteger(n) || n <= 0) return { ok: false, reason: 'neplatné číslo PR' };
  if (!SHA_RE.test(sha ?? '')) return { ok: false, reason: 'neplatné SHA z události' };
  if (!isLoginOrBot(login)) return { ok: false, reason: 'neplatný login odesílatele' };
  if (headRepo !== gh.repo) return { ok: false, reason: 'PR z forku — záznam se nezapisuje' };
  const mark = reviewMark(key, { n, sha, login });
  await gh.call('POST', `/statuses/${sha}`, { state: 'success', context: REVIEW_CONTEXT, description: reviewDescription({ login, mark }) });
  return { ok: true, mark };
}

/**
 * Platnost jednoho statusu na commitu `sha`: zapsal ho workflow, popis má tvar `by=… · r=…`, aktér je důvěryhodný a otisk sedí.
 * Otisk se ověřuje vždy; bez klíče `reviewMark` vyhodí chybu (nikdy se nepřeskočí).
 * @returns { ok: true, by } | { ok: false, reason }
 */
export function checkRecord(status, { n, sha, key, trust }) {
  if (status?.state !== 'success') return { ok: false, reason: `záznam review má stav ${status?.state ?? '?'}` };
  if (status.creator?.login !== REVIEW_CREATOR) return { ok: false, reason: `záznam review nezapsal workflow (${status.creator?.login ?? '?'})` };
  const d = parseReviewDescription(status.description);
  if (!d) return { ok: false, reason: 'záznam review má neplatný popis' };
  if (!sameMark(d.mark, reviewMark(key, { n, sha, login: d.by }))) return { ok: false, reason: 'záznam review má neplatný otisk (HMAC)' };
  if (!isTrustedActor(d.by, trust)) return { ok: false, reason: `štítek dal ${d.by}, který není v trust.actors` };
  return { ok: true, by: d.by };
}

const pagesOf = (list) => Math.floor((Array.isArray(list) ? list.length : 0) / 100) + 1;

/**
 * KROK 2: nejnovější záznam review s platným otiskem na hlavě PR nebo na některém z posledních commitů.
 * Statusy jednoho commitu se čtou VŠECHNY (stránkovaně): workflow v PR umí založit přes 100 statusů a záznam odsunout z první stránky.
 * Statusy jdou od nejnovějšího; commity od nejnovějšího (hlava první). Platí záznam s platným otiskem pro dané SHA.
 * Nejvýš `REVIEW_MAX_CALLS` volání API; překročení = fail closed (`missing`), statusy strict (víc než 30 stránek = výjimka, PR se přeskočí).
 * @returns { ok: true, sha, by } | { ok: false, kind: 'missing', reason }   (missing = žádný nebo žádný platný záznam)
 */
export async function findReviewRecord(gh, n, { headSha, key, trust, lookback = REVIEW_LOOKBACK, maxCalls = REVIEW_MAX_CALLS }) {
  const raw = await gh.paginate(`/pulls/${n}/commits`);
  // Počet HTTP volání jednoho paginate (gh.mjs: stránky po 100, konec při stránce kratší než 100).
  let calls = pagesOf(raw);
  const commits = raw.map((c) => c.sha).filter((s) => SHA_RE.test(s ?? '')).reverse();
  let invalid = null;
  for (const sha of [...new Set([headSha, ...commits.slice(0, lookback)])]) {
    if (calls >= maxCalls) return { ok: false, kind: 'missing', reason: 'příliš mnoho commitů/statusů — nelze ověřit' };
    const list = await gh.paginate(`/commits/${sha}/statuses`, { strict: true });
    calls += pagesOf(list);
    for (const st of list.filter((s) => s?.context === REVIEW_CONTEXT)) {
      const v = checkRecord(st, { n, sha, key, trust });
      if (v.ok) return { ok: true, sha, by: v.by };
      invalid ??= v.reason;
    }
  }
  return { ok: false, kind: 'missing', reason: invalid ? `záznam ${REVIEW_CONTEXT} je neplatný: ${invalid}` : `žádný záznam ${REVIEW_CONTEXT} — štítek nebyl dán přes review-record.yml (nebo je z doby před SHIP-SHA-1)` };
}

/**
 * Rozhodnutí jobu `verify` pro jedno PR: záznam review s platným otiskem od aktéra z trust.actors + hlava = zrevidované SHA nebo od něj odvozená.
 * `git` = klon bez pracovního stromu (makeGit), `fetchObjects(rec, head, pull)` donačte do klonu objekty hlavy a zrevidovaného SHA (jen když se liší);
 * výjimka z něj (síť) probublá ven — PR se pak jen přeskočí, štítek zůstane.
 * @returns { ok: true, sha, by, via, steps, reviewed } | { ok: false, kind: 'missing' | 'changed', reason, sha }
 */
export async function verifyReview(gh, git, { n, pull, key, trust, base, allowlist, stavPaths, fetchObjects = () => {} }) {
  if (!base) throw new Error('verifyReview: base (ref of the default branch, see baseRef) is required');
  const head = pull.head.sha;
  const rec = await findReviewRecord(gh, n, { headSha: head, key, trust });
  if (!rec.ok) return { ok: false, kind: rec.kind, reason: rec.reason, sha: head };
  if (rec.sha !== head) await fetchObjects(rec, head, pull);
  // T2c2b2: the project's conflict allowlist / stav paths reach the derivation (without them a same-patch head never passes — fix T2r2; wired, not weakened).
  const d = isAcceptedHead(git, { head, reviewed: rec.sha, base, ...(allowlist !== undefined ? { allowlist } : {}), ...(stavPaths !== undefined ? { stavPaths } : {}) });
  if (!d.ok) return { ok: false, kind: 'changed', sha: head, reason: `zrevidováno ${rec.sha.slice(0, 8)} (štítek dal ${rec.by}), teď ${head.slice(0, 8)}: ${d.reason}` };
  return { ok: true, sha: head, by: rec.by, via: d.via, steps: d.steps, reviewed: rec.sha };
}

// ── Odmítnutí: hlava se po review změnila, nebo záznam review chybí ──────────────────────────────────────────────────────────

export const REVIEW_CHANGED_MARK = '<!-- captain:review-changed';
export const REVIEW_MISSING_MARK = '<!-- captain:review-missing';
const FOOTER = '---\n_Generated by [Claude Code](https://claude.ai/code)_';

// Both bodies share one shape: mark, lead line, reason, the rest (what the label means now), the run link, the footer. Texts: locales/<lang>/approval.json.
function rejectBody(mark, kind, { reason, sha, runUrl, readyLabel, lang }) {
  const tr = translator(isLanguage(lang) ? lang : LEGACY_LANGUAGE);
  return `${mark} ${sha} -->\n${tr(`approval.${kind}.lead`)}\n\n${tr('approval.reasonLine', { reason })}\n\n${tr(`approval.${kind}.rest`, { label: readyLabel })}\n\n${runUrl ? `${tr('approval.runLine', { url: runUrl })}\n\n` : ''}${FOOTER}`;
}

/** Tělo komentáře „změněno po review“ (exportované kvůli testům). Podpis Claude Code jako u ostatních komentářů kapitána. */
export function reviewChangedBody({ reason, sha, runUrl, readyLabel = 'ready-to-ship', lang }) {
  return rejectBody(REVIEW_CHANGED_MARK, 'reviewChanged', { reason, sha, runUrl, readyLabel, lang });
}

/** Tělo komentáře „chybí záznam review“ (migrace: štítek z doby před SHIP-SHA-1, nebo záznam nevznikl / je neplatný). */
export function reviewMissingBody({ reason, sha, runUrl, readyLabel = 'ready-to-ship', lang }) {
  return rejectBody(REVIEW_MISSING_MARK, 'reviewMissing', { reason, sha, runUrl, readyLabel, lang });
}

/**
 * Sundá `ready-to-ship` a přidá komentář (jeden na SHA a druh). `kind` = 'changed' | 'missing'.
 * Štítek `ship-blocked` se nedává: PR není rozbité, jen potřebuje nové review.
 */
export async function rejectReviewPr(gh, cfg, n, { reason, sha, runUrl, kind = 'changed' }) {
  await gh.raw('DELETE', `/issues/${n}/labels/${encodeURIComponent(cfg.labels.ready)}`);
  const [mark, body] = kind === 'missing' ? [REVIEW_MISSING_MARK, reviewMissingBody] : [REVIEW_CHANGED_MARK, reviewChangedBody];
  const comments = await gh.paginate(`/issues/${n}/comments`);
  if (comments.some((c) => String(c.body ?? '').includes(`${mark} ${sha} -->`))) return { commented: false };
  await gh.call('POST', `/issues/${n}/comments`, { body: body({ reason, sha, runUrl, readyLabel: cfg.labels.ready, lang: pickLanguage({ config: cfg }) }) });
  return { commented: true };
}
