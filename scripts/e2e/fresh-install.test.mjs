// T6e: the whole path of a FRESH install, offline: empty `git init` dir -> `teamwain init` -> `doctor` (0 errors) -> the data the Dispatcher / queue / ruleset / `setup`
// steps read are there and valid -> a shadow Dispatcher tick runs -> second `init` / `sync` change nothing. Plus one `setup` run with the fake `gh` (labels + ruleset + trial issue created).
// No network: the GitHub client is the in-memory fake, `gh` is the recording fake of core/setup/__tests__/fake-gh.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../../bin/teamwain.mjs';
import { STARTER_FILES } from '#core/init/starter.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { loadDispatchConfig } from '#core/config/dispatch.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { loadGateRisk } from '#core/gate/gate-risk.mjs';
import { loadChecksFile } from '#core/checks/checks-file.mjs';
import { loadRulesetSettings } from '#core/github/ruleset.mjs';
import { loadDispatcherContext } from '#core/dispatch/dispatcher-context.mjs';
import { main as dispatcher } from '#core/dispatch/dispatcher.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { fakeGithub } from '#core/fixtures/fake-github.mjs';
import { runSetup } from '#core/setup/run.mjs';
import { wantedLabels } from '#core/setup/steps/labels.mjs';
import { TOKENS, stateLabelsFor } from '#core/protocol/tokens.mjs';
import { fakeGithub as fakeGh } from '../../core/setup/__tests__/fake-gh.mjs';

/** The combinations of the issue: every value of `--sessions` (and an agent of `agent-cli`) and of `--dispatch` at least once. */
export const COMBOS = Object.freeze([
  { sessions: 'claude-routines', dispatch: 'actions' }, { sessions: 'claude-routines', dispatch: 'server' }, { sessions: 'claude-routines', dispatch: 'manual' },
  { sessions: 'codex', dispatch: 'actions' }, { sessions: 'codex', dispatch: 'manual' },
  { sessions: 'copilot', dispatch: 'server' }, { sessions: 'copilot', dispatch: 'actions' },
  { sessions: 'agent-cli', agent: 'aider', dispatch: 'manual' }, { sessions: 'agent-cli', agent: 'aider', dispatch: 'actions' },
]);
/** T7p: every combination is installed in both languages (`--language`); the data files carry the tokens of that language. */
export const LANGS = Object.freeze(['en', 'cs', 'de']);
/** Marks of deploy/pr-repair.json the registry has no token for: none since T7q (`approvedMark`, `approvedNoLabelMark`, `riskBMark` are tokens now), so under en the whole deploy/*.json is checked. */
export const KNOWN_CS_MARKS = Object.freeze([]);
const label = (c, l) => `--language ${l} --sessions ${c.sessions}${c.agent ? ` --agent ${c.agent}` : ''} --dispatch ${c.dispatch}`;
const initArgs = (dir, c, l) => ['init', '--dir', dir, ...(l ? ['--language', l] : []), '--repo', 'acme/demo', '--owner', 'acme', '--adapter-deploy', 'none', '--sessions', c.sessions, ...(c.agent ? ['--agent', c.agent] : []), '--dispatch', c.dispatch];
const ENV = { env: {} };

function freshDir() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-e2e-')));
  execFileSync('git', ['init', '-q', dir]);
  return dir;
}
/** Every file of the project (relative path -> text), `.git` left out: the snapshot the idempotence checks compare. */
function snapshot(dir, rel = '') {
  const out = {};
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const p = `${rel}${e.name}`;
    if (e.isDirectory()) Object.assign(out, snapshot(dir, `${p}/`));
    else out[p] = readFileSync(join(dir, p), 'utf8');
  }
  return out;
}
async function install(c, l) {
  const dir = freshDir();
  const r = await run(initArgs(dir, c, l), ENV);
  assert.equal(r.code, 0, r.lines.join('\n'));
  return dir;
}

const readJson = (dir, rel) => JSON.parse(readFileSync(join(dir, rel), 'utf8'));
/** The deploy/*.json text of a project without the cs marks the registry cannot express yet (`KNOWN_CS_MARKS`). */
function deployText(dir) {
  const out = {};
  for (const f of readdirSync(join(dir, 'deploy')).filter((x) => x.endsWith('.json'))) {
    const j = readJson(dir, `deploy/${f}`);
    if (f === 'pr-repair.json') for (const k of KNOWN_CS_MARKS) delete j.recenzent?.[k];
    out[f] = JSON.stringify(j);
  }
  return out;
}

for (const l of LANGS) for (const c of COMBOS) {
  describe(label(c, l), () => {
    test('init -> doctor has 0 errors; the starter data are written, named in the config and tracked', async () => {
      const dir = await install(c, l);
      const d = await run(['doctor', '--dir', dir], ENV);
      assert.equal(d.code, 0, d.lines.join('\n'));
      assert.ok(!d.lines.some((l) => l.includes('✗')), d.lines.join('\n'));
      const config = loadProjectConfig(dir);
      const manifest = JSON.parse(readFileSync(join(dir, '.teamwain/manifest.json'), 'utf8'));
      for (const f of STARTER_FILES) {
        assert.equal(config.files[f.key], f.path, `files.${f.key}`);
        assert.ok(existsSync(join(dir, f.path)), f.path);
        JSON.parse(readFileSync(join(dir, f.path), 'utf8'));
        assert.ok(manifest.files[f.path], `${f.path} is in the manifest`);
      }
      assert.equal(existsSync(join(dir, '.github/workflows/dispatch-tick.yml')), c.dispatch === 'actions');
      assert.equal(existsSync(join(dir, '.github/workflows/canary.yml')), false, 'a fresh project has no canary (the producer needs dispatch.label.canary)');
      assert.ok(existsSync(join(dir, '.github/workflows', config.names?.captainWorkflow ?? 'teamwain-captain.yml')), 'the captain workflow named in deploy/dispatch.json is installed');
    });

    test('the data the Dispatcher, the queue, the gate and `setup` read load and validate', async () => {
      const dir = await install(c, l);
      assert.equal(loadDispatchConfig(dir).captain.workflow, 'teamwain-captain.yml');
      assert.equal(loadWorkQueue(dir).limits.maxParallelSessions, 1);
      assert.ok(loadRisk(dir).b.paths.length > 0);
      loadGateRisk(dir);
      assert.ok(loadChecksFile(dir).checks.length > 0);
      assert.ok(loadRulesetSettings(dir).requiredChecks.length > 0);
      const states = stateLabelsFor(l);
      assert.ok(wantedLabels(dir).names.includes(states.pripraveno));
      assert.deepEqual(loadWorkQueue(dir).labels.state, states, 'the queue labels are the tokens of the project language');
      assert.equal(loadDispatcherContext(dir).repair.labels.needsHuman, 'needs-human');
    });

    test(l === 'en' ? 'under en no Czech protocol token is written into deploy/*.json' : 'under cs the data files carry exactly today\'s Czech tokens', async () => {
      const dir = await install(c, l);
      const wq = readJson(dir, 'deploy/work-queue.json');
      const pr = readJson(dir, 'deploy/pr-repair.json').recenzent;
      if (l === 'cs') {
        assert.deepEqual(wq.labels.state, { navrh: 'prompt:navrh', pripraveno: 'prompt:pripraveno', bezi: 'prompt:bezi', review: 'prompt:review', slouceno: 'prompt:slouceno', blokovano: 'prompt:blokovano' });
        assert.deepEqual([pr.reportMark, pr.fixMark, pr.needsChatMark], ['## REPORT pro Chat', '## RECENZE — oprav', '## RECENZE — potřebuje Chat']);
        assert.deepEqual([pr.approvedMark, pr.approvedNoLabelMark, pr.riskBMark], ['## RECENZE — schváleno (riziko A)', '## RECENZE — schváleno (riziko A), bez štítku', '## RECENZE — riziko B, review dělá Chat']);
        assert.deepEqual(wq.sections.required, ['## KONTEXT', '## KROK 0', '## Kritéria přijetí', '## Ověření v produkci', '## STOP', '## DO NOT', '## REPORT']);
        assert.equal(wq.repoCheck.security.criteriaHeading, '## Kritéria přijetí');
        assert.equal(wq.priorityOrder.classes.ostatni, 'všechno ostatní');
        return;
      }
      assert.deepEqual([pr.reportMark, pr.fixMark, pr.needsChatMark], ['## REPORT for Chat', '## REVIEW — changes requested', '## REVIEW — needs Chat']);
      assert.deepEqual([pr.approvedMark, pr.approvedNoLabelMark, pr.riskBMark], ['## REVIEW — approved (risk A)', '## REVIEW — approved (risk A), no label', '## REVIEW — risk B, Chat does the review']);
      assert.deepEqual(wq.sections.required, ['## CONTEXT', '## STEP 0', '## Acceptance criteria', '## Production verification', '## STOP', '## DO NOT', '## REPORT']);
      assert.equal(wq.repoCheck.security.criteriaHeading, '## Acceptance criteria');
      assert.equal(wq.priorityOrder.classes.ostatni, 'everything else');
      assert.ok(!/[ěščřžýáíéůúďťň]/i.test(JSON.stringify([wq.meta.shared, wq.priorityOrder.classes, wq.repoCheck.security.criteriaPattern])), 'no Czech description in an English starter');
      const text = Object.values(deployText(dir)).join('\n');
      const czech = Object.entries(TOKENS).filter(([id, v]) => !id.startsWith('word.') && v.cs !== v.en).map(([id, v]) => [id, v.cs]).filter(([, cs]) => text.includes(cs));
      assert.deepEqual(czech, [], 'a Czech token in an English installation');
    });

    test('`setup --plan` does not report a skipped step; a shadow `stav` and `tick` run without an exception', async () => {
      const dir = await install(c, l);
      const answers = { repo: 'acme/demo', owner: 'acme', sessions: c.sessions === 'copilot' ? 'github-copilot' : c.sessions, ...(c.agent ? { agent: c.agent } : {}), run: c.dispatch, deploy: 'none' };
      const plan = await runSetup({ raw: answers, dir, plan: true, github: {} });
      assert.equal(plan.code, 0, plan.lines.join('\n'));
      assert.ok(!plan.lines.some((l) => /skipped/i.test(l)), plan.lines.join('\n'));
      const client = () => ghClient({ token: 't', repo: 'acme/demo', fetchImpl: fakeGithub({}).fetchImpl, retries: 0 });
      for (const sub of ['stav', 'tick']) {
        const state = mkdtempSync(join(tmpdir(), 'teamwain-e2e-state-'));
        const ctx = loadDispatcherContext(dir);
        for (const k of Object.keys(ctx.files)) ctx.files[k] = join(state, `${k}.json`);
        const out = [];
        const fired = [];
        const code = await dispatcher([sub, '--ledger', join(state, 'ledger.jsonl')], { root: dir, write: (s) => out.push(s), env: {}, deps: { ctx, makeClient: client, adapters: { notify: { send: async () => ({ sent: true }) }, sessions: { fire: async (a) => { fired.push(a); return { fired: true }; } } }, check: () => ({ ok: true }), daemon: null, writer: () => ({ ok: false }) } });
        assert.equal(code, 0, `${sub}: ${out.join('\n')}`);
        assert.equal(fired.length, 0, 'shadow starts nothing');
      }
    });

    test('a second init is refused without a change, `sync` changes nothing, an edited starter file is no conflict', async () => {
      const dir = await install(c, l);
      const before = snapshot(dir);
      const again = await run(initArgs(dir, c, l), ENV);
      assert.equal(again.code, 1);
      assert.deepEqual(snapshot(dir), before);
      for (const argv of [['sync', '--dir', dir, '--check'], ['sync', '--dir', dir]]) {
        const s = await run(argv, ENV);
        assert.equal(s.code, 0, s.lines.join('\n'));
        assert.ok(/ 0 (to change|changed|ke změně|změněno|zu ändern|geändert), 0 (conflict|konflikt|Konflikt)/.test(s.lines.at(-1)), s.lines.at(-1));
      }
      assert.deepEqual(snapshot(dir), before);
      // the project edits its own data (that is what the files are for): sync neither reports a conflict nor touches the file
      const f = join(dir, 'deploy/work-queue.json');
      const edited = readFileSync(f, 'utf8').replace('"maxParallelSessions": 1', '"maxParallelSessions": 2');
      assert.notEqual(edited, readFileSync(f, 'utf8'));
      writeFileSync(f, edited);
      const s = await run(['sync', '--dir', dir, '--check'], ENV);
      assert.equal(s.code, 0, s.lines.join('\n'));
      assert.equal(readFileSync(f, 'utf8'), edited);
    });
  });
}

describe('setup with the fake gh', () => {
  for (const l of LANGS) test(`labels, ruleset and the trial issue are created in ${l} (nothing skipped for a missing file)`, async () => {
    const dir = freshDir();
    const gh = fakeGh();
    const r = await runSetup({
      raw: { projectLanguage: l, repo: 'acme/demo', owner: 'acme', sessions: 'claude-routines', run: 'actions', deploy: 'none', notify: 'none', trialIssue: 'ano' }, dir, checkRepo: () => null, env: {},
      doctor: async () => ({ code: 0, lines: ['(doctor stub)'] }),
      github: { exec: gh.exec, confirm: async () => true, readSecret: async () => null, yes: true, canConfirm: false, date: '2026-12-11' },
    });
    const text = r.lines.join('\n');
    assert.ok(r.code === 0 || r.code === 3, text);
    assert.ok(!/(labels|ruleset|issue): skipped/.test(text), text);
    const states = stateLabelsFor(l);
    assert.ok(gh.st.labels.includes(states.pripraveno) && gh.st.labels.includes('prompt'), `labels: ${gh.st.labels.join(',')}`);
    assert.equal(gh.st.rulesets.length >= 1, true, 'the ruleset of the default branch was created');
    assert.ok(gh.st.issues.some((i) => (l === 'cs' ? /ZKUŠEBNÍ/.test(i.title) : i.title.length > 0) && i.labels.includes(states.navrh)), 'the trial issue was created as navrh');
    assert.ok(new RegExp(`${{ cs: 'Hotovo', en: 'Done', de: 'Erledigt' }[l]}: .*labels`).test(text) && /ruleset/.test(text) && /issue/.test(text), text);
  });
});
