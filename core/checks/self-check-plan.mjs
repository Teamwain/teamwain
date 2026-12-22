// Ported from <upstream> scripts/ops/lib/self-check-plan.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/checks/self-check-plan.mjs - EFEKT-1-SELF-CHECK (#1145): pure plan of the checks CI runs on a PR that a session did not run before. No IO: everything comes through the inputs
// (files of the diff, commit subjects, added lines, existence of paths); self-check.mjs runs them. Logic 1:1; generalisation: the app folders, the test suites, the literal-path roots
// and the docs verification come from `files.selfCheck` (`data`), the local-checks command from `o.localChecks`.
// POUCENI(#1145): file names from the diff go only into an argv array (execFile), never into a shell string.

import { posix } from 'node:path';
import { DEFAULT_TEST_DIR_NAMES } from './self-check-data.mjs';

const startsWithAny = (file, prefixes) => prefixes.some((p) => file === p || file.startsWith(p));
const cmd = (id, label, bin, args, extra = {}) => ({ id, label, kind: 'run', bin, args, ...extra });

/** Počet slov předmětu (≥ 5 = platný důvod `[docs-skip]`). */
export const docsSkipReasonWords = (subject) => subject.replace(/\[docs-skip\]/i, '').trim().split(/\s+/).filter(Boolean).length;

/** Nejnovější `[docs-skip]` v předmětech (nejnovější první) musí mít ≥ 5 slov důvodu. @returns {string[]} problémy */
export function docsSkipProblems(subjects) {
  const s = (subjects ?? []).find((x) => /\[docs-skip\]/i.test(x));
  if (!s) return [];
  const words = docsSkipReasonWords(s);
  return words >= 5 ? [] : [`[docs-skip] má jen ${words} slov důvodu (CI chce ≥ 5): „${s}“`];
}

/** Doslovné cesty v přidaných řádcích musí existovat v gitu (hardcoded-paths F4-4). Bez nastavených `roots` se nic nehledá. @returns {string[]} problémy */
export function literalPathProblems(addedLines, exists, { roots = [], extensions = [] } = {}) {
  if (roots.length === 0 || extensions.length === 0) return [];
  const re = new RegExp(String.raw`["'` + '`' + String.raw`]((?:${roots.join('|')})\/[A-Za-z0-9_./-]*\.(?:${extensions.join('|')}))["'` + '`' + String.raw`]`, 'g');
  const problems = [];
  for (const line of addedLines ?? []) {
    for (const m of line.matchAll(re)) {
      if (!exists(m[1])) problems.push(`doslovná cesta „${m[1]}“ v git nic nenajde — použij existující soubor nebo cestu poskládej za běhu`);
    }
  }
  return [...new Set(problems)];
}

/**
 * @param {string[]} files  `git diff --name-only origin/<default branch>...HEAD`
 * @param {{ data?: object, localChecks?: {bin:string,args:string[]}, hasDocsVerify?: boolean, testDirs?: (dir:string)=>boolean, testFiles?: (dir:string)=>string[], subjects?: string[], addedLines?: string[], exists?: (p:string)=>boolean }} o
 * @returns {Array<{id:string,label:string,kind:'run'|'internal'|'skip',bin?:string,args?:string[],problems?:string[],note?:string}>}
 */
export function planChecks(files, o = {}) {
  const { data = {}, hasDocsVerify = false, testDirs = () => false, testFiles = () => [], subjects = [], addedLines = [], exists = () => true } = o;
  const { appDirs = [], testDirNames = DEFAULT_TEST_DIR_NAMES, suites = [], literalPaths = {}, docsVerify = null } = data;
  const lc = o.localChecks ?? { bin: 'node', args: ['core/checks/bin/local-checks.mjs'] };
  const plan = [cmd('local-checks', 'local-checks', lc.bin, lc.args)];
  const seen = new Set();
  const add = (item) => { if (!seen.has(item.id)) { seen.add(item.id); plan.push(item); } };
  const nodeTests = (dir) => {
    const list = testFiles(dir);
    if (list.length) add(cmd(`tests:${dir}`, `node --test ${dir}`, 'node', ['--test', ...list]));
  };

  for (const f of files) {
    // (b) nejbližší složka se __tests__/ nebo test/ nad změněným souborem
    for (let d = posix.dirname(f); d && d !== '.'; d = posix.dirname(d)) {
      const hit = testDirNames.map((n) => `${d}/${n}`).find((t) => testDirs(t));
      if (hit) { nodeTests(hit); break; }
    }
    // (a) aplikace (appDirs): jejich vlastní `npm test`
    const app = appDirs.find((a) => f.startsWith(`${a}/`));
    if (app) add(cmd(`npm-test:${app}`, `npm --prefix ${app} test`, 'npm', ['--prefix', app, 'test', '--if-present']));
  }
  // (c, d) sady z configu: testovací složka, nebo vlastní příkaz (např. Agent Eval bez zápisu), spouštěné změnou cest `when`
  for (const s of suites) {
    if (!files.some((f) => startsWithAny(f, s.when))) continue;
    if (s.testDir) nodeTests(s.testDir);
    else add(cmd(s.id, s.label, s.bin, s.args, s.onFail ? { onFail: s.onFail } : {}));
  }
  // (e) docs verify (žije mimo projekt, např. v APP repu): bez něj řádek „přeskočeno“, ne ❌
  if (docsVerify && hasDocsVerify) for (const s of docsVerify.steps) add(cmd(s.id, s.label, s.bin, s.args));
  else plan.push({ id: 'docs-sync', label: 'docs-sync', kind: 'skip', note: 'docs-sync přeskočen — chybí APP repo' });
  // (f) [docs-skip] a (g) doslovné cesty (záloha bez docs verify)
  plan.push({ id: 'docs-skip', label: '[docs-skip] ≥ 5 slov', kind: 'internal', problems: docsSkipProblems(subjects) });
  if (!(docsVerify && hasDocsVerify)) plan.push({ id: 'hardcoded-paths', label: 'doslovné cesty (záloha bez sítě)', kind: 'internal', problems: literalPathProblems(addedLines, exists, literalPaths) });
  return plan;
}
