// Shared by the tests of `takeover apply` (T94k, #966): made-up projects on the disk and what the takeover would decide in them.
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { levelOf } from '#core/approval/require.mjs';
import { classifyRisk } from '#core/risk/risk.mjs';
import { applyPlan } from '../apply.mjs';
import { applyLines } from '../apply-report.mjs';

const dirs = [];
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
export const put = (d, rel, data) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), typeof data === 'string' ? data : JSON.stringify(data)); };
export const fresh = (files = {}) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 't94k-')));
  dirs.push(d);
  for (const [rel, data] of Object.entries(files)) put(d, rel, data);
  return d;
};
/** The whole tree: kind, rights and content of every file, folder and link. */
export const tree = (d, rel = '') => Object.fromEntries(readdirSync(join(d, rel)).sort().flatMap((n) => {
  const path = rel ? `${rel}/${n}` : n;
  const st = lstatSync(join(d, path));
  const what = st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'folder' : readFileSync(join(d, path), 'base64');
  return [[path, `${st.mode.toString(8)} ${what}`], ...(st.isDirectory() ? Object.entries(tree(d, path)) : [])];
}));
export const SAID = { repo: 'acme/app', owner: 'jo', defaultBranch: 'main', timezone: 'Europe/Prague', commands: { install: 'true', build: 'make', check: 'make check', checkFull: 'make test' } };
export const WEB = { 'package.json': { name: 'w', dependencies: { react: '1' }, scripts: { build: 'vite build', test: 'vitest' } }, 'package-lock.json': '{}', 'index.html': '', 'src/a.js': 'x\r\n' };

/** What `apply` would write into the project (a folder, or files next to WEB) and what follows from it. `owner: undefined` = nobody was named by the person. */
export function outcome(project, { answers = SAID, ...o } = {}) {
  const dir = typeof project === 'string' ? project : fresh({ ...WEB, ...project });
  const r = applyPlan(dir, { answers, ...o });
  if (r.refusal) return { dir, r };
  const data = (name) => JSON.parse(r.files.find((f) => new RegExp(`(?:^|/)(?:teamwain-)*${name}\\.json$`).test(f.path)).text);
  return {
    dir, r, data,
    config: JSON.parse(r.files.find((f) => f.path === 'teamwain.config.json').text),
    train: () => data('release-train'),
    risk: (path) => classifyRisk([path], data('risk'), { readFile: () => 'x' }).level,
    level: (step) => { try { return levelOf(step, data('approval-tiers')); } catch { return 'refused'; } },
    lines: (lang = 'en', written = false) => applyLines(r, lang, { written }).join('\n'),
  };
}
export const withoutOwner = () => { const { owner, ...rest } = SAID; return rest; };
