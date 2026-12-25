// Ported from <upstream> scripts/release/lib/touches-scope.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Port generalisation: data files via `loadProjectFile` (`files.releaseTrain`, `files.workQueue`), `NEVER_EXTEND` default = upstream, extensible only by `scopeCheck.neverExtend` (union).
// scripts/release/lib/touches-scope.mjs — TOVÁRNA T1 (#938): kontrola „diff PR ⊆ touches zadání“. 0 tokenů, jen GitHub API.
//
// Vstup: soubory PR (`/pulls/N/files`, u přejmenování i původní cesta) a těla issue z `Refs #N` v popisu PR (víc Refs = sjednocení).
// Výstup: `{ status: 'ok' | 'outside' | 'unknown', outside: [...], reason, issues: [...] }`.
//   - `touches` se čte přes `parseMeta` (core/queue/prompt-issue.mjs). Hlavičky milníků od Chatu (#927, #929, #935, #936) nemají `v1`
//     a `parseMeta` je odmítne → záložní čtení JEN řádku `touches:` z prvního bloku `<!-- prompt-meta`.
//   - `touches: viz #N` = jedna úroveň odkazu (odkaz v odkazu = unknown).
//   - Shoda cesty se zápisem `touches` (`+` nový soubor odstraněn, složka, `**`) má stejnou sémantiku jako `entriesCollide` (scripts/ops/lib/risk.mjs).
//   - `alwaysAllowed` (release-train data › scopeCheck) = cesty, které smí PR změnit vždy (generované soubory, otisky).
// `unknown` (PR bez Refs, issue bez touches, chyba čtení) PR NIKDY neblokuje — jen se zapíše „rozsah nekontrolován (důvod)“.
//
// Zapojení v kapitánovi: `scopeGate` volá `readyPr` (lib/captain.mjs) — tudy jde sériová příprava (`preparePr`) i dávka (`batch-prepare.mjs`).
//   scopeCheck.mode = 'report' (výchozí; chybějící / neznámá hodnota = report): u `outside` komentář jednou na hlavu (značka `<!-- captain:scope sha= -->`), bez blokace.
//   `unknown` jde jen do logu běhu (řádek plánu) — komentář by dostalo každé PR bez Refs (otisky, přegenerované docs) a byl by to šum.
//   scopeCheck.mode = 'block': PR mimo touches → `{ ok: false, reason: 'soubory mimo touches #N: …' }` → volající dá `blockPr`.
//   Přepnutí na `block` rozhodne Chat s vlastníkem až po týdnu dat (#938). CLI pro Recenzenta: scripts/release/touches-scope.mjs <PR>.
// Rozšíření rozsahu (#1182): soubor mimo touches, který odpovídá `scopeCheck.autoExtend` (testy, data testů, snímky, návody), jde do pole
//   `extended` (status `ok`, nejsou-li jiné `outside`). Nikdy pro opusOnlyTouches (work-queue data) ani NEVER_EXTEND; smazání jen
//   u návodů a fixtures, smazaný test = outside. Konfiguraci čte jen kód z masteru (kapitán; Recenzent přes `git archive origin/master`).

import { parseMeta } from '#core/queue/prompt-issue.mjs';
import { entriesCollide } from '#core/risk/risk.mjs';
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';

export const SCOPE_MARK = '<!-- captain:scope sha=';
const NEW_FILE_MARKER = '+';
const VIZ_RE = /^viz\s+#(\d+)$/i;
const MAX_LIST = 15;
// POUCENI(#1182): rozšíření nesmí nikdy pokrýt workflow, deploy (otisky jdou přes alwaysAllowed), pravidla ani instrukce sessions —
// platí i když by je vzor z konfigurace pokryl. Smazání testu je oslabení (hlídá člověk). Hlídá test v __tests__/touches-scope.test.mjs.
// Port: this is the DEFAULT (= upstream). `scopeCheck.neverExtend` of the release-train data can only ADD entries (union, never shrinks it: a data file must not weaken a security boundary).
export const NEVER_EXTEND = Object.freeze(['.github/**', 'deploy/**', '**/*.rules', '.claude/**', '**/CLAUDE.md']);

/** Folders whose files may be DELETED outside touches: the default plus valid extra entries from `scopeCheck.deleteExtend` (never a test file, see `extendable`). */
export function deleteExtendOf(trainCfg) {
  const extra = trainCfg?.scopeCheck?.deleteExtend;
  // Port fix (review PR #69): upstream had this list hard-coded; from config, too-broad entries (`**`, `*` …) are refused like in `extendConfig`.
  if (!validList(extra) || extra.some((x) => TOO_BROAD.has(x.trim()))) return [...DELETE_EXTEND];
  return [...new Set([...DELETE_EXTEND, ...extra.map((x) => x.trim())])];
}

/** Effective never-extend list: the default plus valid extra entries from `scopeCheck.neverExtend` (invalid / missing config = the default, never empty). */
export function neverExtendOf(trainCfg) {
  const extra = trainCfg?.scopeCheck?.neverExtend;
  const ok = validList(extra);
  return ok ? [...new Set([...NEVER_EXTEND, ...extra.map((x) => x.trim())])] : [...NEVER_EXTEND];
}
const TEST_FILES = ['**/*.test.*', '**/*.spec.*', '**/__tests__/**'];
// Port: default = fixtures only; a project adds its guide folders via `scopeCheck.deleteExtend` (upstream had its own docs folder hard-coded here).
const DELETE_EXTEND = Object.freeze(['**/fixtures/**']);
const validList = (a) => Array.isArray(a) && a.every((x) => typeof x === 'string' && x.trim() !== '');
const TOO_BROAD = new Set(['*', '**', '**/*', '**/**']);

/** Čísla issue z `Refs #N` v popisu PR (`Refs #1, #2` i víc řádků `Refs`). Bez Refs = []. */
export function parseRefs(prBody) {
  const out = new Set();
  const re = /\brefs:?\s+((?:#\d+(?:\s*(?:,|a|and|&)?\s*)?)+)/gi;
  for (const m of String(prBody ?? '').matchAll(re)) for (const n of m[1].matchAll(/#(\d+)/g)) out.add(Number(n[1]));
  return [...out];
}

/** Záložní čtení: řádek `touches:` z prvního bloku `<!-- prompt-meta` (i bez verze). @returns {string[] | null} */
export function fallbackTouches(body) {
  const text = String(body ?? '').replace(/\r\n?/g, '\n');
  const open = text.indexOf('<!-- prompt-meta');
  if (open === -1) return null;
  const close = text.indexOf('-->', open);
  if (close === -1) return null;
  const line = text.slice(open, close).split('\n').map((l) => l.trim()).find((l) => /^touches\s*:/.test(l));
  if (!line) return null;
  const v = line.replace(/^touches\s*:/, '').trim();
  return v === '' ? [] : v.split(',').map((x) => x.trim()).filter(Boolean);
}

/** `touches` z těla issue (bez `+`). @returns {{ touches: string[] | null, viz: number | null }} */
export function readTouches(body) {
  let raw = null;
  try {
    const { meta } = parseMeta(body);
    if (Array.isArray(meta?.touches)) {
      // parseMeta už `+` odstranil; seznam nových souborů vrací zvlášť — tady jde jen o cesty.
      raw = meta.touches;
    }
  } catch { /* nečitelná konfigurace fronty → záložní čtení */ }
  if (raw === null) raw = fallbackTouches(body);
  if (raw === null) return { touches: null, viz: null };
  const clean = raw.map((x) => (x.startsWith(NEW_FILE_MARKER) ? x.slice(NEW_FILE_MARKER.length) : x)).filter(Boolean);
  if (clean.length === 1 && VIZ_RE.test(clean[0])) return { touches: null, viz: Number(VIZ_RE.exec(clean[0])[1]) };
  return { touches: clean, viz: null };
}

// Leží SOUBOR v některém zápisu? Zápis bez hvězdičky = `entriesCollide` (soubor sám / složka = vše pod ní); glob = `globToRegExp`
// (tentýž, který `entriesCollide` používá pro glob × cesta).
// POUCENI(#938): `entriesCollide` u globu přidává `globReachesUnder` (cesta by mohla být SLOŽKA se shodou uvnitř), takže glob
// `**/x.json` × `site/a.ts` „koliduje“; pro soubor diffu to neplatí. Hlídá test v __tests__/touches-scope.test.mjs.
export const pathCovered = (file, entries) => entries.some((e) => (/[*?]/.test(e) ? globToRegExp(e.replace(/\/+$/, '')).test(file) : entriesCollide(file, e)));

/**
 * Rozšíření z `scopeCheck.autoExtend` + `opusOnlyTouches`. Chybějící / neplatné (ne pole, prázdná nebo příliš široká položka,
 * nečitelný opusOnly) = null = dnešní chování. @returns {{ patterns: string[], opusOnly: string[], neverExtend: string[], deleteExtend: string[] } | null}
 */
export function extendConfig(trainCfg, queueCfg) {
  const p = trainCfg?.scopeCheck?.autoExtend;
  const o = queueCfg?.limits?.day?.opusOnlyTouches;
  const valid = (a) => Array.isArray(a) && a.every((x) => typeof x === 'string' && x.trim() !== '');
  if (!valid(p) || p.length === 0 || !valid(o) || p.some((x) => TOO_BROAD.has(x.trim()))) return null;
  return { patterns: p.map((x) => x.trim()), opusOnly: o.map((x) => x.trim()), neverExtend: neverExtendOf(trainCfg), deleteExtend: deleteExtendOf(trainCfg) };
}

/** Rozšíření z datových souborů projektu (`files.releaseTrain`, `files.workQueue`; kořen projektu, ne kód Teamwain). Chyba čtení = null. */
export function loadExtendConfig(root = projectRoot()) {
  try { return extendConfig(loadProjectFile('releaseTrain', root), loadProjectFile('workQueue', root)); } catch { return null; }
}

/** Smí soubor mimo touches jít do `extended`? `deleted` = soubor PR mazání (i původní cesta přejmenování). */
export function extendable(file, ext, deleted) {
  if (!ext || pathCovered(file, ext.neverExtend ?? NEVER_EXTEND) || pathCovered(file, ext.opusOnly) || !pathCovered(file, ext.patterns)) return false;
  if (!deleted.has(file)) return true;
  return pathCovered(file, ext.deleteExtend ?? DELETE_EXTEND) && !pathCovered(file, TEST_FILES);
}

/**
 * Čisté vyhodnocení. `issues` = [{ n, touches: string[] | null, error?: string }] (už rozbalené `viz #N`).
 * `autoExtend` = výstup `extendConfig`; rozšíření jen se známým seznamem smazaných souborů `deleted` (jinak fail closed = dnešní chování).
 * @returns {{ status: 'ok'|'outside'|'unknown', outside: string[], extended: string[], reason: string, issues: number[] }}
 */
export function evaluateScope({ files, issues, alwaysAllowed = [], autoExtend = null, deleted = null }) {
  const nums = issues.map((i) => i.n);
  if (issues.length === 0) return { status: 'unknown', outside: [], reason: 'PR nemá v popisu Refs #N', issues: nums };
  const bad = issues.find((i) => i.error || !Array.isArray(i.touches) || i.touches.length === 0);
  if (bad) return { status: 'unknown', outside: [], reason: bad.error ?? `issue #${bad.n} nemá touches`, issues: nums };
  if (!Array.isArray(files) || files.length === 0) return { status: 'unknown', outside: [], reason: 'PR nemá žádné soubory', issues: nums };
  const entries = [...issues.flatMap((i) => i.touches), ...alwaysAllowed];
  const ext = Array.isArray(deleted) ? autoExtend : null;
  const del = new Set(Array.isArray(deleted) ? deleted : []);
  const notCovered = [...new Set(files)].filter((f) => !pathCovered(f, entries)).sort();
  const extended = notCovered.filter((f) => extendable(f, ext, del));
  const outside = notCovered.filter((f) => !extended.includes(f));
  const refs = nums.map((n) => `#${n}`).join(', ');
  const plus = extended.length ? ` (+ ${extended.length} rozšířeno o testy / návody)` : '';
  if (outside.length === 0) return { status: 'ok', outside: [], extended, reason: `všech ${new Set(files).size} souborů v touches ${refs}${plus}`, issues: nums };
  return { status: 'outside', outside, extended, reason: `${outside.length} soubor(ů) mimo touches ${refs}${plus}`, issues: nums };
}

/** Načte touches issue `n` (s jednou úrovní `viz #M`). Chyby vrací v `error`, nehází. */
export async function loadIssueTouches(gh, n) {
  try {
    const issue = await gh.call('GET', `/issues/${n}`);
    const r = readTouches(issue?.body);
    if (r.viz === null) return { n, touches: r.touches };
    const ref = await gh.call('GET', `/issues/${r.viz}`);
    const r2 = readTouches(ref?.body);
    if (r2.viz !== null) return { n, touches: null, error: `issue #${n} → viz #${r.viz} → viz #${r2.viz} (víc než jedna úroveň odkazu)` };
    return { n, touches: r2.touches, ...(r2.touches ? {} : { error: `issue #${r.viz} (viz z #${n}) nemá touches` }) };
  } catch (err) {
    return { n, touches: null, error: `chyba čtení issue #${n} (${String(err?.status ?? err?.message ?? err).slice(0, 80)})` };
  }
}

/**
 * Celá kontrola jednoho PR přes GitHub API. Nikdy nehází: chyba = `unknown`. `pull` jde předat (už načtený).
 * `autoExtend` neuvedeno = `loadExtendConfig(root)` z datových souborů projektu (CLI Recenzenta běží z výchozí větve); null = bez rozšíření.
 */
export async function checkScope(gh, n, { alwaysAllowed = [], pull = null, autoExtend, root } = {}) {
  try {
    const pr = pull ?? await gh.call('GET', `/pulls/${n}`);
    const raw = await gh.paginate(`/pulls/${n}/files`);
    const files = raw.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean);
    // Smazané = status removed + původní cesta přejmenování (test přesunutý jinam zmizel ze svého místa = jako smazání).
    const deleted = raw.flatMap((f) => [f.status === 'removed' ? f.filename : null, f.previous_filename]).filter(Boolean);
    const refs = parseRefs(pr?.body);
    const issues = [];
    for (const r of refs) issues.push(await loadIssueTouches(gh, r));
    const ext = autoExtend === undefined ? loadExtendConfig(root) : autoExtend;
    return evaluateScope({ files, issues, alwaysAllowed, autoExtend: ext, deleted });
  } catch (err) {
    return { status: 'unknown', outside: [], reason: `chyba čtení PR #${n} (${String(err?.status ?? err?.message ?? err).slice(0, 80)})`, issues: [] };
  }
}

/** Jednořádkové shrnutí pro řádek plánu / log běhu. */
const extLine = (r) => (r.extended?.length ? `; rozšířeno o testy / návody: ${r.extended.slice(0, 5).join(', ')}${r.extended.length > 5 ? ` … (+${r.extended.length - 5})` : ''}` : '');
export function scopeLine(r) {
  if (r.status === 'ok') return `rozsah ok (${r.reason})${extLine(r)}`;
  if (r.status === 'outside') return `rozsah mimo touches: ${r.outside.slice(0, 5).join(', ')}${r.outside.length > 5 ? ` … (+${r.outside.length - 5})` : ''}${extLine(r)}`;
  return `rozsah nekontrolován (${r.reason})`;
}

/** Konfigurace z release-train dat › scopeCheck; chybějící nebo neznámý `mode` = `report` (nikdy neblokuje omylem). `queueCfg` = work-queue data (undefined = ze souboru projektu `root`). */
export function scopeConfig(cfg, queueCfg, root) {
  const s = cfg?.scopeCheck;
  if (!s || s.enabled === false) return null;
  const alwaysAllowed = Array.isArray(s.alwaysAllowed) ? s.alwaysAllowed.filter((x) => typeof x === 'string' && x !== '') : [];
  // autoExtend z téhož cfg (kapitán čte master) + opusOnly z work-queue na disku; `queueCfg` jde předat (testy).
  let queue = queueCfg;
  if (queue === undefined) { try { queue = loadProjectFile('workQueue', root); } catch { queue = null; } }
  return { mode: s.mode === 'block' ? 'block' : 'report', alwaysAllowed, autoExtend: extendConfig(cfg, queue) };
}

/** Text komentáře pro `outside` a pro `ok` s rozšířením (u `unknown` jen CLI / ruční výpis). `ok` bez rozšíření komentář nedostane. */
export function scopeCommentBody(r, sha, { mode = 'report', runUrl = '' } = {}) {
  const head = `${SCOPE_MARK}${sha} -->\n`;
  const foot = `\n\n${runUrl ? `Běh: ${runUrl}\n\n` : ''}---\n_Generated by [Claude Code](https://claude.ai/code)_`;
  if (r.status === 'unknown') return `${head}🔍 Kapitán: rozsah PR nekontrolován (${r.reason}). PR to neblokuje.${foot}`;
  const fmt = (a) => a.slice(0, MAX_LIST).map((f) => `- \`${f}\``).join('\n') + (a.length > MAX_LIST ? `\n- … a dalších ${a.length - MAX_LIST}` : '');
  const refs = r.issues.map((x) => `#${x}`).join(', ');
  const ext = r.extended?.length ? `\n\nRozšířeno o testy / návody (\`scopeCheck.autoExtend\`, #1182; REPORT musí mít \`${emit('heading.scopeExtension')}\`):\n\n${fmt(r.extended)}` : '';
  if (r.status === 'ok') return `${head}🔍 Kapitán: rozsah ok v \`touches\` ${refs} (hlava \`${sha.slice(0, 8)}\`).${ext}${foot}`;
  const tail = mode === 'block' ? 'Režim `block`: PR je zablokované.' : 'Režim `report`: jen hlášení, PR to neblokuje.';
  return `${head}🔍 Kapitán: soubory mimo \`touches\` ${refs} (hlava \`${sha.slice(0, 8)}\`):\n\n${fmt(r.outside)}${ext}\n\n${tail}${foot}`;
}

/**
 * Brána rozsahu pro `readyPr`. Nikdy nehází. `report`: komentář jednou na hlavu u `outside` i u `ok` s rozšířením (`extended`), vždy `{ block: false }`.
 * `block`: `outside` → `{ block: true, reason }` (komentář napíše `blockPr`). `unknown` = jen řádek v logu, nikdy blokace.
 * @returns {Promise<{ block: boolean, reason?: string, result: object | null, line: string }>}
 */
export async function scopeGate(gh, cfg, n, pull, { runUrl = '', queueCfg, root } = {}) {
  const sc = scopeConfig(cfg, queueCfg, root);
  if (!sc) return { block: false, result: null, line: 'rozsah nekontrolován (scopeCheck vypnutý)' };
  const result = await checkScope(gh, n, { alwaysAllowed: sc.alwaysAllowed, pull, autoExtend: sc.autoExtend, root });
  const line = scopeLine(result);
  if (sc.mode === 'block' && result.status === 'outside') {
    return { block: true, result, line, reason: `soubory mimo touches ${result.issues.map((x) => `#${x}`).join(', ')}: ${result.outside.slice(0, 10).join(', ')}${result.outside.length > 10 ? ' …' : ''}` };
  }
  if (result.status === 'outside' || result.extended?.length) {
    try {
      const sha = pull?.head?.sha ?? '';
      const comments = await gh.paginate(`/issues/${n}/comments`);
      if (!comments.some((c) => String(c.body ?? '').startsWith(`${SCOPE_MARK}${sha} `))) {
        await gh.call('POST', `/issues/${n}/comments`, { body: scopeCommentBody(result, sha, { mode: sc.mode, runUrl }) });
      }
    } catch (err) { console.log(`#${n}: komentář rozsahu se nezapsal (${String(err?.message ?? err).slice(0, 120)})`); }
  }
  return { block: false, result, line };
}
