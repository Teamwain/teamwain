// T19c2 (#440): ui-tokens gate - colours and fonts only from the design tokens; scans only changed lines; exception line; profiles; CLI; with mutations. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFAULT_TOKEN_FILES, evaluate, findingOf, okReason, scan, uiGlobsOf } from '../ui-tokens.mjs';
import { parseDiff } from '../slop-guard.mjs';
import { loadSchema, parseProjectConfig } from '#core/config/index.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';

const CLI = join(import.meta.dirname, '..', '..', 'gate', 'bin', 'ui-tokens.mjs');
const diffOf = (files) => files.map(([f, add]) => [`diff --git a/${f} b/${f}`, `--- a/${f}`, `+++ b/${f}`, '@@ -1 +1 @@', ...add.map((l) => `+${l}`)].join('\n')).join('\n');
const run = (files, o = {}) => evaluate({ perFile: parseDiff(diffOf(files)), design: o.design, profile: o.profile, okTexts: o.okTexts ?? [] });
const codes = (r) => r.problems.map((p) => p.code);
const OK = 'ui-tokens-ok: brand logo comes from the supplier file';

test('findingOf: colours (hex 3/4/6/8, rgb, hsl, Flutter Color) and fonts are found, tokens and comments are not', () => {
  for (const l of ['color: #3b82f6;', 'color: #FFF', 'a: #abcd', 'a: #3b82f6aa', 'bg: rgb(1, 2, 3)', 'bg: RGBA(0,0,0,.5)', 'bg: hsl(10 20% 30%)', 'const c = Color(0xFF6B9080);', 'Color.fromARGB(255, 1, 2, 3)', 'Color.fromRGBO(1, 2, 3, 1)', "style={{ color: '#3b82f6' }}"]) assert.equal(findingOf(l), 'color', l);
  for (const l of ['font-family: Inter, sans-serif;', "font-family: 'Inter';", 'fontFamily: "Inter",', "fontFamily: 'Inter'", 'fontFamily = `Inter`']) assert.equal(findingOf(l), 'font', l);
  for (const l of ['color: var(--color-primary);', 'bg: rgb(var(--c) / 50%)', 'font-family: var(--font-body);', 'font-family: inherit;', 'fontFamily: tokens.font.family,', 'fontFamily: theme.fontFamily', '// color: #3b82f6', '/* #fff */', ' * see #fff', 'x(); // was #fff', '<a href="#top">', 'this.#abc = 1;', 'a &#123; b', 'border: 1px solid;', "const id = 'abc';"]) assert.equal(findingOf(l), null, l);
  assert.equal(findingOf('* { color: #fff }'), 'color');
  assert.equal(findingOf('/* x */ color: #fff'), 'color');
});

test('a new hex in src/ui fails; in a token file it passes; a file outside the UI passes', () => {
  assert.deepEqual(codes(run([['src/ui/Button.tsx', ["const c = '#3b82f6';"]]])), ['color']);
  assert.deepEqual(codes(run([['src/ui/button.css', ['a { font-family: Inter; }']]])), ['font']);
  for (const f of DEFAULT_TOKEN_FILES) assert.deepEqual(codes(run([[f, ['x: #3b82f6', "fontFamily: 'Inter'"]]])), [], f);
  assert.deepEqual(codes(run([['src/server/mail.ts', ["const c = '#3b82f6';"]], ['README.md', ['#3b82f6']]])), []);
});

test('only changed lines count: an existing hex (not in the diff) passes, a moved line without content change passes', () => {
  assert.deepEqual(codes(run([])), []);
  // A rename without a change has no added lines in `git diff -M`.
  assert.deepEqual(codes(run([['src/ui/Moved.tsx', []]])), []);
});

test('exception: a line with a reason of 5+ words in the PR body allows it; fewer words or no line fails; the token files need no exception', () => {
  const f = [['src/ui/A.tsx', ["const c = '#3b82f6';"]]];
  assert.deepEqual(codes(run(f, { okTexts: [`text\n${OK}`] })), []);
  assert.deepEqual(codes(run(f, { okTexts: ['ui-tokens-ok: because'] })), ['color', 'okShort']);
  assert.deepEqual(codes(run(f, { okTexts: ['ui-tokens-ok: only four words here'] })), ['color', 'okShort']);
  assert.deepEqual(codes(run(f, { okTexts: ['slop-ok: a long enough reason for the slop guard'] })), ['color']);
  assert.deepEqual(codes(run(f, { okTexts: [] })), ['color']);
  assert.deepEqual(okReason(['> - ui-tokens-ok: five words are exactly enough']), { reason: 'five words are exactly enough' });
});

test('profiles: flutter Color(0x..) fails in lib/ui, expo checks any file of src/ui, a profile without a UI checks nothing, config overrides', () => {
  assert.deepEqual(codes(run([['lib/ui/home.dart', ['final c = Color(0xFF6B9080);']]], { profile: 'flutter' })), ['color']);
  assert.deepEqual(codes(run([['lib/ui/theme.dart', ['final c = Color(0xFF6B9080);']]], { profile: 'flutter' })), []);
  assert.deepEqual(codes(run([['src/ui/Home.tsx', ["color: '#fff'"]]], { profile: 'flutter' })), []);
  assert.deepEqual(codes(run([['src/ui/Home.js', ["color: '#fff'"]]], { profile: 'expo' })), ['color']);
  assert.deepEqual(codes(run([['src/ui/Home.tsx', ["color: '#fff'"]]], { profile: 'python-data' })), []);
  assert.deepEqual(codes(run([['src/ui/Home.tsx', ["color: '#fff'"]]], { profile: 'unsure' })), ['color']);
  assert.deepEqual(uiGlobsOf({ design: { uiGlobs: ['app/**'] }, profile: 'flutter' }), ['app/**']);
  assert.deepEqual(codes(run([['app/x.ts', ["c: '#fff'"]], ['src/ui/x.ts', ["c: '#fff'"]]], { design: { uiGlobs: ['app/**'] } })), ['color']);
  // tokenFiles from the config replace the default list (exact paths).
  assert.deepEqual(codes(run([['src/ui/brand.ts', ["c: '#fff'"]]], { design: { tokenFiles: ['src/ui/brand.ts'] } })), []);
  assert.deepEqual(codes(run([['src/ui/tokens.ts', ["c: '#fff'"]]], { design: { tokenFiles: ['src/ui/brand.ts'] } })), ['color']);
});

test('mutation: switching the scan off (no UI globs) lets the colour through, so the tests above guard the protection', () => {
  const perFile = parseDiff(diffOf([['src/ui/A.tsx', ["const c = '#3b82f6';"]]]));
  assert.equal(scan({ perFile, uiGlobs: ['src/ui/**'] }).length, 1);
  assert.equal(scan({ perFile, uiGlobs: [] }).length, 0);
  assert.equal(scan({ perFile, uiGlobs: ['src/ui/**'], tokenFiles: ['src/ui/A.tsx'] }).length, 0);
});

test('schema: `design` accepts globs and exact token files, refuses wildcards in tokenFiles and unknown keys; the catalogs have every message in every language', () => {
  const cfg = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'examples', 'full-featured', 'teamwain.config.json'), 'utf8'));
  assert.equal(parseProjectConfig({ ...cfg, design: { uiGlobs: ['src/ui/**'], tokenFiles: ['src/ui/theme.ts'] } }).design.tokenFiles[0], 'src/ui/theme.ts');
  for (const bad of [{ tokenFiles: ['src/ui/*.ts'] }, { tokenFiles: ['../x'] }, { uiGlobs: ['/abs'] }, { other: 1 }]) assert.throws(() => parseProjectConfig({ ...cfg, design: bad }), /design/, JSON.stringify(bad));
  assert.ok(loadSchema().properties.design);
  assert.deepEqual(uiGlobsOf({ design: { uiGlobs: [] }, profile: 'flutter' }), ['lib/ui/**/*.dart'], 'an empty list falls back to the profile default (the validator does not enforce minItems)');
  for (const lang of LANGUAGES) for (const code of ['color', 'font', 'okShort', 'hint']) assert.match(t(`gate.uitokens.${code}`, { file: 'a', text: 'b', min: 5 }, lang), /\S{3}/, `${lang} ${code}`);
});

// ---- CLI over a real git repository ----
const git = (dir, ...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
function put(dir, files) { for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); } }
function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ui-tokens-'));
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 'T');
  put(dir, files); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base'); git(dir, 'checkout', '-q', '-b', 'pr');
  return dir;
}
function commit(dir, files) { put(dir, files); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'change'); }
function cli(dir, args = [], env = {}) {
  const clean = { ...process.env }; for (const k of ['UI_TOKENS_PR_BODY', 'SLOP_PR_BODY', 'TEAMWAIN_TRUSTED_ROOT', 'TEAMWAIN_PROJECT_ROOT', 'GITHUB_WORKSPACE']) delete clean[k];
  return spawnSync('node', [CLI, '--root', dir, '--base', 'main', ...args], { cwd: dir, encoding: 'utf8', env: { ...clean, ...env } });
}

test('CLI: an old colour passes, a new one fails with a readable message (en, cs, de), the exception from the PR body passes, no network', () => {
  const dir = repo({ 'src/ui/App.tsx': "export const old = '#112233';\n", 'design/tokens.json': '{}\n' });
  assert.equal(cli(dir).status, 0);
  commit(dir, { 'src/ui/App.tsx': "export const old = '#112233';\nexport const fresh = '#3b82f6';\n" });
  const en = cli(dir);
  assert.equal(en.status, 1);
  assert.match(en.stderr, /src\/ui\/App\.tsx: a colour written by hand in the UI/);
  assert.match(en.stderr, /design\/tokens\.json/);
  assert.doesNotMatch(en.stderr, /#112233/);
  assert.match(cli(dir, ['--language', 'cs']).stderr, /barva napsaná natvrdo/);
  assert.match(cli(dir, ['--language', 'de']).stderr, /fest in die UI geschrieben/);
  assert.equal(cli(dir, [], { UI_TOKENS_PR_BODY: `x\n${OK}` }).status, 0);
  assert.equal(cli(dir, [], { SLOP_PR_BODY: `x\n${OK}` }).status, 0);
  const short = cli(dir, [], { UI_TOKENS_PR_BODY: 'ui-tokens-ok: no' });
  assert.equal(short.status, 1);
  assert.match(short.stderr, /at least 5 words/);
});

test('CLI: the token file may change, a font fails, the config of the trusted copy is used (the PR tree cannot widen it), a broken config is exit 2', () => {
  const cfg = JSON.stringify({ ...JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'examples', 'full-featured', 'teamwain.config.json'), 'utf8')), app: { profile: 'flutter' } });
  const dir = repo({ 'teamwain.config.json': cfg, 'lib/ui/theme.dart': '// theme\n', 'lib/ui/home.dart': '// home\n', 'src/ui/x.ts': '// x\n' });
  commit(dir, { 'lib/ui/theme.dart': 'final c = Color(0xFF6B9080);\n', 'src/ui/x.ts': "const c = '#fff';\n" });
  assert.equal(cli(dir).status, 0, 'token file + a file outside the flutter UI');
  commit(dir, { 'lib/ui/home.dart': "const t = TextStyle(fontFamily: 'Inter');\n" });
  const bad = cli(dir, ['--language', 'en']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /lib\/ui\/home\.dart: a font written by hand/);
  // The PR tree widens its own exceptions: the gate reads the config from the trusted copy, so this must still fail.
  const trusted = repo({ 'teamwain.config.json': cfg });
  commit(dir, { 'teamwain.config.json': JSON.stringify({ ...JSON.parse(cfg), design: { tokenFiles: ['lib/ui/home.dart'] } }) });
  assert.equal(cli(dir, [], { TEAMWAIN_TRUSTED_ROOT: trusted }).status, 1);
  commit(dir, { 'teamwain.config.json': '{ nope' });
  assert.equal(cli(dir).status, 2);
});

test('CLI: a project without teamwain.config.json uses the web defaults', () => {
  const dir = repo({ 'src/ui/a.css': '/* a */\n' });
  commit(dir, { 'src/ui/a.css': '/* a */\na { color: #3b82f6; }\n' });
  assert.equal(cli(dir).status, 1);
  commit(dir, { 'src/ui/a.css': '/* a */\na { color: var(--color-primary); }\n' });
  assert.equal(cli(dir).status, 0);
});
