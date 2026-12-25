// T67 (#616): `teamwain setup` in a project that already has the factory (installed) or parts of it (foreign). Offline: fixtures in tmp directories, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runInit } from '#core/init/init.mjs';
import { runSync } from '#core/init/sync.mjs';
import { detectState } from '../detect.mjs';
import { runDoctor } from '#core/doctor/run.mjs';
import { runSetup } from '../run.mjs';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-adopt-')));
const read = (dir, f) => readFileSync(join(dir, f), 'utf8');
const json = (dir, f) => JSON.parse(read(dir, f));
const setup = (dir, raw = {}, extra = {}) => runSetup({ raw: { repo: 'acme/demo', projectLanguage: 'en', ...raw }, dir, checkRepo: () => null, env: {}, ...extra });
/** `{ path: text }` of every file below `dir` (to see that a second run changes nothing). */
function snapshot(dir, rel = '') {
  const out = {};
  for (const n of readdirSync(join(dir, rel)).sort()) {
    const p = rel ? `${rel}/${n}` : n;
    if (statSync(join(dir, p)).isDirectory()) Object.assign(out, snapshot(dir, p)); else out[p] = read(dir, p);
  }
  return out;
}
const put = (dir, f, text) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); };
/** An installation WITHOUT the AI (the default of `init`: no sessions adapter, no dispatch). */
function installedWithoutAi() {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', language: 'en' }).code, 0);
  return dir;
}
const PROVIDERS = [{ sessions: 'claude-routines' }, { sessions: 'codex' }, { sessions: 'github-copilot' }, { sessions: 'agent-cli', agent: 'codex' }];
const FILLED = ['adapters', 'adapterOptions', 'dispatch', 'trust', 'files', 'server'];

for (const provider of PROVIDERS) {
  test(`installed without AI + answers ${JSON.stringify(provider)}: sessions and dispatch are added, nothing else in the config changes`, async () => {
    const dir = installedWithoutAi();
    const before = json(dir, 'teamwain.config.json');
    assert.equal(detectState(dir).state, 'installed');
    const r = await setup(dir, { ...provider, run: 'actions' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const after = json(dir, 'teamwain.config.json');
    assert.equal(after.adapters.sessions, provider.sessions);
    assert.equal(after.dispatch.mode, 'actions');
    for (const k of Object.keys(before).filter((x) => !FILLED.includes(x))) assert.deepEqual(after[k], before[k], `config.${k} must stay`);
    assert.deepEqual(after.trust.actors, before.trust.actors);
    assert.equal(after.adapters.deploy, before.adapters.deploy);
    assert.ok(r.lines.some((l) => l.includes('The factory is already in the repo')), r.lines.join('\n'));
    assert.equal(runSync({ dir, check: true }).code, 0, 'the added files are tracked: sync --check is clean');
  });
}

test('foreign: own files that differ stay byte for byte, the manifest marks them as own, sync --check is 0', async () => {
  const model = tmp();
  runInit({ dir: model, repo: 'acme/demo', language: 'en', sessions: 'claude-routines', dispatch: 'actions' });
  const wf = Object.keys(snapshot(model)).find((f) => f.startsWith('.github/workflows/') && f.endsWith('.yml'));
  const routine = '.claude/routines/implementator.md';
  assert.ok(wf && routine in snapshot(model));
  const dir = tmp();
  put(dir, routine, 'my own implementer routine\n');
  put(dir, wf, 'name: mine\non: workflow_dispatch\njobs: {}\n');
  put(dir, '.claude/rules/identical.md', 'x'); // not part of the plan: untouched too
  assert.equal(detectState(dir, { conflicts: true }).reason, 'foreignFiles');
  const r = await setup(dir, { sessions: 'claude-routines', run: 'actions' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(read(dir, routine), 'my own implementer routine\n');
  assert.equal(read(dir, wf), 'name: mine\non: workflow_dispatch\njobs: {}\n');
  const manifest = json(dir, '.teamwain/manifest.json');
  assert.deepEqual(manifest.own, [routine, wf].sort());
  assert.ok(!(routine in manifest.files) && !(wf in manifest.files));
  assert.ok(Object.keys(manifest.files).length > 5, 'the other files are created and tracked');
  assert.ok(r.lines.some((l) => l.includes(`yours: ${routine}`)));
  const s = runSync({ dir, check: true });
  assert.equal(s.code, 0, s.lines.join('\n'));
});

test('foreign: a file identical to the rendered template is tracked as managed, not marked own', async () => {
  const model = tmp();
  runInit({ dir: model, repo: 'acme/demo', language: 'en', sessions: 'codex' });
  const dir = tmp();
  put(dir, '.claude/settings.json', read(model, '.claude/settings.json'));
  const r = await setup(dir, { sessions: 'codex' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const manifest = json(dir, '.teamwain/manifest.json');
  assert.ok('.claude/settings.json' in manifest.files);
  assert.equal(manifest.own ?? undefined, undefined);
});

test('a second run changes nothing (files, config, manifest)', async () => {
  const dir = installedWithoutAi();
  assert.equal((await setup(dir, { sessions: 'claude-routines' })).code, 0);
  const first = snapshot(dir);
  const again = await setup(dir, { sessions: 'claude-routines' });
  assert.equal(again.code, 0, again.lines.join('\n'));
  assert.deepEqual(snapshot(dir), first);
  assert.ok(again.lines.some((l) => l.includes('Nothing to change')));
});

test('an existing different config value stays and is reported as kept', async () => {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', language: 'en', sessions: 'codex' }).code, 0);
  const r = await setup(dir, { sessions: 'claude-routines' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(json(dir, 'teamwain.config.json').adapters.sessions, 'codex');
  assert.ok(r.lines.some((l) => l.includes('kept: adapters.sessions = "codex"') && l.includes('claude-routines')), r.lines.join('\n'));
});

test('--plan names the state and what would be added, and writes nothing', async () => {
  const dir = installedWithoutAi();
  const before = snapshot(dir);
  const r = await setup(dir, { sessions: 'codex' }, { plan: true });
  assert.equal(r.code, 0);
  assert.ok(r.lines.some((l) => l.includes('The factory is already in the repository')));
  assert.ok(r.lines.some((l) => l.includes('config: adds') && l.includes('adapters.sessions')), r.lines.join('\n'));
  assert.deepEqual(snapshot(dir), before);
});

test('another repository in the config is refused, nothing is written', async () => {
  const dir = installedWithoutAi();
  const before = snapshot(dir);
  const r = await setup(dir, { repo: 'acme/other', sessions: 'codex' });
  assert.equal(r.code, 2);
  assert.deepEqual(snapshot(dir), before);
});

test('sync --adopt takes an own file over; a file that is not own is refused', async () => {
  const dir = tmp();
  const routine = '.claude/routines/implementator.md';
  put(dir, routine, 'mine\n');
  assert.equal((await setup(dir, { sessions: 'claude-routines' })).code, 0);
  assert.equal(read(dir, routine), 'mine\n');
  const bad = runSync({ dir, adopt: ['teamwain.config.json'] });
  assert.equal(bad.code, 2);
  assert.equal(read(dir, routine), 'mine\n');
  const preview = runSync({ dir, check: true, adopt: [routine] });
  assert.equal(preview.code, 1);
  assert.equal(read(dir, routine), 'mine\n', '--check writes nothing');
  const ok = runSync({ dir, adopt: [routine] });
  assert.equal(ok.code, 0, ok.lines.join('\n'));
  assert.notEqual(read(dir, routine), 'mine\n');
  const manifest = json(dir, '.teamwain/manifest.json');
  assert.ok(routine in manifest.files);
  assert.ok(!manifest.own?.includes(routine));
  assert.equal(runSync({ dir, check: true }).code, 0);
});

test('doctor after adoption: an own workflow and a library workflow are not judged as installed templates, the own file is an info line', async () => {
  const dir = tmp();
  const inherit = 'name: x\non: workflow_dispatch\njobs:\n  a:\n    uses: ./.github/workflows/y.yml\n    secrets: inherit\n';
  put(dir, '.github/workflows/teamwain-captain.yml', inherit); // a name the factory also installs -> own
  put(dir, '.github/workflows/teamwain-lib-captain-after.yml', inherit); // a library workflow of a Teamwain repository
  assert.equal((await setup(dir, { sessions: 'claude-routines', run: 'actions' })).code, 0);
  const d = await runDoctor({ dir, online: false, env: {} });
  assert.deepEqual(d.findings.filter((f) => f.id === 'gate-secrets-inherit'), []);
  assert.ok(d.findings.some((f) => f.id === 'own-files' && f.level === 'info' && f.message.includes('teamwain-captain.yml')), d.lines.join('\n'));
  put(dir, '.github/workflows/mine.yml', inherit); // a project workflow that is neither own nor library keeps being judged
  assert.ok((await runDoctor({ dir, online: false, env: {} })).findings.some((f) => f.id === 'gate-secrets-inherit'));
});
