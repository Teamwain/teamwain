// T6a: `teamwain setup` — offline tests (no network: the repo check and the doctor are injected / offline).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEPLOY_CHOICES, runInit } from '#core/init/init.mjs';
import { ACCOUNTS, KIND, accountsFor, accountsLines } from '../accounts.mjs';
import { BUILD, NOTIFY, QUESTIONS, RUN_CHOICES, SESSIONS, initCommand, initOptions, normalizeAnswers } from '../answers.mjs';
import { genericGuide } from '../guide.mjs';
import { collectAnswers } from '../prompt.mjs';
import { runSetup } from '../run.mjs';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-setup-')));
const cfg = (dir) => JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
const ok = () => null;
const setup = (raw, dir, extra = {}) => runSetup({ raw: { repo: 'acme/demo', ...raw }, dir, checkRepo: ok, env: {}, ...extra });

// one fixture per choice (a fixture changes one choice from the defaults)
const FIXTURES = [
  { sessions: 'claude-routines' }, { sessions: 'codex' }, { sessions: 'github-copilot' },
  { sessions: 'agent-cli', agent: 'codex' }, { sessions: 'agent-cli', agent: 'opencode' }, { sessions: 'agent-cli', agent: 'gemini' }, { sessions: 'agent-cli', agent: 'aider' },
  { run: 'server' }, { run: 'actions' }, { run: 'manual' },
  { deploy: 'none' }, ...DEPLOY_CHOICES.filter((d) => d !== 'none').map((deploy) => ({ deploy })),
  { notify: 'none' }, ...NOTIFY.filter((n) => !['none', 'webhook'].includes(n)).map((notify) => ({ notify })), { notify: 'webhook', format: 'slack' }, { notify: 'webhook', format: 'discord' }, { notify: 'webhook', format: 'teams' }, { notify: 'webhook', format: 'json' },
  { build: 'none' }, { build: 'codemagic' }, { chat: 'ano', language: 'Čeština' },
];

for (const fx of FIXTURES) {
  test(`--answers ${JSON.stringify(fx)}: files written, config matches, guide created`, async () => {
    const dir = tmp();
    const r = await setup({ projectLanguage: 'cs', ...fx }, dir); // T7q: no language = English everywhere now; these tests pin the Czech output
    assert.equal(r.code, 0, r.lines.join('\n'));
    const c = cfg(dir);
    assert.equal(c.project.repo, 'acme/demo');
    assert.equal(c.adapters.deploy, fx.deploy ?? 'none');
    if (fx.sessions) assert.equal(c.adapters.sessions, fx.sessions);
    if (fx.notify === 'webhook') assert.equal(c.adapters.notify, 'webhook');
    if (fx.build === 'codemagic') assert.equal(c.adapters.build, 'codemagic');
    assert.equal('server' in c, fx.run === 'server'); // T6e: the default run mode is `actions` (no server)
    assert.equal(c.dispatch?.mode, (fx.run ?? 'actions') === 'actions' ? 'actions' : undefined);
    assert.ok(readFileSync(join(dir, 'docs/instalace.md'), 'utf8').includes('GitHub'));
    assert.ok(r.lines.some((l) => l.startsWith('doctor (offline)')) && r.lines.some((l) => l.startsWith('Co zbývá ručně')));
    assert.equal(r.lines.join('\n').includes('ghp_'), false);
  });
}

test('the same choices as `init` give the same files (setup adds only docs/instalace.md)', async () => {
  const a = tmp(); const b = tmp();
  await setup({ sessions: 'codex', deploy: 'command', notify: 'webhook', format: 'teams', build: 'codemagic' }, a, { skipRepoCheck: true });
  const o = initOptions(normalizeAnswers({ repo: 'acme/demo', sessions: 'codex', deploy: 'command', notify: 'webhook', format: 'teams', build: 'codemagic' }, { ctx: { noPackageJson: true } }).answers, b); // T9e: an empty directory = the wizard also writes the minimal package.json
  assert.equal(runInit(o).code, 0);
  const files = (d, p = '') => readdirSync(join(d, p), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(d, `${p}${e.name}/`) : [`${p}${e.name}`])).sort();
  assert.deepEqual(files(a).filter((f) => f !== 'docs/instalace.md'), files(b));
  assert.equal(readFileSync(join(a, 'teamwain.config.json'), 'utf8'), readFileSync(join(b, 'teamwain.config.json'), 'utf8'));
});

test('--plan prints the steps and changes nothing on disk (also without answers)', async () => {
  const dir = tmp();
  for (const raw of [{ projectLanguage: 'cs' }, { projectLanguage: 'cs', repo: 'acme/demo', sessions: 'codex' }]) {
    const r = await runSetup({ raw, dir, plan: true, checkRepo: () => assert.fail('no repo check in --plan') });
    assert.equal(r.code, 0);
    assert.ok(r.lines.some((l) => l.startsWith('Plán')) && r.lines.some((l) => l.includes('teamwain init --repo')));
    assert.deepEqual(readdirSync(dir), []);
  }
});

test('an unknown repository stops before anything is written', async () => {
  const dir = tmp();
  const r = await setup({}, dir, { checkRepo: () => 'repository acme/demo was not found' });
  assert.equal(r.code, 2);
  assert.deepEqual(readdirSync(dir), []);
});

test('an existing project is never overwritten (T67: the second run only adds what is missing, so with the same answers nothing changes)', async () => {
  const dir = tmp();
  assert.equal((await setup({}, dir)).code, 0);
  const before = readFileSync(join(dir, 'teamwain.config.json'), 'utf8');
  const again = await setup({}, dir);
  assert.equal(again.code, 0, again.lines.join('\n'));
  assert.ok(again.lines.some((l) => l.includes('Nothing to change')));
  assert.equal(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'), before);
});

test('an existing docs/instalace.md is left as it is', async () => {
  const dir = tmp();
  const first = await setup({}, dir);
  assert.equal(first.code, 0);
  const second = tmp();
  mkdirSync(join(second, 'docs'));
  writeFileSync(join(second, 'docs/instalace.md'), 'mine');
  const r = await setup({}, second);
  assert.equal(r.code, 0);
  assert.equal(readFileSync(join(second, 'docs/instalace.md'), 'utf8'), 'mine');
});

test('interactive: defaults on empty lines, closed lists are re-asked, the repo is verified', async () => {
  const answers = ['', 'bad', 'acme/missing', 'acme/demo', '', 'nonsense', 'codex']; // T7c: the first line answers the new language question (empty = en)
  const asked = [];
  const said = [];
  const io = { ask: async (t) => { asked.push(t); return answers.shift() ?? ''; } };
  const a = await collectAnswers(io, { say: (s) => said.push(s), verifyRepo: (r) => (r === 'acme/missing' ? 'not found' : null) });
  assert.equal(a.repo, 'acme/demo');
  assert.equal(a.owner, 'acme');
  assert.equal(a.sessions, 'codex');
  assert.ok(said.includes('not found'));
  assert.ok(normalizeAnswers(a).errors.length === 0);
  assert.ok(asked.every((t) => !/token|klíč|secret|heslo/i.test(t)), 'the wizard never asks for a secret');
});

test('the questions never ask for a secret', () => {
  for (const q of QUESTIONS) assert.ok(!/token|secret|password|heslo|api[-_ ]?key|klíč/i.test(`${q.key} ${q.text}`), q.key);
});

// every combination of choices: the account table is complete
const AGENTS = ['codex', 'opencode', 'gemini', 'aider'];
const SESSION_COMBOS = SESSIONS.flatMap((s) => (s === 'agent-cli' ? AGENTS.map((agent) => ({ sessions: s, agent })) : [{ sessions: s }]));
const NOTIFY_COMBOS = NOTIFY.flatMap((n) => (n === 'webhook' ? ['slack', 'discord', 'teams', 'json'].map((format) => ({ notify: n, format })) : [{ notify: n }]));
test('accounts table: complete for every combination of choices', () => {
  let n = 0;
  for (const s of SESSION_COMBOS) for (const run of RUN_CHOICES) for (const deploy of DEPLOY_CHOICES) for (const nc of NOTIFY_COMBOS) for (const build of BUILD) {
    const a = { repo: 'acme/demo', run, deploy, build, ...s, ...nc };
    const ids = accountsFor(a).map((e) => e.id);
    const label = JSON.stringify(a);
    n += 1;
    assert.ok(ids.includes('github'), label);
    assert.equal(ids.filter((i) => ['claude-routines', 'codex', 'github-copilot'].includes(i) || i.startsWith('agent-cli-')).length, 1, `exactly one AI account: ${label}`);
    assert.ok(ids.includes('server'), label); // T6e: listed for every run mode, required only for `server`
    assert.equal(accountsFor(a).find((e) => e.id === 'server').required, run === 'server', label);
    assert.equal(ids.includes(deploy), deploy !== 'none' && deploy !== 'command', label);
    assert.equal(ids.includes('deploy-command'), deploy === 'command', label);
    assert.equal(ids.includes(nc.notify), ['none', 'webhook'].includes(nc.notify) ? false : true, label);
    assert.equal(ids.filter((i) => i.startsWith('webhook-')).length, nc.notify === 'webhook' ? 1 : 0, label);
    assert.equal(ids.includes('codemagic'), build === 'codemagic', label);
    for (const e of accountsFor(a)) {
      assert.equal(typeof e.store, 'string', `${e.id}: store resolved`);
      assert.ok(e.title && e.what && e.how && e.minutes > 0 && KIND[e.kind], e.id);
      assert.ok(e.url === null || /^https:\/\//.test(e.url), e.id);
    }
    const text = accountsLines(a).join('\n');
    assert.ok(text.includes('GitHub + jedno předplatné AI') && text.includes('Odhad celkem'), label);
  }
  assert.ok(n > 300);
});

test('accounts data: unique ids, the `when` keys are real answers, the commands carry the repo', () => {
  assert.equal(new Set(ACCOUNTS.map((e) => e.id)).size, ACCOUNTS.length);
  const keys = new Set(QUESTIONS.map((q) => q.key));
  for (const e of ACCOUNTS) for (const k of Object.keys(e.when ?? {})) assert.ok(keys.has(k), `${e.id}: ${k}`);
  const fb = accountsFor({ repo: 'acme/demo', run: 'manual', deploy: DEPLOY_CHOICES.find((d) => !['none', 'command'].includes(d)) }).find((e) => e.commands);
  assert.ok(fb.commands.join('\n').includes("assertion.repository=='acme/demo'") && fb.commands.every((c) => c.includes(' iam ')));
  assert.ok(!fb.commands.join('').includes('{repo}'));
});

test('docs/instalace.md is generated from the accounts table (no drift)', () => {
  assert.equal(readFileSync(new URL('../../../docs/instalace.md', import.meta.url), 'utf8'), genericGuide());
});

test('initCommand lists the same choices as the init options', () => {
  const a = normalizeAnswers({ repo: 'acme/demo', sessions: 'agent-cli', agent: 'aider', notify: 'webhook', format: 'json', build: 'codemagic', deploy: 'command', run: 'server' }).answers;
  const c = initCommand(a);
  for (const part of ['--repo acme/demo', '--adapter-deploy command', '--sessions agent-cli', '--agent aider', '--server', '--notify webhook --format json', '--build codemagic']) assert.ok(c.includes(part), part);
});

test('T6e: the default answer for `run` is actions, the server account is optional then', () => {
  assert.equal(normalizeAnswers({ repo: 'acme/demo' }).answers.run, 'actions');
  const a = accountsFor(normalizeAnswers({ repo: 'acme/demo' }).answers).find((e) => e.id === 'server');
  assert.equal(a.required, false);
  assert.ok(accountsLines(normalizeAnswers({ repo: 'acme/demo' }).answers).some((l) => l.includes('Server pro Dispečera') && l.includes('[volitelné]')));
});
