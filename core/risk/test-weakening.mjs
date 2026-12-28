// Ported from <upstream> scripts/release/lib/test-weakening.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md)
// Port: unchanged logic (pure, imports only node: modules). Used by core/risk/pr-risk.mjs; off unless the risk data sets b.testWeakening.mode (shadow | enforce).
// scripts/release/lib/test-weakening.mjs — BRANA-D3-1 (díra D3): oslabení testů v PR, čistá logika bez I/O.
//
// Sdílí ji brána `check:full` (scripts/checks/test-guard.mjs, nad `git diff`) i riziko PR
// (scripts/release/lib/pr-risk.mjs, nad `patch` z `/pulls/N/files`). Soubor je v `riskB.trustClosure`
// (deploy/release-train.json) — importuje jen `node:` moduly, nic ze `scripts/checks/` ani odjinud.
// Text patche a commitů se jen prohledává regexy; nic z PR se nespouští.

const TEST_PATH = /(^|\/)__tests__\/|\.(test|spec)\.[^/]+$/;
export const SKIP_PATTERNS = [
  /\.(skip|only|todo)\s*\(/,
  /\{\s*skip\s*:\s*true/,
  /\b(xit|xdescribe)\s*\(/,
];
const ASSERT_CALL = /\b(assert|expect)\b[\w.]*\s*\(/g;
const OVERRIDE_LINE = /^Test-Removal-Ok:[ \t]*(.*)$/gm;

const TEST_CONFIG_PATH = /(^|\/)(jest|vitest)\.config\.[^/]+$/;
const PACKAGE_JSON = /(^|\/)package\.json$/;
const CONFIG_SCOPE_KEYS = /\b(testPathIgnorePatterns|testMatch|testRegex|include|exclude)\b/;
const PASS_WITH_NO_TESTS = /passWithNoTests\s*"?\s*[:=]\s*(true|1)\b|--passWithNoTests\b|--pass-with-no-tests\b/;

export const isTestPath = (p) => TEST_PATH.test(p);

/** Počet volání assert/expect v řádcích. */
export const countAsserts = (lines) => lines.reduce((n, l) => n + (l.match(ASSERT_CALL) || []).length, 0);

/** Důvody ze všech řádků `Test-Removal-Ok: <důvod>` v tělech commitů (oříznuté, v pořadí výskytu). */
export function overrideReasons(commitMessages) {
  const out = [];
  for (const msg of commitMessages || []) for (const m of String(msg).matchAll(OVERRIDE_LINE)) out.push(m[1].trim());
  return out;
}

// Řádky patche se znaménkem `sign` (bez hlaviček `+++` / `---`), bez znaménka.
const patchLines = (patch, sign) => String(patch).split('\n')
  .filter((l) => l.startsWith(sign) && !l.startsWith(sign.repeat(3)))
  .map((l) => l.slice(1));
const short = (l) => l.trim().slice(0, 100);

/**
 * Oslabení testů v PR podle polí z `/pulls/N/files`.
 * `files`: [{ path, previousPath, status, changes, patch }] (status jako GitHub: added / modified / removed / renamed …);
 * `commitMessages`: texty commitů PR. Vrací pole nálezů `{ kind, message }`; prázdné pole = bez nálezu.
 * kind: deleted · skip · assertDrop · passWithNoTests · scope · override · unverifiable (chybí `patch` — o fail closed rozhoduje volající).
 */
export function weakeningFindings({ files = [], commitMessages = [] } = {}) {
  const out = [];
  const add = (kind, message) => out.push({ kind, message });
  for (const f of files || []) {
    const path = f.path || '';
    const prev = f.previousPath || '';
    const testNow = isTestPath(path);
    const testPrev = Boolean(prev) && isTestPath(prev);
    if (f.status === 'removed') {
      if (testNow) add('deleted', `smazaný testový soubor: ${path}`);
      continue;
    }
    if (f.status === 'renamed' && testPrev && !testNow) { add('deleted', `testový soubor přejmenován mimo testy: ${prev} → ${path}`); continue; }
    const isConfig = TEST_CONFIG_PATH.test(path);
    const isPkg = PACKAGE_JSON.test(path);
    if (!testNow && !isConfig && !isPkg) continue;
    if (typeof f.patch !== 'string') {
      // Přejmenování beze změny obsahu GitHub vrací bez `patch` — to není oslabení.
      if (f.status !== 'renamed' || f.changes !== 0) add('unverifiable', `diff souboru ${path} není k dispozici, nelze ověřit`);
      continue;
    }
    const added = patchLines(f.patch, '+');
    const removed = patchLines(f.patch, '-');
    if (testNow) {
      for (const l of added) if (SKIP_PATTERNS.some((re) => re.test(l))) add('skip', `přidané skip/only/todo v ${path}: ${short(l)}`);
      const before = countAsserts(removed);
      const after = countAsserts(added);
      if (before > after) add('assertDrop', `úbytek asercí v ${path}: -${before} / +${after}`);
    }
    if (isConfig || isPkg) {
      for (const l of added) if (PASS_WITH_NO_TESTS.test(l)) add('passWithNoTests', `passWithNoTests v ${path}: ${short(l)}`);
    }
    if (isConfig) {
      const hit = [...added, ...removed].find((l) => CONFIG_SCOPE_KEYS.test(l));
      if (hit) add('scope', `změna rozsahu testů v ${path}: ${short(hit)}`);
    }
  }
  for (const reason of overrideReasons(commitMessages)) add('override', `Test-Removal-Ok v commitu: ${reason.slice(0, 100)}`);
  return out;
}
