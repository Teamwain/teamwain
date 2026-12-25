// T88o (#1062): the list of components of a release: what is in it, and that a release without it is refused (offline before the push, online after it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main as publish, pushCommands } from '../publish-public.mjs';
import { actionComponents, buildSbom, main, npmComponents, pipComponents, releaseSbomProblems, sbomName, sbomProblems } from '../sbom.mjs';

const TAG = 'v1.2.3';
const SHA = 'a'.repeat(40);
const inTmp = (fn) => { const d = mkdtempSync(join(tmpdir(), 'sbom-test-')); try { return fn(d); } finally { rmSync(d, { recursive: true, force: true }); } };
const put = (dir, rel, text) => { const p = join(dir, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
const lock = (packages) => JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'x' }, ...packages } });
function snapshot(dir) {
  put(dir, 'package-lock.json', lock({ 'node_modules/yaml': { version: '2.6.1', license: 'ISC', dev: true, integrity: `sha512-${Buffer.from('ab').toString('base64')}` } }));
  put(dir, 'app/package-lock.json', lock({ 'node_modules/yaml': { version: '2.6.1', license: 'ISC' }, 'node_modules/a/node_modules/@s/b': { version: '1.0.0', optional: true } }));
  put(dir, 'node_modules/z/package-lock.json', 'not read');
  put(dir, 'tools/requirements.txt', '# c\nPy_Lib==4.0 \\\n    --hash=sha256:00\n    # via x\n');
  put(dir, '.github/workflows/a.yml', `steps:\n  - uses: actions/checkout@${SHA}\n  - uses: teamwain/teamwain/actions/setup@${TAG}\n  - uses: ./local\n  # - uses: old/one@v1\n`);
}
const quiet = [() => {}, () => {}];

test('buildSbom: npm, Python and actions; the same library once with the stronger scope and both places; same commit = same file', () => inTmp((d) => {
  snapshot(d);
  const doc = buildSbom(d, { tag: TAG, date: '2026-12-25T00:00:00+01:00' });
  assert.deepEqual(doc.components.map((c) => c.purl), [`pkg:github/actions/checkout@${SHA}`, 'pkg:npm/%40s/b@1.0.0', 'pkg:npm/yaml@2.6.1', 'pkg:pypi/py-lib@4.0']);
  const yaml = doc.components[2];
  assert.equal(yaml.scope, 'required');
  assert.deepEqual(yaml.properties.map((p) => p.value), ['app/package-lock.json', 'package-lock.json']);
  assert.equal(doc.metadata.component.version, '1.2.3');
  assert.deepEqual(doc, buildSbom(d, { tag: TAG, date: '2026-12-25T00:00:00+01:00' }));
}));

test('a source that cannot be listed completely throws, never a silent gap', () => {
  assert.throws(() => npmComponents('{"lockfileVersion":1,"dependencies":{}}', 'f'), /no "packages"/);
  assert.throws(() => npmComponents(lock({ 'node_modules/a': {} }), 'f'), /no version/);
  assert.throws(() => pipComponents('streamlit>=1.0\n', 'f'), /not pinned/);
  assert.deepEqual(actionComponents(`uses: 'Own/Act/sub@${SHA}' # v1`).map((c) => c.purl), [`pkg:github/own/act@${SHA}`]);
});

test('requirements: a line that brings libraries from elsewhere throws; hashes and comments pass', () => {
  for (const line of ['-r base.txt', '--requirement base.txt', '-e .', '--editable=./lib', '  -r base.txt', 'git+https://github.com/o/r@v1', 'lib @ git+https://github.com/o/r@v1', './lib', '-c limits.txt']) assert.throws(() => pipComponents(`a==1.0\n${line}\n`, 'f'), /^Error: f: .*not pinned/, line);
  const text = '# c\n--require-hashes\n\na==1.0 ; python_version < "3.12" \\\r\n    --hash=sha256:00 \\\n    --hash=sha256:01\n    # via b\nb[x]==2.0 --hash=sha256:02\n';
  assert.deepEqual(pipComponents(text, 'f').map((c) => c.purl), ['pkg:pypi/a@1.0', 'pkg:pypi/b@2.0']);
});

test('scope: Python of the app templates is required, other Python excluded; npm devOptional is optional, dev excluded', () => inTmp((d) => {
  put(d, 'templates/starter-app/python/requirements.txt', 'app==1.0\nboth==1.0\n');
  put(d, 'templates/code-rules/requirements.txt', 'both==1.0\ntool==1.0\n');
  put(d, 'package-lock.json', lock({ 'node_modules/dev': { version: '1.0.0', dev: true }, 'node_modules/devopt': { version: '1.0.0', devOptional: true }, 'node_modules/run': { version: '1.0.0' } }));
  const { components } = buildSbom(d, { tag: TAG, date: 0 });
  assert.deepEqual(Object.fromEntries(components.map((c) => [c.name, c.scope])), { app: 'required', both: 'required', tool: 'excluded', dev: 'excluded', devopt: 'optional', run: 'required' });
}));

test('sbomProblems: the right file passes; missing component, extra component, other version, empty and broken file do not', () => inTmp((d) => {
  snapshot(d);
  const doc = buildSbom(d, { tag: TAG, date: 0 });
  const check = (x) => sbomProblems(typeof x === 'string' ? x : JSON.stringify(x), { dir: d, tag: TAG }).join('\n');
  assert.equal(check(doc), '');
  assert.match(check({ ...doc, components: doc.components.slice(1) }), /differs from the snapshot in 1 components/);
  assert.match(check({ ...doc, components: [...doc.components, { purl: 'pkg:npm/evil@1.0.0' }] }), /evil/);
  assert.match(sbomProblems(JSON.stringify(doc), { dir: d, tag: 'v1.2.4' }).join(), /is of version 1\.2\.3/);
  assert.match(check({ ...doc, components: [] }), /no component/);
  assert.match(check('{}'), /not a CycloneDX/);
  assert.match(check('x'), /not JSON/);
}));

test('the release must carry exactly this file; anything unreadable is a problem', () => {
  const bytes = Buffer.from('{}');
  const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  const name = sbomName(TAG);
  const ask = (assets) => releaseSbomProblems({ repo: 'o/r', tag: TAG, name, bytes, api: (p) => { assert.equal(p, `repos/o/r/releases/tags/${TAG}`); return { assets }; } });
  assert.deepEqual(ask([{ name, state: 'uploaded', digest }]), []);
  assert.match(ask([]).join(), /has no file/);
  assert.match(ask([{ name, state: 'starter', digest }]).join(), /has no file/);
  assert.match(ask([{ name, state: 'uploaded', digest: 'sha256:00' }]).join(), /another file/);
  assert.match(ask([{ name, state: 'uploaded' }]).join(), /no digest/);
  assert.match(releaseSbomProblems({ repo: 'o/r', tag: TAG, name, bytes, api: () => { throw new Error('404'); } }).join(), /cannot be read/);
});

test('CLI: a missing file = 1, bad input = 2, offline and online checks', () => inTmp((d) => {
  const snap = join(d, 'snap');
  snapshot(snap);
  const file = join(d, sbomName(TAG));
  assert.equal(main(['--tag', TAG, '--file', file, '--dir', snap], ...quiet), 1, 'no SBOM');
  writeFileSync(file, JSON.stringify(buildSbom(snap, { tag: TAG, date: 0 })));
  assert.equal(main(['--tag', TAG, '--file', file, '--dir', snap], ...quiet), 0);
  assert.equal(main(['--tag', TAG, '--file', file], ...quiet, { api: () => ({ assets: [] }) }), 1, 'not attached');
  for (const bad of [['--file', file], ['--tag', '1.2.3', '--file', file], ['--tag', TAG], ['--tag', TAG, '--file', file, '--dir', join(d, 'none')], ['--what']]) assert.equal(main(bad, ...quiet), 2, bad.join(' '));
}));

test('publish-public: no commands without an SBOM; it is checked before the first push and looked up right after the release', () => {
  const arg = { out: '/o', tag: TAG, repo: 'o/r', notes: '/n.md' };
  assert.throws(() => pushCommands(arg), /without an SBOM/);
  const c = pushCommands({ ...arg, sbom: '/s.json' });
  const at = (re) => c.findIndex((x) => re.test(x));
  assert.ok(at(/sbom\.mjs .*--dir \/o$/) >= 0 && at(/sbom\.mjs .*--dir \/o$/) < at(/git push/));
  assert.match(c[at(/^gh release create/)], / \/s\.json$/);
  assert.equal(at(/sbom\.mjs .*--repo o\/r$/), at(/^gh release create/) + 1);
});

test('publish-public on the real tree: writes the SBOM next to the snapshot; an SBOM that misses a component or cannot be built stops the release', () => inTmp((d) => {
  const git = (...a) => execFileSync('git', a, { cwd: import.meta.dirname, encoding: 'utf8' }).trim();
  const head = git('rev-parse', 'HEAD');
  const tag = `v${JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'package.json'), 'utf8')).version}`;
  const notes = join(d, 'n.md');
  writeFileSync(notes, '## For users\n- x\n');
  const liveApi = () => ({ workflow_runs: [{ display_title: 'E2E · Live · profiles=all', status: 'completed', conclusion: 'success', head_sha: head }] });
  const run = (name, extra = {}) => { const errors = []; const code = publish(['--tag', tag, '--from', 'HEAD', '--notes', notes, '--out', join(d, name, 'out')], () => {}, (l) => errors.push(l), { skip: ['coupling', 'secrets'], liveApi, ...extra }); return { code, errors: errors.join('\n'), file: join(d, name, sbomName(tag)), out: join(d, name, 'out') }; };
  const ok = run('ok');
  assert.equal(ok.code, 0, ok.errors);
  assert.deepEqual(sbomProblems(readFileSync(ok.file, 'utf8'), { dir: ok.out, tag }), []);
  const short = run('short', { buildSbom: (dir, o) => { const doc = buildSbom(dir, o); doc.components.pop(); return doc; } });
  assert.equal(short.code, 1);
  assert.match(short.errors, /SBOM differs/);
  const broken = run('broken', { buildSbom: () => { throw new Error('cannot list'); } });
  assert.equal(broken.code, 1);
  for (const r of [short, broken]) assert.ok(!existsSync(r.file) && !existsSync(r.out), 'nothing is left behind');
}));
