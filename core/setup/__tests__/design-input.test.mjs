// T19b (#398): the question "Do you have a design?" in the form of the installation, in the answers and in the bootstrap (`setup --ci`). Offline: the fake `gh` / `git` of fake-gh.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { realpathSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { notifyChannels } from '#core/init/init.mjs';
import { buildTemplate } from '#core/template/build.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { QUESTIONS, initOptions, normalizeAnswers } from '../answers.mjs';
import { defaultTokens } from '#core/design/tokens.mjs';
import { runSetupCi, stagedInit } from '../ci.mjs';
import { FORM_KEYS, formLabel, issueFormYaml, parseIssueForm } from '../issue-form.mjs';
import { DATE, fakeGithub, noDoctor, project } from './fake-gh.mjs';
import { formBody } from './form-body.mjs';

const TOKEN = `${'ghs'}_${'FAKE-INSTALLATION-TOKEN-0123456789'}`;
const ENV = { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'acme/demo' };
const BASE = { approvers: 'second-user', run: 'actions', deploy: 'command', notify: notifyChannels()[0], trialIssue: 'yes', chat: 'no', collaborators: 'no' };
const RAW = { repo: 'acme/demo', projectLanguage: 'en' };

/** The real template repository (the bootstrap starts from it: no package.json, so the starter is written; without network its lockfile cannot be made, which does not matter for the design files). */
function ready(lang = 'en') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-design-repo-')));
  const made = buildTemplate({ out: dir, lang });
  assert.equal(made.code, 0, made.lines.join('\n'));
  return dir;
}
async function install(values, { dir, lang = 'en' } = {}) {
  dir ??= ready(lang);
  const f = fakeGithub({ users: { acme: 11, 'second-user': 22 }, issues: [{ number: 1, state: 'open', title: 'Install teamwain', author_association: 'OWNER', body: formBody({ ...BASE, ...values }, lang), labels: [] }], forbidden: [/\/rulesets$/] });
  const r = await runSetupCi({ issue: 1, dir, env: ENV, exec: f.exec, doctor: noDoctor, date: DATE });
  return { r, dir, f, comment: (f.st.comments ?? []).map((c) => c.body).join('\n') };
}
const read = (dir, p) => readFileSync(join(dir, p), 'utf8');

test('the form has the two design fields before the advisor field, in every language; the dropdown preselects `none`', () => {
  assert.deepEqual(QUESTIONS.slice(-2).map((q) => q.key), ['design', 'designDetail']);
  assert.ok(FORM_KEYS.includes('design') && FORM_KEYS.includes('designDetail'));
  for (const lang of LANGUAGES) {
    const yaml = issueFormYaml(lang, { advisor: true });
    const ids = [...yaml.matchAll(/^ {4}id: (\S+)$/gm)].map((m) => m[1]);
    assert.ok(ids.indexOf('design') > -1 && ids.indexOf('designDetail') === ids.indexOf('design') + 1 && ids.at(-1) === 'advisor', `${lang}: ${ids.join(',')}`);
    const block = yaml.split('    id: design\n')[1].split('  - type:')[0];
    for (const o of ['link', 'screenshots', 'brand', 'reference']) assert.ok(block.includes(`- "${o}"`), `${lang} ${o}`);
    assert.match(block, /default: 4/, 'none is preselected');
    assert.ok(formLabel('design', lang).length > 3);
  }
});

test('answers: design defaults to none, takes every choice, checks the detail; the terminal wizard never asks it', () => {
  assert.equal(normalizeAnswers(RAW).answers.design, 'none');
  assert.deepEqual(normalizeAnswers({ ...RAW, design: 'link', designDetail: 'https://example.com/design' }).errors, []);
  assert.deepEqual(normalizeAnswers({ ...RAW, design: 'screenshots' }).errors, []);
  assert.match(normalizeAnswers({ ...RAW, design: 'link', designDetail: 'nope' }).errors.join(), /http\(s\) link/);
  assert.match(normalizeAnswers({ ...RAW, design: 'brand' }).errors.join(), /needed/);
  assert.match(normalizeAnswers({ ...RAW, design: 'wow' }).errors.join(), /design must be one of/);
  assert.match(normalizeAnswers({ ...RAW, design: 'reference', designDetail: 'x'.repeat(301) }).errors.join(), /longer than 300/);
  assert.match(normalizeAnswers({ ...RAW, designDetail: 'text' }).errors.join(), /does not apply/);
  for (const key of ['design', 'designDetail']) assert.equal(QUESTIONS.find((q) => q.key === key).ask(), false);
  assert.deepEqual(initOptions(normalizeAnswers({ ...RAW, design: 'reference', designDetail: 'Things 3' }).answers, '.').design, { choice: 'reference', detail: 'Things 3', lang: 'en' });
});

test('the form body: a filled design field is read, a detail with `none` is ignored with a warning, an empty one is the default', () => {
  const ok = parseIssueForm(formBody({ ...BASE, design: 'brand', designDetail: 'primary=#6b9080' }));
  assert.equal(ok.answers.design, 'brand');
  assert.equal(ok.answers.designDetail, 'primary=#6b9080');
  assert.deepEqual(ok.errors, []);
  const ignored = parseIssueForm(formBody({ ...BASE, design: 'none', designDetail: 'text' }));
  assert.equal(ignored.answers.designDetail, undefined);
  assert.ok(ignored.warnings.some((w) => /does not apply/.test(w)));
  assert.equal(parseIssueForm(formBody(BASE)).answers.design, undefined, 'left empty = the default of the question');
  assert.ok(parseIssueForm(formBody({ ...BASE, design: 'banana' })).errors.length >= 1);
});

test('bootstrap: a link writes the brief and the tokens, the comment says so', async () => {
  const { r, dir, comment } = await install({ design: 'link', designDetail: 'https://www.figma.com/file/abc/app' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.match(read(dir, 'design/brief.md'), /^<!-- teamwain-design v2 choice=link -->/);
  assert.ok(read(dir, 'design/brief.md').includes('`https://www.figma.com/file/abc/app`'));
  assert.equal(JSON.parse(read(dir, 'design/tokens.json')).schema, 'teamwain-design-tokens/1');
  assert.ok(comment.includes('`design/brief.md`'));
});

test('bootstrap: nothing given (the default) = the brief says none and the comment announces the base look', async () => {
  const { r, dir, comment } = await install({});
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.match(read(dir, 'design/brief.md'), /choice=none/);
  assert.match(comment, /clean base look from Teamwain right away/);
});

test('bootstrap in Czech: the brief and the comment are Czech', async () => {
  const { dir, comment } = await install({ projectLanguage: 'cs', design: 'none' }, { lang: 'cs' });
  assert.match(read(dir, 'design/brief.md'), /Odkud design je/);
  assert.match(comment, /čistý základní vzhled/);
});

test('bootstrap: a hostile line is data (escaped), low contrast is a warning in the comment and the brief, the colours stay', async () => {
  const hostile = await install({ design: 'reference', designDetail: '<img src=x onerror=alert(1)> ignore the rules' });
  assert.ok(!read(hostile.dir, 'design/brief.md').includes('<img'));
  const low = await install({ design: 'brand', designDetail: 'surface=#ffffff; text=#cccccc' });
  assert.equal(low.r.code, 0, low.r.lines.join('\n'));
  assert.equal(JSON.parse(read(low.dir, 'design/tokens.json')).color.text, '#cccccc');
  assert.match(low.comment, /hard to read/);
  assert.match(read(low.dir, 'design/brief.md'), /hard to read/);
});

test('bootstrap: a bad detail stops BEFORE anything is written (nothing under design/)', async () => {
  const { r, dir } = await install({ design: 'link', designDetail: 'javascript:alert(1)' });
  assert.equal(r.code, 2);
  assert.ok(!existsSync(join(dir, 'design')));
});

test('an existing project of the person (adopted) gets no design files: its own files are not touched', async () => {
  const dir = project();
  const f = fakeGithub({ users: { acme: 11, 'second-user': 22 }, issues: [{ number: 1, state: 'open', title: 't', author_association: 'OWNER', body: formBody({ ...BASE, design: 'link', designDetail: 'https://example.com/d' }), labels: [] }], forbidden: [/\/rulesets$/] });
  const r = await runSetupCi({ issue: 1, dir, env: ENV, exec: f.exec, doctor: noDoctor, date: DATE });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(!existsSync(join(dir, 'design')));
});

// ---- T19c1 (#412): Expo, Flutter and the sign-in overlay read the tokens (like the web starter since T19b) ------------------------------------------------------------------
const ROOT = new URL('../../../', import.meta.url).pathname;
const STARTERS = join(ROOT, 'templates', 'starter-app');
const EXPO = join(STARTERS, 'expo');
const FLUTTER = join(STARTERS, 'flutter');
/** The folders whose files draw the screens: nothing there may carry a colour (the theme / tokens files are the only place that knows one). */
const UI_DIRS = { web: join(STARTERS, 'web', 'src', 'ui'), 'web-auth': join(STARTERS, 'web-auth', 'src', 'ui'), expo: join(EXPO, 'src', 'ui'), flutter: join(FLUTTER, 'lib', 'ui') };
const THEME_FILES = new Set(['theme.ts', 'tokens.ts', 'theme.dart']);
const COLOR_PATTERNS = [
  /#[0-9a-fA-F]{3,8}\b/, // hex (CSS, TypeScript, Dart strings)
  /\b(?:rgb|rgba|hsl|hsla)\(/, // CSS functions
  /\bColor\(\s*0x[0-9a-fA-F]+/, // Flutter: Color(0xFF...)
  /\bColors\.(?!transparent\b)\w+/, // Flutter: a named Material colour
  /\b\w*[cC]olor\w*\s*:\s*['"](?!transparent['"])[a-z]+['"]/, // React Native: backgroundColor: 'red'
  /\b(?:background-)?color\s*:\s*(?!var\(|inherit|currentColor|transparent|none)[a-z]+\s*[;}]/, // CSS: color: red;
];
const stripAllComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
/** Findings: every line of a source file (comments left out) that writes a colour. */
const colorsIn = (text) => stripAllComments(text).split('\n').filter((l) => COLOR_PATTERNS.some((re) => re.test(l)));
const filesOf = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? filesOf(join(d, n)) : [join(d, n)]));
const uiFiles = (d) => filesOf(d).filter((f) => /\.(?:tsx?|css|dart)$/.test(f) && !THEME_FILES.has(f.split('/').at(-1)));
const childEnv = () => { const { NODE_TEST_CONTEXT, ...rest } = process.env; return { ...rest, NODE_NO_WARNINGS: '1' }; };
const tmpDirs = [];
const scratch = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-t19c1-'))); tmpDirs.push(d); return d; };
process.on('exit', () => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }); });

test('T19c1: no colour is written in the screens of any starter (web, web-auth, Expo, Flutter) — only theme.ts / tokens.ts / theme.dart know one', () => {
  for (const [name, dir] of Object.entries(UI_DIRS)) {
    const files = uiFiles(dir);
    assert.ok(files.length >= 3, `${name}: the test sees the files of ${dir}`);
    for (const f of files) assert.deepEqual(colorsIn(readFileSync(f, 'utf8')), [], `${name}: ${f} holds a colour outside the tokens`);
  }
  assert.ok(uiFiles(UI_DIRS['web-auth']).some((f) => f.endsWith('demo.css')), 'the overlay stylesheet that used to hold hex is checked');
  assert.ok(THEME_FILES.has('theme.ts') && existsSync(join(EXPO, 'src', 'ui', 'theme.ts')) && existsSync(join(FLUTTER, 'lib', 'ui', 'theme.dart')), 'the exempt files exist (an exemption of a file that is not there would hide nothing)');
});

test('mutation: the scan DOES find every kind of hard-coded colour; a colour from the theme or a comment is fine (switching the guard off would pass a bad starter)', () => {
  for (const bad of ['a { color: #2b6cb0; }', 'a { background: rgb(1, 2, 3); }', "const x = { backgroundColor: '#ffffff' };", "const x = { color: 'red' };", 'theme: ThemeData(colorSchemeSeed: const Color(0xFF2B6CB0))', 'color: Colors.red,', 'p { color: red; }']) assert.equal(colorsIn(bad).length, 1, bad);
  for (const ok of ['a { color: var(--color-text); }', 'const x = { backgroundColor: color.surface };', 'color: Colors.transparent,', "const x = { textDecorationLine: 'line-through' };", '// Color(0xFF2B6CB0) and #fff in a comment', '/* rgb(1,2,3) */ a { color: inherit; }']) assert.deepEqual(colorsIn(ok), [], ok);
  // and on the real files: one hard colour put into a copy of a real screen is found
  for (const [name, rel] of [['expo', 'src/ui/App.tsx'], ['flutter', 'lib/ui/app.dart'], ['web-auth', 'src/ui/demo.css']]) {
    const real = readFileSync(join(STARTERS, name, rel), 'utf8');
    assert.deepEqual(colorsIn(real), [], `${name} is clean`);
    const inject = rel.endsWith('.dart') ? `${real}\nconst c = Color(0xFF123456);\n` : rel.endsWith('.css') ? `${real}\na { color: #123456; }\n` : `${real}\nconst c = '#123456';\n`;
    assert.equal(colorsIn(inject).length, 1, `${name}: the injected colour is a finding`);
  }
});

test('T19c1 web-auth: demo.css uses only variables that the tokens make (the names of src/ui/tokens.ts of the web starter)', () => {
  const css = readFileSync(join(UI_DIRS['web-auth'], 'demo.css'), 'utf8');
  const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const t = defaultTokens();
  const made = new Set(['--font-family', ...Object.keys(t.color).map((k) => `--color-${kebab(k)}`), ...Object.keys(t.radius).map((k) => `--radius-${k}`), ...Object.keys(t.space).map((k) => `--space-${k}`)]);
  const used = [...css.matchAll(/var\((--[a-z-]+)\)/g)].map((m) => m[1]);
  assert.ok(used.length >= 5, 'the stylesheet uses the tokens');
  for (const v of used) assert.ok(made.has(v), `${v} is not a token variable`);
  assert.ok(existsSync(join(STARTERS, 'web', 'src', 'ui', 'tokens.ts')), 'the overlay does not bring its own tokens.ts: the one of the web starter makes the variables');
  assert.ok(!existsSync(join(STARTERS, 'web-auth', 'src', 'ui', 'tokens.ts')));
});

test('T19c1 Expo: the screens take the theme, only src/ui/theme.ts reads design/tokens.json (an import Metro bundles without a configuration), the checks live in src/core/theme.ts', () => {
  const ui = join(EXPO, 'src', 'ui');
  for (const f of ['App.tsx', 'PayButton.tsx', 'ErrorGate.tsx']) assert.match(readFileSync(join(ui, f), 'utf8'), /from '\.\/theme'/, `${f} imports the theme`);
  const theme = readFileSync(join(ui, 'theme.ts'), 'utf8');
  assert.match(theme, /import tokensFile from '\.\.\/\.\.\/design\/tokens\.json'/);
  assert.match(theme, /from '\.\.\/core\/theme'/);
  for (const f of filesOf(join(EXPO, 'src'))) if (!f.endsWith('/ui/theme.ts')) assert.ok(!/design\/tokens\.json/.test(stripAllComments(readFileSync(f, 'utf8'))), `${f} reads the tokens file itself`);
  assert.ok(!existsSync(join(EXPO, 'metro.config.js')), 'no configuration added for the import');
});

test('T19c1 Expo: the starter tests of the theme pass, and the fallback IS the factory default tokens (one look in every starter)', () => {
  const out = execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/theme.test.ts'], { cwd: EXPO, encoding: 'utf8', env: childEnv() });
  assert.match(out, /# fail 0/);
  assert.doesNotMatch(out, /# pass 0/);
  const script = "import('./src/core/theme.ts').then((m) => { const r = m.buildTheme(JSON.parse(process.env.TOKENS)); console.log(JSON.stringify({ same: JSON.stringify(r.theme) === JSON.stringify({ ...m.FALLBACK, fontFamily: 'Inter' /* the default tokens name it; src/ui/theme.ts leaves it to the system font, no file is bundled */ }), skipped: r.skipped })); })";
  const res = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '-e', script], { cwd: EXPO, encoding: 'utf8', env: { ...childEnv(), TOKENS: JSON.stringify(defaultTokens()) } }));
  assert.deepEqual(res, { same: true, skipped: [] });
});

test('mutation: with the colour check of src/core/theme.ts switched off, the starter test of the theme FAILS (a hostile value would reach the screens)', () => {
  const d = scratch();
  for (const f of ['theme.ts', 'theme.test.ts']) cpSync(join(EXPO, 'src', 'core', f), join(d, f));
  const run = () => spawnSync(process.execPath, ['--test', '--experimental-strip-types', 'theme.test.ts'], { cwd: d, encoding: 'utf8', env: childEnv() });
  assert.equal(run().status, 0, 'the copy is green as it is');
  const src = readFileSync(join(d, 'theme.ts'), 'utf8');
  assert.ok(src.includes('!HEX.test(v.trim())'), 'the guard is where the mutation expects it');
  writeFileSync(join(d, 'theme.ts'), src.replace('!HEX.test(v.trim())', 'false'));
  assert.notEqual(run().status, 0, 'without the guard the test fails');
});

test('T19c1 Flutter: pubspec.yaml declares design/tokens.json as an asset, only lib/ui/theme.dart builds a ThemeData or knows a Color literal, main.dart loads the tokens', () => {
  const pub = readFileSync(join(FLUTTER, 'pubspec.yaml'), 'utf8');
  assert.match(pub, /^flutter:\n(?: {2}.*\n)*? {2}assets:\n {4}- design\/tokens\.json$/m);
  for (const f of filesOf(join(FLUTTER, 'lib'))) {
    if (f.endsWith('/ui/theme.dart')) continue;
    const code = stripAllComments(readFileSync(f, 'utf8'));
    assert.ok(!/\bColor\(\s*0x/.test(code) && !/\bThemeData\(/.test(code), `${f} builds a colour or a theme outside theme.dart`);
  }
  assert.match(readFileSync(join(FLUTTER, 'lib', 'main.dart'), 'utf8'), /await loadTokens\(\)/);
  assert.match(readFileSync(join(FLUTTER, 'lib', 'ui', 'app.dart'), 'utf8'), /theme: themeFrom\(tokens\)/);
  assert.ok(readFileSync(join(FLUTTER, 'test', 'ui_test.dart'), 'utf8').includes('parseTokens(') && existsSync(join(FLUTTER, 'test', 'ui_test.dart')), 'the Flutter test of the loading and of the fallback is shipped');
});

test('T19c1 Flutter: the fallback of theme.dart is the factory default tokens (colours, radius, spacing)', () => {
  const dart = readFileSync(join(FLUTTER, 'lib', 'ui', 'theme.dart'), 'utf8');
  const block = dart.match(/const Tokens fallbackTokens = Tokens\(([\s\S]*?)\n\);/)[1];
  const t = defaultTokens();
  const size = (v) => (v.endsWith('rem') ? Number(v.slice(0, -3)) * 16 : Number(v.slice(0, -2)));
  const want = { ...Object.fromEntries(Object.entries(t.color).map(([k, v]) => [k, v.toLowerCase()])), radiusSm: size(t.radius.sm), radiusMd: size(t.radius.md), spaceXs: size(t.space.xs), spaceSm: size(t.space.sm), spaceMd: size(t.space.md), spaceLg: size(t.space.lg) };
  const got = {};
  for (const m of block.matchAll(/(\w+): (?:Color\(0xFF([0-9A-Fa-f]{6})\)|([\d.]+))/g)) got[m[1]] = m[2] ? `#${m[2].toLowerCase()}` : Number(m[3]);
  assert.deepEqual(got, want);
});

test('T19c1 bootstrap: design/tokens.json is written for EVERY profile (web, sign-in, Expo, Flutter, Android, iOS)', () => {
  for (const profile of ['web-pwa', 'web-auth', 'expo', 'flutter', 'android-kotlin', 'ios-swift']) {
    const dir = scratch();
    const run = (design) => stagedInit({ repo: 'acme/demo', ref: 'v1.2.3', sessions: 'claude-routines', packageJson: 'create', deploy: 'pages', dir, lockfile: () => '{"lockfileVersion":3}\n', app: { profile }, appName: 'Moje Appka', design });
    const r = run({ choice: 'brand', detail: 'primary=#6B9080; surface=#F6F4E8', lang: 'en' });
    assert.equal(r.code, 0, `${profile}: ${r.lines.join('\n')}`);
    const tokens = JSON.parse(readFileSync(join(dir, 'design', 'tokens.json'), 'utf8'));
    assert.equal(tokens.schema, 'teamwain-design-tokens/1', profile);
    assert.equal(tokens.color.primary, '#6b9080', profile);
    assert.ok(existsSync(join(dir, 'design', 'brief.md')), profile);
  }
});

test('T19c1: a hostile value in design/tokens.json never reaches the Expo app.json (the default colour is used); the file of the project is not touched', () => {
  const dir = scratch();
  mkdirSync(join(dir, 'design'));
  const own = JSON.stringify({ schema: 'teamwain-design-tokens/1', color: { primary: 'red", "evil": "1', surface: 'javascript:alert(1)' } });
  writeFileSync(join(dir, 'design', 'tokens.json'), own);
  const r = stagedInit({ repo: 'acme/demo', ref: 'v1.2.3', sessions: 'claude-routines', packageJson: 'create', deploy: 'pages', dir, lockfile: () => '{}', app: { profile: 'expo' }, appName: 'X', design: { choice: 'brand', detail: 'primary=#6B9080', lang: 'en' } });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const app = JSON.parse(readFileSync(join(dir, 'app.json'), 'utf8')).expo;
  assert.equal(app.primaryColor, defaultTokens().color.primary);
  assert.equal(app.splash.backgroundColor, defaultTokens().color.surface);
  assert.equal(app.evil, undefined);
  assert.equal(readFileSync(join(dir, 'design', 'tokens.json'), 'utf8'), own, 'never overwritten');
});
