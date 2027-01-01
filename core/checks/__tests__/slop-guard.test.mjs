// T21a (#409): slop guard - forbidden paths, doc : code ratio, `slop-ok:`, ratchet, config; with mutations (switching a protection off must fail a test). No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SLOP_DEFAULTS, countDocLines, countOutsideGenerated, docMatcher, evaluate, expiryProblems, matcher, measure, newDocFiles, parseDiff, slopOkReason, withDefaults } from '../slop-guard.mjs';
import { parseSlopConfig } from '#core/config/slop.mjs';
import { loadSchema } from '#core/config/index.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { copyProject } from '#core/fixtures/project.mjs';

const CLI = join(import.meta.dirname, '..', '..', 'gate', 'bin', 'slop-guard.mjs');
const lines = (n, p = 'line') => Array.from({ length: n }, (_, i) => `${p} ${i + 1}`);
const diffOf = (files) => files.map(([f, add, rem = []]) => [`diff --git a/${f} b/${f}`, `--- a/${f}`, `+++ b/${f}`, '@@ -1 +1 @@', ...rem.map((l) => `-${l}`), ...add.map((l) => `+${l}`)].join('\n')).join('\n');
const run = (files, o = {}) => evaluate({ config: o.config ?? {}, newFiles: o.newFiles ?? [], perFile: parseDiff(diffOf(files)), docLines: o.docLines ?? null, okTexts: o.okTexts ?? [] });
const codes = (r) => r.problems.map((p) => p.code);

test('defaults: SLOP_DEFAULTS and the schema defaults of teamwain.config.json agree', () => {
  const slop = loadSchema().properties.slop.properties;
  for (const k of Object.keys(SLOP_DEFAULTS)) {
    if (k === 'readerKinds') for (const [kind, spec] of Object.entries(SLOP_DEFAULTS.readerKinds)) assert.deepEqual(slop.readerKinds.properties[kind].default, spec, `readerKinds.${kind}`);
    else assert.deepEqual(slop[k].default, SLOP_DEFAULTS[k], k);
  }
  assert.deepEqual(Object.keys(slop.readerKinds.properties), Object.keys(SLOP_DEFAULTS.readerKinds));
  assert.deepEqual(parseSlopConfig({}), JSON.parse(JSON.stringify(SLOP_DEFAULTS)));
});

test('forbidden path: a new document under it fails, a normal one passes; slop-ok does not allow it', () => {
  for (const f of ['docs/_runlog/a.md', 'docs/audit-2026/a.md', 'docs/auditx/b/c.md', 'x/y-report.md', 'notes/zapisnik-1.md']) {
    assert.deepEqual(codes(run([], { newFiles: [f] })), ['forbiddenPath'], f);
    assert.deepEqual(codes(run([], { newFiles: [f], okTexts: ['slop-ok: a long enough reason'] })), ['forbiddenPath'], `${f} + slop-ok`);
  }
  assert.deepEqual(codes(run([], { newFiles: ['docs/guide.md', 'README.md'] })), []);
});

test('forbidden path: only documentation files count (docGlobs)', () => {
  assert.deepEqual(newDocFiles('A\tdocs/_runlog/a.md\nA\tdocs/_runlog/data.json\nM\tdocs/_runlog/old.md\nR095\told.md\tdocs/audit/new.md', matcher(['**/*.md'])), ['docs/_runlog/a.md', 'docs/audit/new.md']);
});

test('ratio: documentation only above the minimum fails, below it passes, with code it passes', () => {
  assert.deepEqual(codes(run([['docs/a.md', lines(150)]])), ['ratio']);
  assert.deepEqual(codes(run([['docs/a.md', lines(149)]])), []);
  assert.deepEqual(codes(run([['docs/a.md', lines(150)], ['src/a.mjs', lines(150, 'x();')]])), []);
  assert.deepEqual(codes(run([['docs/a.md', lines(151)], ['src/a.mjs', lines(150, 'x();')]])), ['ratio']);
});

test('ratio: comments in code count as documentation, removed code counts as code, lock files and unknown extensions do not count', () => {
  assert.equal(measure(parseDiff(diffOf([['b.mjs', ['// a', '/* c', ' * d', 'x();']]])), { isDoc: matcher(['**/*.md']) }).doc, 3);
  assert.deepEqual(measure(parseDiff(diffOf([['b.mjs', ['x();'], ['y();', 'z();']]])), { isDoc: matcher(['**/*.md']) }), { doc: 0, code: 3 });
  assert.deepEqual(measure(parseDiff(diffOf([['package-lock.json', ['a', 'b']], ['data.bin', ['c']]])), { isDoc: matcher(['**/*.md']) }), { doc: 0, code: 0 });
});

test('slop-ok: a reason of 5+ characters allows the ratio only', () => {
  const big = [['docs/a.md', lines(200)]];
  assert.deepEqual(codes(run(big, { okTexts: ['Body\nslop-ok: a new runbook for the owner'] })), []);
  assert.deepEqual(codes(run(big, { okTexts: ['slop-ok: ok'] })), ['ratio']);
  assert.deepEqual(codes(run(big, { okTexts: ['we say slop-ok: inline text is not a line'] })), ['ratio']);
  assert.equal(slopOkReason(['x', '> slop-ok: quoted reason here']), 'quoted reason here');
  assert.equal(slopOkReason([undefined, null]), null);
  assert.deepEqual(codes(run(big, { okTexts: ['slop-ok: a new runbook for the owner'], newFiles: ['docs/audit/x.md'], docLines: 11, config: { budgets: { docLinesTotal: { max: 10 } } } })).sort(), ['forbiddenPath', 'ratchet']);
});

test('ratchet: above the ceiling fails (also with slop-ok), at the ceiling passes, without a ceiling it is off', () => {
  const config = { budgets: { docLinesTotal: { max: 10 } } };
  assert.deepEqual(codes(run([], { config, docLines: 11, okTexts: ['slop-ok: a long enough reason'] })), ['ratchet']);
  assert.deepEqual(codes(run([], { config, docLines: 10 })), []);
  assert.deepEqual(codes(run([], { docLines: 999999 })), []);
  assert.deepEqual(run([], { config, docLines: 11 }).problems[0].vars, { lines: 11, max: 10, archive: 'docs/archiv' });
});

test('ratchet: counts docGlobs files of the tree minus exclude, and not the generated blocks', () => {
  const files = { 'docs/a.md': 'a\nb\nc\n', 'docs/data/f.md': 'x\ny\n', 'src/a.mjs': '1\n2\n', 'docs/g.md': 'p\n<!-- GENERATED:x START -->\n1\n2\n3\n<!-- GENERATED:x END -->\nq\n' };
  const read = (f) => files[f] ?? (() => { throw new Error('missing'); })();
  const isDoc = matcher(['**/*.md']);
  assert.equal(countDocLines(Object.keys(files), read, { isDoc }), 3 + 2 + 2);
  assert.equal(countDocLines(Object.keys(files), read, { isDoc, exclude: ['docs/data/**'] }), 3 + 2);
  assert.equal(countDocLines([...Object.keys(files), 'docs/gone.md'], read, { isDoc }), 7);
  assert.equal(countOutsideGenerated('a\nb\n'), 2);
});

test('data files named in budgets.docLinesTotal.exclude do not count in the ratio either', () => {
  const config = { budgets: { docLinesTotal: { max: 999, exclude: ['docs/findings/**'] } } };
  assert.deepEqual(codes(run([['docs/findings/F1.md', lines(300)]], { config })), []);
  assert.deepEqual(codes(run([['docs/other/F1.md', lines(300)]], { config })), ['ratio']);
});

test('#454: the generated repo map .teamwain/** is not documentation by default: no ratio, no ratchet line, no new document', () => {
  const isDoc = docMatcher(withDefaults({}));
  assert.deepEqual(withDefaults({}).docExclude, ['.teamwain/**']);
  // ratio: 300 lines of the map do not trip it; the same lines elsewhere do
  assert.deepEqual(codes(run([['.teamwain/map.md', lines(300)]])), []);
  assert.deepEqual(codes(run([['docs/map.md', lines(300)]])), ['ratio']);
  // new document: the map is not one, so it never reaches the reader check; a doc elsewhere still does
  assert.deepEqual(newDocFiles('A\t.teamwain/map.md\nA\tdocs/a.md\nA\tteamwain/map.md', isDoc), ['docs/a.md', 'teamwain/map.md']);
  // ratchet: the lines of the map are not in the total, the other documents are
  const files = { '.teamwain/map.md': 'a\nb\nc\nd\n', 'docs/a.md': 'x\ny\n' };
  const read = (f) => files[f] ?? (() => { throw new Error('missing'); })();
  assert.equal(countDocLines(Object.keys(files), read, { isDoc }), 2);
  // mutation: an empty docExclude (a project that names none) brings the map back into all three
  const off = docMatcher(withDefaults({ docExclude: [] }));
  assert.deepEqual(codes(run([['.teamwain/map.md', lines(300)]], { config: { docExclude: [] } })), ['ratio']);
  assert.deepEqual(newDocFiles('A\t.teamwain/map.md', off), ['.teamwain/map.md']);
  assert.equal(countDocLines(Object.keys(files), read, { isDoc: off }), 6);
});

test('mutation: switching a protection off in the config removes exactly that problem', () => {
  const big = [['docs/a.md', lines(200)]];
  const budget = { budgets: { docLinesTotal: { max: 10 } } };
  assert.deepEqual(codes(run([], { newFiles: ['docs/audit/a.md'], config: { forbiddenPaths: [] } })), []);
  const withCode = [...big, ['src/a.mjs', lines(120, 'x();')]];
  assert.deepEqual(codes(run(withCode)), ['ratio']);
  assert.deepEqual(codes(run(withCode, { config: { maxDocRatio: 2 } })), []);
  assert.deepEqual(codes(run(big, { config: { minDocLines: 500 } })), []);
  assert.deepEqual(codes(run([], { docLines: 50, config: budget })), ['ratchet']);
  assert.deepEqual(codes(run([], { docLines: 50, config: { budgets: {} } })), []);
  assert.deepEqual(withDefaults({ forbiddenPaths: undefined }).forbiddenPaths, SLOP_DEFAULTS.forbiddenPaths);
});

test('config schema: unknown fields, bad globs and bad numbers are refused', () => {
  assert.throws(() => parseSlopConfig({ nope: 1 }), /nope: unknown field/);
  assert.throws(() => parseSlopConfig({ forbiddenPaths: ['../x'] }), /does not match/);
  assert.throws(() => parseSlopConfig({ forbiddenPaths: ['/abs/**'] }), /does not match/);
  assert.throws(() => parseSlopConfig({ maxDocRatio: -1 }), /at least 0/);
  assert.throws(() => parseSlopConfig({ minDocLines: 1.5 }), /expected integer/);
  assert.throws(() => parseSlopConfig({ budgets: { docLinesTotal: {} } }), /max: required/);
  assert.throws(() => parseSlopConfig([]), /JSON object/);
  // POUCENI(#409): no `default` inside budgets.docLinesTotal - a defaulted child would create the object without its required `max` and every plain config would fail.
  assert.equal(parseSlopConfig({}).budgets, undefined);
  assert.equal(parseSlopConfig({ budgets: { docLinesTotal: { max: 5 } } }).budgets.docLinesTotal.max, 5);
});

test('every problem code has a message in every language', () => {
  for (const l of LANGUAGES) for (const c of ['forbiddenPath', 'ratchet', 'ratio', 'hint', 'noReader', 'expiryMissing', 'expiryPast', 'expiryFar', 'allowMax', 'dangling', 'archiveNote', 'archiveSentence']) assert.ok(!t(`gate.slop.${c}`, {}, l).startsWith('gate.'), `${c} in ${l}`);
});

// --- the CLI over a real git repository (temp dir, no network) ---
const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r.stdout; };
function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'slop-repo-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.invalid');
  git(dir, 'config', 'user.name', 'T');
  put(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'pr');
  return dir;
}
function put(dir, files) { for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); } }
function commit(dir, files, msg = 'change') { put(dir, files); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', msg); }
function cli(dir, args = [], env = {}) {
  const clean = { ...process.env }; for (const k of ['SLOP_PR_BODY', 'TEAMWAIN_TRUSTED_ROOT', 'TEAMWAIN_PROJECT_ROOT', 'GITHUB_WORKSPACE']) delete clean[k];
  return spawnSync('node', [CLI, '--root', dir, '--base', 'main', ...args], { cwd: dir, encoding: 'utf8', env: { ...clean, ...env } });
}
const CONF = JSON.stringify({ budgets: { docLinesTotal: { max: 400 } } });
const text = (n) => `${lines(n).join('\n')}\n`;
// A reader root (a json file read as code) that names the documents the tests below add, so the reader-graph rule (T21a2) does not fire in them.
const READER = JSON.stringify({ docs: ['docs/a.md', 'docs/b.md', 'docs/big.md', 'docs/more.md', 'docs/audit-q4/x.md', 'notes/zapisnik-2.md'] });

test('CLI: a clean change passes; a new file in a forbidden path fails with a readable message (en and cs)', () => {
  const dir = repo({ 'teamwain.slop.json': CONF, 'src/reader.json': READER, 'docs/a.md': text(5), 'src/a.mjs': 'export const a = 1;\n' });
  commit(dir, { 'docs/b.md': text(5) });
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 0);
  commit(dir, { 'docs/audit-q4/x.md': text(3) });
  const en = cli(dir, ['--config', 'teamwain.slop.json']);
  assert.equal(en.status, 1);
  assert.match(en.stderr, /docs\/audit-q4\/x\.md lies under a forbidden path/);
  const cs = cli(dir, ['--config', 'teamwain.slop.json', '--language', 'cs']);
  assert.match(cs.stderr, /leží pod zakázanou cestou/);
});

test('CLI: documentation over the ratio fails; slop-ok in the PR body or in a commit message allows it; a forbidden path stays forbidden', () => {
  const dir = repo({ 'teamwain.slop.json': CONF, 'src/reader.json': READER, 'src/a.mjs': 'export const a = 1;\n' });
  commit(dir, { 'docs/big.md': text(200) });
  const bad = cli(dir, ['--config', 'teamwain.slop.json']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Budget: 200 added/);
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json'], { SLOP_PR_BODY: 'text\nslop-ok: runbook that the owner reads weekly' }).status, 0);
  commit(dir, { 'docs/more.md': text(1) }, 'more\n\nslop-ok: runbook that the owner reads weekly');
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 0);
  commit(dir, { 'notes/zapisnik-2.md': text(1) });
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json'], { SLOP_PR_BODY: 'slop-ok: runbook that the owner reads weekly' }).status, 1);
});

test('CLI: the ratchet fails above the ceiling even with slop-ok, and passes after the documentation shrinks', () => {
  const dir = repo({ 'teamwain.slop.json': JSON.stringify({ budgets: { docLinesTotal: { max: 20 } } }), 'src/reader.json': READER, 'docs/a.md': text(18), 'src/a.mjs': 'export const a = 1;\n' });
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 0);
  commit(dir, { 'docs/b.md': text(5) });
  const r = cli(dir, ['--config', 'teamwain.slop.json'], { SLOP_PR_BODY: 'slop-ok: a long enough reason' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Documentation has 23 lines, the ceiling is 20/);
  commit(dir, { 'docs/a.md': text(10) });
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 0);
});

test('CLI: a broken or missing config is a tool error (exit 2), never a pass', () => {
  const dir = repo({ 'teamwain.slop.json': '{ nope', 'docs/a.md': text(1) });
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 2);
  assert.equal(cli(dir, ['--config', 'missing.json']).status, 2);
  assert.equal(cli(dir, ['--config', '../x.json']).status, 2);
  put(dir, { 'teamwain.slop.json': '{ "maxDocRatio": "x" }' });
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 2);
});

test('CLI in the gate: the config comes from the trusted copy, the PR tree cannot raise its own ceiling', () => {
  const trusted = copyProject();
  const cfgFile = join(trusted, 'teamwain.config.json');
  const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
  cfg.slop = { budgets: { docLinesTotal: { max: 10 } } };
  writeFileSync(cfgFile, JSON.stringify(cfg));
  const dir = repo({ 'teamwain.slop.json': JSON.stringify({ budgets: { docLinesTotal: { max: 999999 } } }), 'docs/a.md': text(30), 'src/a.mjs': 'export const a = 1;\n' });
  const gate = cli(dir, ['--language', 'en'], { TEAMWAIN_TRUSTED_ROOT: trusted, TEAMWAIN_PROJECT_ROOT: dir });
  assert.equal(gate.status, 1, gate.stderr);
  assert.match(gate.stderr, /ceiling is 10/);
  const own = cli(dir, ['--config', 'teamwain.slop.json']);
  assert.equal(own.status, 0, 'mutation: the standalone file of the same tree would have passed');
});

// --- T21a2 (#421): the reader graph and the expiry of the exceptions ---
const NOW = new Date('2026-12-15T10:00:00Z');
const noReader = (files, o = {}) => run([], { newFiles: files, ...o, noReader: new Set(files) });

test('reader: a new document without a reader fails, with a reader it passes; slop-ok does not allow it', () => {
  assert.deepEqual(codes(evaluate({ config: {}, newFiles: ['docs/a.md'], perFile: new Map(), noReader: new Set(['docs/a.md']) })), ['noReader']);
  assert.deepEqual(codes(evaluate({ config: {}, newFiles: ['docs/a.md'], perFile: new Map(), noReader: new Set() })), []);
  assert.deepEqual(codes(evaluate({ config: {}, newFiles: ['docs/a.md'], perFile: new Map(), noReader: new Set(['docs/a.md']), okTexts: ['slop-ok: a long enough reason'] })), ['noReader']);
  assert.deepEqual(noReaderVars(), { file: 'docs/a.md' });
});
function noReaderVars() { return evaluate({ config: {}, newFiles: ['docs/a.md'], perFile: new Map(), noReader: new Set(['docs/a.md']) }).problems[0].vars; }

test('reader: allowNoReader lets a document without a reader pass (mutation: without the entry it fails)', () => {
  const config = { allowNoReader: ['docs/keep/**'], allowNoReaderExpiry: { 'docs/keep/**': '2027-01-10' } };
  const ev = (cfg) => codes(evaluate({ config: cfg, newFiles: ['docs/keep/a.md'], perFile: new Map(), noReader: new Set(['docs/keep/a.md']), now: NOW }));
  assert.deepEqual(ev(config), []);
  assert.deepEqual(ev({}), ['noReader']);
});

test('expiry: missing, bad format, past, more than 90 days ahead, today and day 90 are judged as upstream does', () => {
  const at = (date) => codes({ problems: expiryProblems({ allowNoReader: ['a/**'], allowNoReaderExpiry: date === undefined ? {} : { 'a/**': date } }, NOW) });
  assert.deepEqual(at(undefined), ['expiryMissing']);
  assert.deepEqual(at('15.12.2026'), ['expiryMissing']);
  assert.deepEqual(at('2026-02-30'), ['expiryMissing']);
  assert.deepEqual(at(20261231), ['expiryMissing']);
  assert.deepEqual(at('2026-12-14'), ['expiryPast']);
  assert.deepEqual(at('2026-12-15'), []);
  assert.deepEqual(at('2027-03-15'), []);
  assert.deepEqual(at('2027-03-16'), ['expiryFar']);
});

test('expiry: the maximum of exceptions; no maximum = no limit', () => {
  const config = { allowNoReader: ['a/**', 'b/**'], allowNoReaderExpiry: { 'a/**': '2027-01-01', 'b/**': '2027-01-01' } };
  assert.deepEqual(expiryProblems({ ...config, allowNoReaderMax: 1 }, NOW), [{ code: 'allowMax', vars: { count: 2, max: 1 } }]);
  assert.deepEqual(expiryProblems({ ...config, allowNoReaderMax: 2 }, NOW), []);
  assert.deepEqual(expiryProblems(config, NOW), []);
  assert.deepEqual(expiryProblems({}, NOW), []);
});

test('expiry: an expired exception fails evaluate even with no new document (the exception cannot be left to rot)', () => {
  const config = { allowNoReader: ['a/**'], allowNoReaderExpiry: { 'a/**': '2026-01-01' } };
  assert.deepEqual(codes(evaluate({ config, newFiles: [], perFile: new Map(), now: NOW })), ['expiryPast']);
});

test('config schema: readerKinds and the exceptions are validated, a kind that is not named keeps its default', () => {
  assert.throws(() => parseSlopConfig({ readerKinds: { nope: { globs: ['a'] } } }), /nope: unknown field/);
  assert.throws(() => parseSlopConfig({ readerKinds: { code: {} } }), /globs: required/);
  assert.throws(() => parseSlopConfig({ readerKinds: { code: { globs: ['../x'] } } }), /does not match/);
  assert.throws(() => parseSlopConfig({ readerKinds: { code: { globs: ['a'], ext: ['js'] } } }), /does not match/);
  assert.throws(() => parseSlopConfig({ allowNoReader: ['/abs'] }), /does not match/);
  assert.throws(() => parseSlopConfig({ allowNoReaderMax: -1 }), /at least 0/);
  const cfg = parseSlopConfig({ readerKinds: { human: { globs: ['docs/START.md'] } } });
  assert.deepEqual(cfg.readerKinds.human.globs, ['docs/START.md']);
  assert.deepEqual(cfg.readerKinds.workflow.globs, ['.github/**']);
  assert.deepEqual(withDefaults({ readerKinds: { human: { globs: ['x.md'] } } }).readerKinds.workflow, SLOP_DEFAULTS.readerKinds.workflow);
});

test('CLI: a new document without a link fails (en, cs, de); linked from README it passes; only a link to itself fails', () => {
  const dir = repo({ 'teamwain.slop.json': CONF, 'README.md': '# Project\n', 'src/a.mjs': 'export const a = 1;\n' });
  commit(dir, { 'docs/guide.md': text(5) });
  const en = cli(dir, ['--config', 'teamwain.slop.json']);
  assert.equal(en.status, 1);
  assert.match(en.stderr, /New document docs\/guide\.md has no reader/);
  assert.match(cli(dir, ['--config', 'teamwain.slop.json', '--language', 'cs']).stderr, /Nový dokument docs\/guide\.md nemá čtenáře/);
  assert.match(cli(dir, ['--config', 'teamwain.slop.json', '--language', 'de']).stderr, /Das neue Dokument docs\/guide\.md hat keinen Leser/);
  commit(dir, { 'docs/guide.md': `see docs/guide.md and ./guide.md\n${text(5)}` });
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 1, 'a link to itself is not a reader');
  commit(dir, { 'README.md': '# Project\n\nGuide: docs/guide.md\n' });
  const ok = cli(dir, ['--config', 'teamwain.slop.json']);
  assert.equal(ok.status, 0, ok.stderr);
});

test('CLI: a link from code, from a template, from another live document and a link from a dead document', () => {
  const dir = repo({ 'teamwain.slop.json': CONF, 'README.md': 'docs/live.md\n', 'docs/live.md': 'x\n', 'src/a.mjs': 'export const a = 1;\n' });
  commit(dir, { 'docs/via-doc.md': text(2), 'docs/live.md': 'docs/via-doc.md\n' });
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 0, 'a live document is a reader');
  commit(dir, { 'docs/via-code.md': text(2), 'src/a.mjs': "// docs/via-code.md\nexport const a = 1;\n" });
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 0, 'code is a reader');
  commit(dir, { 'docs/dead-a.md': 'docs/dead-b.md\n', 'docs/dead-b.md': 'docs/dead-a.md\n' });
  const r = cli(dir, ['--config', 'teamwain.slop.json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /dead-a\.md has no reader/);
  assert.match(r.stderr, /dead-b\.md has no reader/);
});

test('CLI: allowNoReader with a valid date passes, an expired date fails (the clock is the real one, dates far from today)', () => {
  const conf = (date) => JSON.stringify({ allowNoReader: ['notes/**'], allowNoReaderExpiry: { 'notes/**': date } });
  const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const dir = repo({ 'teamwain.slop.json': conf(soon), 'README.md': '# P\n', 'src/a.mjs': 'export const a = 1;\n' });
  commit(dir, { 'notes/n.md': text(2) });
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 0);
  put(dir, { 'teamwain.slop.json': conf('2020-01-01') });
  const r = cli(dir, ['--config', 'teamwain.slop.json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /"notes\/\*\*" expired on 2020-01-01/);
  put(dir, { 'teamwain.slop.json': JSON.stringify({ allowNoReader: ['notes/**'] }) });
  assert.match(cli(dir, ['--config', 'teamwain.slop.json']).stderr, /has no expiry date/);
});

test('CLI in the gate: a PR cannot add an exception to its own tree (the config is the trusted copy)', () => {
  const trusted = copyProject();
  const dir = repo({ 'teamwain.slop.json': JSON.stringify({ allowNoReader: ['docs/**'], allowNoReaderExpiry: { 'docs/**': new Date(Date.now() + 86400000).toISOString().slice(0, 10) } }), 'README.md': '# P\n', 'src/a.mjs': 'export const a = 1;\n' });
  commit(dir, { 'docs/x.md': text(2) });
  const gate = cli(dir, ['--language', 'en'], { TEAMWAIN_TRUSTED_ROOT: trusted, TEAMWAIN_PROJECT_ROOT: dir });
  assert.equal(gate.status, 1, gate.stderr);
  assert.match(gate.stderr, /docs\/x\.md has no reader/);
  assert.equal(cli(dir, ['--config', 'teamwain.slop.json']).status, 0, 'mutation: the standalone file of the same tree would have passed');
});

test('starter template: new projects get slop-guard in their local checks', () => {
  const starter = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', 'starter', 'local-checks.json'), 'utf8'));
  const check = starter.checks.find((c) => c.name === 'slop-guard');
  assert.deepEqual(check, { name: 'slop-guard', kind: 'fast', argv: ['node', '{TEAMWAIN}/core/gate/bin/slop-guard.mjs'] });
  // Without the area mapping the gate never selects the check (select.mjs reads `areas.checks`).
  const risk = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', 'starter', 'gate-risk.json'), 'utf8'));
  assert.deepEqual(risk.areas.checks['slop-guard'], ['*']);
});
