import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { projectRoot, loadProjectConfig, loadProjectFile, parseProjectConfig } from '../index.mjs';

const minimal = { schemaVersion: 1, project: { repo: 'acme/demo' } };
function makeProject(config, files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-'));
  writeFileSync(join(root, 'teamwain.config.json'), JSON.stringify(config));
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), JSON.stringify(data));
  }
  return root;
}

test('projectRoot: TEAMWAIN_PROJECT_ROOT > GITHUB_WORKSPACE > cwd', () => {
  assert.equal(projectRoot({ TEAMWAIN_PROJECT_ROOT: '/a', GITHUB_WORKSPACE: '/b' }, '/c'), resolve('/a'));
  assert.equal(projectRoot({ GITHUB_WORKSPACE: '/b' }, '/c'), resolve('/b'));
  assert.equal(projectRoot({}, '/c'), resolve('/c'));
});

test('loads config from a project dir separate from the code dir, fills defaults', () => {
  const root = makeProject(minimal);
  const cfg = loadProjectConfig(root);
  assert.equal(cfg.project.defaultBranch, 'main');
  assert.deepEqual(cfg.trust.actors, []);
  assert.equal(cfg.runners.control, 'ubuntu-24.04');
  assert.deepEqual(cfg.adapters, { deploy: 'none', approve: 'none', notify: 'console' });
  assert.equal(cfg.files.releaseTrain, 'deploy/release-train.json');
});

test('projectRoot via env drives loading', () => {
  const root = makeProject(minimal);
  assert.equal(loadProjectConfig(projectRoot({ TEAMWAIN_PROJECT_ROOT: root })).project.repo, 'acme/demo');
});

test('missing config file reports the path', () => {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-'));
  assert.throws(() => loadProjectConfig(root), /teamwain\.config\.json not found: .*teamwain\.config\.json/);
});

test('missing required field and wrong type name the field path', () => {
  assert.throws(() => parseProjectConfig({ schemaVersion: 1 }), /project\.repo: required/);
  assert.throws(() => parseProjectConfig({ ...minimal, project: {} }), /project\.repo: required/);
  assert.throws(() => parseProjectConfig({ ...minimal, trust: { actors: 'x' } }), /trust\.actors: expected array/);
  assert.throws(() => parseProjectConfig({ ...minimal, trust: { actors: [1] } }), /trust\.actors\[0\]: expected string/);
});

test('T45j: a secret pasted as the name of a field or as a value of a fixed list is not repeated; an ordinary typo is', () => {
  const secret = `${['AI', 'za'].join('')}Synthetic0123456789abcdefghijklmnop`; const why = (c) => { try { parseProjectConfig({ ...minimal, ...c }); return ''; } catch (e) { return e.message; } };
  for (const c of [{ [secret]: 1 }, { adapters: { sessions: secret } }, { adapterOptions: { 'sessions-agent-cli': { agent: 'gemini', auth: secret } } }]) { assert.match(why(c), /not shown, it could be a secret/); assert.ok(!why(c).includes('Synthetic')); }
  assert.match(why({ langauge: 'en' }), /langauge: unknown field/); assert.match(why({ adapterOptions: { 'sessions-agent-cli': { agent: 'gemni' } } }), /got "gemni"/);
});
test('unknown adapter and unknown field fail closed', () => {
  assert.throws(() => parseProjectConfig({ ...minimal, adapters: { deploy: 'bogus' } }), /adapters\.deploy: expected one of/);
  assert.throws(() => parseProjectConfig({ ...minimal, trusted: {} }), /trusted: unknown field/);
  assert.throws(() => parseProjectConfig({ ...minimal, project: { repo: 'nonsense' } }), /project\.repo: does not match/);
});

test('loadProjectFile reads data JSON; missing file and unknown name are clear errors', () => {
  const root = makeProject(minimal, { 'deploy/risk.json': { b: [] } });
  assert.deepEqual(loadProjectFile('risk', root), { b: [] });
  assert.throws(() => loadProjectFile('workQueue', root), /Project file "workQueue" not found: .*work-queue\.json/);
  assert.throws(() => loadProjectFile('nope', root), /Unknown project file "nope"/);
});

test('loadProjectFile refuses paths escaping the project root', () => {
  const root = makeProject({ ...minimal, files: { risk: '../outside.json' } });
  // Since the review of PR #28 the schema already refuses non-canonical files.* (../, ./, //, absolute); the runtime check stays as a second line.
  assert.throws(() => loadProjectFile('risk', root), /outside the project root|files\.risk: does not match/);
});

// T5a3: `anyOf` in the schema validator (it used to be silently ignored = fail-open).
test('validate: anyOf passes when one alternative matches, fails (with a path) when none does', async () => {
  const { validate } = await import('../validate.mjs');
  const schema = { type: 'array', items: { anyOf: [{ type: 'string', pattern: '\\[bot\\]$' }, { type: 'string', enum: ['Copilot'] }] } };
  assert.deepEqual(validate(schema, ['a[bot]', 'Copilot'], 'x'), []);
  const errs = validate(schema, ['a[bot]', 'copilot', 5], 'x');
  assert.equal(errs.length, 2);
  assert.match(errs[0], /^x\[1\]: matches none of the allowed forms/);
  assert.match(errs[1], /^x\[2\]/);
});
