// Ported from <upstream> scripts/release/lib/test-weakening.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md)
// Port: unchanged logic (pure, imports only node: modules). Used by core/risk/pr-risk.mjs; off unless the risk data sets b.testWeakening.mode (shadow | enforce).
// T182 (#1388): the functions at the end of the file serve only core/risk/bin/weak-tests.mjs (the Recenzent, every project); pr-risk.mjs does not call them.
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

// ---- T182 (#1388): only for core/risk/bin/weak-tests.mjs; the computation of the risk above does not change.

const COMMENT_LINE = /^[-+]\s*\/\//;
const TEST_TITLE = /^(?:await\s+)?(?:[fx]?it|x?test)(?:\.\w+)*\s*(?:\([^()]{0,300}\)\s*)?\(\s*['"`]/;
const QUOTED = /(?:'(?:[^'\\\n]|\\.){0,300}'|"(?:[^"\\\n]|\\.){0,300}"|`(?:[^`\\]|\\.){0,300}`)/.source;
const EMPTY_TEST = new RegExp(String.raw`(?<![\w.$])(?:it|test)\s*\(\s*${QUOTED}\s*,\s*(?:\{[^{}]{0,300}\}\s*,\s*)?(?:async\b\s*)?(?:function(?:\s+\w+)?\s*\([^()]{0,300}\)|(?:\([^()]{0,300}\)|\w+)\s*=>)\s*\{\s*\}`);

const CODE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_NAME = /\.(test|spec)\.[cm]?[jt]sx?$/;
const TEST_CALL = /(?<![\w.$])(?:[fx]?(?:it|describe)|x?test|suite)(?:\.\w+)*\s*\(/;
// Ways to switch a test off that SKIP_PATTERNS does not know; read over all added lines at once, a call may span several.
const MORE_SKIPS = [
  /\.(?:skipIf|runIf)\s*\(/,
  /(?<![\w.$])(?:xtest|fdescribe)\s*\(/,
  /(?<![\w.$])fit\s*\(\s*['"`]/,
  new RegExp(String.raw`(?<![\w.$])(?:it|test|describe|suite)\s*\(\s*(?:(?:${QUOTED}|[\w.]+)\s*,\s*)?\{[^{}]{0,300}?\bskip\s*:\s*(['"` + '`' + String.raw`])(?!\1)`),
];

/** A JS / TS file that a test runner starts, by its path: not data, a snapshot or `sum.test.js.bak`. */
const isTestFile = (p) => isTestPath(p) && CODE_FILE.test(p);
/** Was the file a test? A file that is only in `__tests__/` can be a helper, so its text decides; `read` returns the text. */
export const heldTests = (p, read) => {
  if (!isTestFile(p)) return false;
  if (TEST_NAME.test(p)) return true;
  const text = read();
  return TEST_CALL.test(text) || countAsserts([text]) > 0;
};

/** Files whose content the weakening check reads: tests, the configuration of the test runner, package.json. */
export const isCheckedPath = (p) => isTestFile(p) || TEST_CONFIG_PATH.test(p) || PACKAGE_JSON.test(p);

/** Lines that decide (a title of a test, a check, a skip) with the key `title + line`; a line without a known title has no key. A new hunk forgets the title. */
function decidingLines(file) {
  const title = { '+': null, '-': null };
  const out = [];
  file.lines.forEach((line, at) => {
    if (line.startsWith('@@')) { title['+'] = null; title['-'] = null; return; }
    const sign = line[0];
    if (sign !== '+' && sign !== '-') return;
    const text = line.slice(1).trim();
    if (TEST_TITLE.test(text)) title[sign] = text;
    else if (!countAsserts([text]) && !SKIP_PATTERNS.some((re) => re.test(text))) return;
    out.push({ file, at, sign, key: title[sign] && `${title[sign]}\n${text}` });
  });
  return out;
}

/**
 * Prepares the files for `weakeningFindings`: a commented-out line does not count as a check, and a test moved without a change (the same title and the same lines,
 * inside a file or to another test file) is neither removed nor added. A deleted test file is left out only when all of its tests moved.
 * A line is paired only under the same title: a new test elsewhere must not hide a check that disappeared.
 */
export function withoutMovedTests(files) {
  const parsed = files.map((f) => (isTestFile(f.path) && typeof f.patch === 'string'
    ? { ...f, lines: f.patch.split('\n').filter((l) => !COMMENT_LINE.test(l)) } : f));
  const deciding = parsed.filter((f) => f.lines).flatMap(decidingLines);
  const added = new Map();
  for (const d of deciding) {
    if (d.sign !== '+' || !d.key) continue;
    if (!added.has(d.key)) added.set(d.key, []);
    added.get(d.key).push(d);
  }
  const moved = new Set();
  for (const d of deciding) {
    const pair = d.sign === '-' && d.key ? added.get(d.key)?.pop() : undefined;
    if (pair) moved.add(d).add(pair);
  }
  const gone = (f) => {
    const removed = deciding.filter((d) => d.file === f && d.sign === '-');
    return f.status === 'removed' && removed.length > 0 && removed.every((d) => moved.has(d));
  };
  const movedAt = new Map();
  for (const d of moved) movedAt.set(d.file, (movedAt.get(d.file) ?? new Set()).add(d.at));
  return parsed.filter((f) => !f.lines || !gone(f))
    .map((f) => (f.lines ? { ...f, lines: undefined, patch: f.lines.filter((_, at) => !movedAt.get(f)?.has(at)).join('\n') } : f));
}

/**
 * Kinds of findings of one file for the command. `file.wasTest` = `heldTests` of the file before the change (only for a removed or renamed one).
 * A test renamed to a name that no runner starts is `deleted`. A new configuration narrows nothing, so its scope is no finding; `passWithNoTests` in it still is.
 */
export function commandKinds(file) {
  if (file.status === 'removed') return file.wasTest ? ['deleted'] : [];
  if (file.status === 'renamed' && file.wasTest && !isTestFile(file.path)) return ['deleted'];
  const kinds = new Set(weakeningFindings({ files: [{ ...file, previousPath: '' }] }).map((f) => f.kind));
  if (file.status === 'added') kinds.delete('scope');
  if (isTestFile(file.path)) {
    const added = patchLines(file.patch ?? '', '+').join('\n');
    if (MORE_SKIPS.some((re) => re.test(added))) kinds.add('skip');
    if (EMPTY_TEST.test(added)) kinds.add('emptyTest'); // it always passes
  }
  return [...kinds];
}
