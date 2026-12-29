// core/checks/self-check-data.mjs - data file of the session self-check plan (`files.selfCheck`, optional). New in the port (generalisation): upstream hard-coded
// the app folders, the test suites and the docs-sync location. Not configured = empty data (only local-checks, [docs-skip] and the docs-sync "skipped" row run);
// configured = it must load and be valid (fail closed: a broken file is an error, never "nothing to check").
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { isSafeRelPath } from './checks-file.mjs';

export const DEFAULT_TEST_DIR_NAMES = ['__tests__', 'test'];
const ID_RE = /^[a-z][a-z0-9:_.-]{0,60}$/;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const strList = (v, ok) => Array.isArray(v) && v.every((x) => typeof x === 'string' && ok(x));
const argvOk = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && !x.includes('\0'));
// A command is a bare program name (resolved through PATH) or a relative path inside the project.
const binOk = (b) => typeof b === 'string' && (/^[A-Za-z][A-Za-z0-9_-]*$/.test(b) || isSafeRelPath(b));

function suiteProblems(s, i) {
  const at = `suites[${i}]`;
  if (!isObj(s)) return [`${at}: not an object`];
  const p = [];
  if (typeof s.id !== 'string' || !ID_RE.test(s.id)) p.push(`${at}.id`);
  if (!strList(s.when, (x) => x.length > 0 && !x.startsWith('/') && !x.includes('..'))) p.push(`${at}.when: a non-empty list of path prefixes`);
  if (Array.isArray(s.when) && s.when.length === 0) p.push(`${at}.when: empty`);
  const hasDir = s.testDir !== undefined;
  const hasCmd = s.bin !== undefined || s.args !== undefined;
  if (hasDir === hasCmd) p.push(`${at}: exactly one of testDir or bin+args`);
  if (hasDir && !isSafeRelPath(s.testDir)) p.push(`${at}.testDir`);
  if (hasCmd && !(binOk(s.bin) && argvOk(s.args))) p.push(`${at}.bin / args`);
  if (hasCmd && (typeof s.label !== 'string' || s.label === '')) p.push(`${at}.label`);
  if (s.onFail !== undefined && typeof s.onFail !== 'string') p.push(`${at}.onFail`);
  return p;
}

/** @returns {{ appDirs: string[], testDirNames: string[], suites: object[], literalPaths: {roots: string[], extensions: string[]}, docsVerify: object|null, source: string|null }} */
export function loadSelfCheckData(root) {
  const config = loadProjectConfig(root);
  const rel = config.files?.selfCheck;
  const empty = { appDirs: [], testDirNames: DEFAULT_TEST_DIR_NAMES, suites: [], literalPaths: { roots: [], extensions: [] }, docsVerify: null, source: null };
  if (!rel) return empty;
  const doc = loadProjectFile('selfCheck', root);
  if (!isObj(doc)) throw new Error(`files.selfCheck (${rel}): the file is not an object`);
  const d = { ...empty, ...doc, source: rel };
  const p = [];
  if (!strList(d.appDirs, isSafeRelPath)) p.push('appDirs: a list of relative paths');
  if (!strList(d.testDirNames, (x) => /^[A-Za-z0-9_.-]+$/.test(x))) p.push('testDirNames: a list of folder names');
  if (!Array.isArray(d.suites)) p.push('suites: a list'); else d.suites.forEach((s, i) => p.push(...suiteProblems(s, i)));
  const ids = (Array.isArray(d.suites) ? d.suites : []).map((s) => s?.id);
  if (new Set(ids).size !== ids.length) p.push('suites: duplicate id');
  const lp = d.literalPaths;
  if (!isObj(lp) || !strList(lp.roots, (x) => /^[A-Za-z0-9_.-]+$/.test(x)) || !strList(lp.extensions, (x) => /^[a-z0-9]+$/.test(x))) p.push('literalPaths: { roots: [folder names], extensions: [extensions] }');
  if (d.docsVerify !== null && d.docsVerify !== undefined) {
    const v = d.docsVerify;
    if (!isObj(v) || typeof v.requires !== 'string' || v.requires === '' || v.requires.includes('\0') || !Array.isArray(v.steps) || v.steps.length === 0) p.push('docsVerify: { requires: <path>, steps: [..] }');
    else v.steps.forEach((s, i) => { if (!isObj(s) || !ID_RE.test(s.id ?? '') || typeof s.label !== 'string' || !binOk(s.bin) || !argvOk(s.args)) p.push(`docsVerify.steps[${i}]`); });
  } else d.docsVerify = null;
  if (p.length) throw new Error(`files.selfCheck (${rel}): ${p.join('; ')}`);
  return d;
}
