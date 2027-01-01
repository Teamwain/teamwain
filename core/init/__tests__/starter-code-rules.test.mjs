// T88e (#824): each starter code rule stops a change. The two regex rules are checked here; all of them run through the real Semgrep when
// TEAMWAIN_SEMGREP_BIN names one (nothing is installed by the tests).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { initIn, tmp } from './helpers.mjs';
import { main as semgrep } from '#core/security/semgrep.mjs';
import { TEMPLATES_DIR } from '../plan.mjs';
import { scanArgs } from '#core/security/semgrep-paths.mjs';

const RULES = TEMPLATES_DIR;
/** The rule as a JS matcher. PCRE only: `(*SKIP)(*FAIL)` = "consume, but it is no finding" (here a named group marks such a match), `*+` = no backtracking. */
const findingsOf = (id) => {
  const [, flags, src] = /pattern-regex: \(\?([im]+)\)(.+)/.exec(readFileSync(join(RULES, 'code-rules', 'rules', `${id}.yml`), 'utf8'));
  let n = 0;
  const re = new RegExp(src.replaceAll('(*SKIP)(*FAIL)', () => `(?<skip${n++}>)`).replaceAll(')*+', ')*'), `${flags}g`);
  return (text) => [...text.matchAll(re)].filter((m) => Object.values(m.groups ?? {}).every((g) => g === undefined)).map((m) => m[0]);
};
const BAD = {
  'no-unsafe-html': ['src/a.ts', 'document.body.innerHTML = location.hash;\n'],
  'no-eval': ['src/b.ts', 'eval(location.hash);\n'],
  'no-browser-secret': ['src/c.ts', 'export const k = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY;\n'],
  'no-rls-off': ['supabase/m.sql', 'alter table t disable row level security;\n'],
};
/** The second way of `no-unsafe-html`: the JSX attribute. */
const BAD_JSX = ['src/d.tsx', 'export const D = (p: { h: string }) => <div dangerouslySetInnerHTML={{ __html: p.h }} />;\n'];
/** Scripts written inside an HTML file have their own rules. */
const BAD_HTML = { 'no-unsafe-html-inline': ['src/i.html', '<script>\n  document.body.innerHTML = location.hash;\n</script>\n'], 'no-eval-inline': ['src/j.html', '<script>\n  eval(location.hash);\n</script>\n'] };
const CLEAN = 'document.body.innerHTML = "<p></p>";\nexport const k = import.meta.env.VITE_SUPABASE_ANON_KEY;\n';

test('regex rules: the bad line matches; clean code and comments do not', () => {
  const bad = {
    'no-browser-secret': [BAD['no-browser-secret'][1], 'const k = env.VITE_SUPABASE_SERVICE_KEY;', 'const a = ["https://x.test", env.PUBLIC_API_SECRET];', 'VITE_APP_PRIVATE_KEY=x'],
    'no-rls-off': [BAD['no-rls-off'][1], 'ALTER TABLE t\n  DISABLE ROW LEVEL SECURITY;', "select '/*'; alter table t disable row level security; select '*/';", '/* why */ alter table t disable row level security;', "execute 'alter table t disable row level security';"],
  };
  const clean = {
    'no-browser-secret': [CLEAN, '// VITE_SUPABASE_SERVICE_ROLE_KEY', 'x(); // not VITE_X_SECRET', '# VITE_X_SECRET=', ' * VITE_X_SECRET', '<!-- VITE_X_SECRET -->'],
    'no-rls-off': ['alter table t enable row level security;', '-- disable row level security', 'select 1; -- never disable row level security', '/* disable row level security */', '/* never\n   disable row level security\n   here */\nselect 1;', "/* don't */ select 1; -- disable row level security"],
  };
  for (const id of Object.keys(bad)) {
    for (const text of bad[id]) assert.equal(findingsOf(id)(text).length, 1, `${id}: ${text}`);
    for (const text of clean[id]) assert.deepEqual(findingsOf(id)(text), [], `${id}: ${text}`);
  }
});

// CI installs no Semgrep, so a changed rule would stay green there: the content of every rule and bad sample is pinned here. After a deliberate change
// run `semgrep --test --config .semgrep/rules .semgrep/fixtures` with the version of VERSION, then update the digest.
const DIGESTS = {
  'rules/no-browser-secret.yml': 'b5b702c719beac86',
  'rules/no-eval-inline.yml': '6a191c5d67c1f7a9',
  'rules/no-eval.yml': '59669b129d80e80c',
  'rules/no-rls-off.yml': 'dfb46b0f1b262089',
  'rules/no-unsafe-html-inline.yml': '4c11c136d4257aca',
  'rules/no-unsafe-html.yml': '42ce57d757025791',
  'fixtures/no-browser-secret.js': '8c2e6f37e6dc1108',
  'fixtures/no-eval-inline.html': 'a73b7fa2fe3b74ba',
  'fixtures/no-eval.js': '4624939ac9e43847',
  'fixtures/no-rls-off.sql': 'a1aab413b63f6401',
  'fixtures/no-unsafe-html-inline.html': '83cece1476ebc06b',
  'fixtures/no-unsafe-html.tsx': 'd5920a3a94fb6f8e',
};
test('the rules and their samples are what was verified with the real Semgrep', () => {
  const found = {};
  for (const dir of ['rules', 'fixtures']) for (const f of readdirSync(join(RULES, 'code-rules', dir)).sort()) {
    found[`${dir}/${f}`] = createHash('sha256').update(readFileSync(join(RULES, 'code-rules', dir, f), 'utf8').replaceAll('\r\n', '\n')).digest('hex').slice(0, 16);
  }
  assert.deepEqual(found, DIGESTS);
});

const bin = process.env.TEAMWAIN_SEMGREP_BIN;
test('real Semgrep: every rule finds its bad sample and nothing in clean code', { skip: bin ? false : 'TEAMWAIN_SEMGREP_BIN not set' }, () => {
  const dir = tmp();
  for (const [file, text] of [...Object.values(BAD), ...Object.values(BAD_HTML), BAD_JSX, ['src/ok.ts', CLEAN]]) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
  const args = scanArgs(RULES, ['src', 'supabase'], 'code-rules');
  const r = spawnSync(bin, args, { cwd: dir, encoding: 'utf8' });
  const found = JSON.parse(r.stdout).results.map((x) => `${x.check_id.split('.').pop()} ${x.path}`).sort();
  assert.deepEqual(found, [...Object.entries({ ...BAD, ...BAD_HTML }).map(([id, [file]]) => `${id} ${file}`), `no-unsafe-html ${BAD_JSX[0]}`].sort());
});

test('real Semgrep over a new project: everything outside the exceptions is scanned, the project itself is clean', { skip: bin ? false : 'TEAMWAIN_SEMGREP_BIN not set' }, () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  const scan = () => {
    let found;
    const runSemgrep = (_b, args, _t, opts) => { const r = spawnSync(bin, args, { ...opts, encoding: 'utf8' }); found = JSON.parse(r.stdout).results.map((x) => x.path).sort(); return r; };
    const code = semgrep([`--root=${dir}`, '--use-tree', '--no-strict'], { out: () => {}, err: () => {}, warn: () => {}, env: {}, gitCtx: () => ({ hasBase: true, ahead: true, changedFiles: [] }), acquire: () => ({ binary: bin }), runSemgrep });
    return { code, found };
  };
  assert.deepEqual(scan(), { code: 0, found: [] });
  const js = BAD['no-eval'][1];
  const sql = BAD['no-rls-off'][1];
  const bad = { 'api/run.js': js, 'utils.js': js, 'js/x.js': BAD['no-unsafe-html'][1], 'schema.sql': sql, 'migrations/1.sql': sql };
  const out = { 'node_modules/a/i.js': js, '.next/s.js': js, 'out/o.js': js, 'coverage/c.js': js };
  for (const [file, text] of Object.entries({ ...bad, ...out })) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
  assert.deepEqual(scan(), { code: 1, found: Object.keys(bad).sort() });
});
