// T88d (#823), review round 1: a lock that lets nothing be merged is never "done", an older project file never creates one, a running captain keeps the gate stamp, and old files are updated first. OFFLINE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { runInit } from '#core/init/init.mjs';
import { BEGINNER } from '#core/template/profile.mjs';
import { checklistBody, installItems, keepManualTicks, verifyItems } from '#core/setup/checklist.mjs';
import { rulesetStep } from '#core/setup/steps/ruleset.mjs';
import { checkMainLockOnline } from '#core/doctor/checks-main-lock.mjs';
import { resetMissing, missingKeys } from '#core/i18n/index.mjs';
import { main } from '../ruleset-cli.mjs';
import { CAPTAIN_VARIABLE, captainOn, lockState, oldWriters } from '../main-lock.mjs';
import { GITHUB_ACTIONS_APP_ID, PR_TESTS_CHECK, branchRuleset, loadRulesetSettings } from '../ruleset.mjs';
import { adapters, allow, capture } from './ruleset-helpers.mjs';

const LOCK = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', 'setup', 'main-lock.json'), 'utf8')).rules;
const without = (type) => LOCK.filter((r) => r.type !== type);
const requiring = (...names) => [...without('required_status_checks'), { type: 'required_status_checks', parameters: { required_status_checks: names.map((context) => ({ context })) } }];
const STAMP = requiring(GATE_CONTEXT);
const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const config = (over = {}) => ({ project: { repo: 'acme/demo', defaultBranch: 'main', private: false, ...over }, workflows: { repoRef: BEGINNER.repoRef } });

/** GitHub: the rules of the branch, the variable of the captain (a value, or the HTTP status of the refusal), the rulesets of the repository. Both path forms (`/repos/x/...` and relative) work. */
function github({ rules = [], captain = 404, rulesets = [] } = {}) {
  const made = [];
  const api = async (m, path, body) => {
    const p = path.replace('/repos/acme/demo', '');
    if (m === 'POST' && p === '/rulesets') { made.push(body); return { id: 9 }; }
    if (m === 'DELETE') { made.push(p); return null; }
    if (p.startsWith('/rules/branches/main')) return rules;
    if (p === `/actions/variables/${CAPTAIN_VARIABLE}`) { if (typeof captain === 'number') throw httpError(captain); return { name: CAPTAIN_VARIABLE, value: captain }; }
    if (p.startsWith('/rulesets?')) return rulesets.map(({ id, name }) => ({ id, name }));
    const one = rulesets.find((r) => p === `/rulesets/${r.id}`);
    if (one) return one;
    throw new Error(`unexpected ${m} ${path}`);
  };
  return { api, made };
}

/** A beginner project whose data file is the one from before T88d (the gate stamp). */
function oldProject() {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-lockstate-'));
  const r = runInit({ ...BEGINNER, dir, repo: 'acme/demo', owner: 'acme' });
  assert.equal(r.code, 0, r.lines?.join('\n'));
  writeFileSync(join(dir, 'deploy', 'ruleset.json'), JSON.stringify({ schemaVersion: 1, requiredChecks: [GATE_CONTEXT] }));
  return dir;
}
const root = oldProject();
const oldRule = { id: 5, ...branchRuleset(loadRulesetSettings(root)) };
test.after(() => rmSync(root, { recursive: true, force: true }));
const checksOf = (rule) => rule.rules.find((r) => r.type === 'required_status_checks').parameters.required_status_checks;

test('locked = what applies to the branch now: PR only, no force-push and a check somebody writes; the gate stamp counts only with a running captain', () => {
  assert.equal(lockState(LOCK), 'locked');
  for (const type of ['pull_request', 'non_fast_forward', 'required_status_checks']) assert.equal(lockState(without(type)), 'open', type);
  assert.equal(lockState(STAMP), 'blocked');
  assert.equal(lockState(requiring(PR_TESTS_CHECK, GATE_CONTEXT)), 'blocked', 'the tests beside the stamp do not help');
  assert.equal(lockState(STAMP, { captain: true }), 'locked');
  assert.equal(lockState(requiring('something else'), { captain: true }), 'open');
  for (const v of [[], null, {}]) assert.equal(lockState(v), 'open');
});

test('the captain: only the value `true`; no variable = off, a refusal = unknown; for the token of a workflow a 404 is no answer', async () => {
  const on = (captain, o) => captainOn(github({ captain }).api, 'acme/demo', o);
  assert.deepEqual([await on('true'), await on('false'), await on(404), await on(403), await on(404, { limited: true })], [true, false, false, null, null]);
});

test('doctor --online: a lock that lets nothing be merged is reported with the way out, also in a private project; with the captain it is fine', async () => {
  const run = (o, cfg = config()) => checkMainLockOnline({ call: github(o).api }, { config: cfg });
  for (const cfg of [config(), config({ private: true })]) {
    const [f] = await run({ rules: STAMP }, cfg);
    assert.match(f.message, /no change can be merged[\s\S]*settings\/rules[\s\S]*brana\/check-full[\s\S]*main-lock\.json/);
  }
  const [unsure, ...rest] = await run({ rules: STAMP, captain: 403 });
  assert.deepEqual(rest, []);
  assert.match(unsure.message, /do not delete anything/, 'unknown is not a pass, and the captain may run');
  assert.doesNotMatch(unsure.message, /delete the rule|main-lock\.json|Import a ruleset/);
  assert.deepEqual(await run({ rules: STAMP, captain: 'true' }), []);
  assert.deepEqual(await run({ rules: LOCK }), []);
});

test('overview: the same lock is an open step that says what to do, in every language; never ticked; done with the captain', async () => {
  const profile = { repo: 'acme/demo', sessions: 'claude-routines', aiMode: 'chat-task', beginner: true };
  const rows = (o, limited = false) => verifyItems(installItems(profile).filter((i) => i.id === 'step-ruleset'), { api: github(o).api, repo: 'acme/demo', config: config(), limited });
  const bad = await rows({ rules: STAMP });
  assert.equal(bad[0].state, 'todo');
  resetMissing();
  for (const lang of ['cs', 'en', 'de']) assert.match(checklistBody(bad, lang), /- \[ \] \*\*[^\n]*brana\/check-full[^\n]*main-lock\.json/, lang);
  assert.deepEqual(missingKeys(), []);
  const unsure = await rows({ rules: STAMP }, true);
  assert.equal(unsure[0].state, 'unknown', 'a workflow token cannot read the variable');
  const DELETE = { cs: /smaž(te)? pravidlo/i, en: /delete the rule/i, de: /lösche(n Sie)?[^,.]* die Regel/i };
  for (const [lang, re] of Object.entries(DELETE)) {
    assert.match(checklistBody(bad, lang), re, lang);
    assert.match(checklistBody(unsure, lang), /brana\/check-full/, lang);
    assert.doesNotMatch(checklistBody(unsure, lang), re, `${lang}: a rule that may work is not to be deleted`);
  }
  const looked = checklistBody(unsure, 'en').replace('- [ ]', '- [x]');
  assert.equal(keepManualTicks(unsure, looked, 'en')[0].state, 'manual', 'who looked can tick it');
  const ticked = checklistBody(await rows({ rules: [] }), 'en').replace('- [ ]', '- [x]');
  assert.equal(keepManualTicks(unsure, ticked, 'en')[0].state, 'unknown', 'a tick of the ordinary step does not confirm this one');
  assert.equal((await rows({ rules: STAMP, captain: 'true' }))[0].state, 'done');
});

test('the texts of the lock for a beginner: no captain, no variable, no gate; the name of the check only where the person has to find it', () => {
  for (const lang of ['cs', 'en', 'de']) {
    const texts = Object.entries(JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'locales', lang, 'overview.json'), 'utf8'))).filter(([k]) => /^(lock\.|item\.step-ruleset\.(beginner|blocked|unsure)\.|optional\.step-ruleset\.private)/.test(k));
    assert.ok(texts.length >= 12, lang);
    for (const [k, v] of texts) assert.doesNotMatch(v, /kapitán|captain|RELEASE_TRAIN/i, `${lang} ${k}`);
    assert.deepEqual(texts.filter(([, v]) => v.includes(GATE_CONTEXT)).map(([k]) => k).sort(), ['item.step-ruleset.blocked.what', 'item.step-ruleset.unsure.why', 'lock.blocked', 'lock.unsure'], lang);
  }
});

const cli = async (args, o) => { const g = github(o); const c = capture(); const code = await main(args, { ...c, root, api: g.api, adapters, requireApproval: allow() }); return { code, out: c.out.join('\n'), made: g.made }; };

test('teamwain ruleset --apply from an older file: without a captain the PR tests, with the captain the gate stamp, unknown = nothing', async () => {
  const off = await cli(['--apply'], {});
  assert.equal(off.code, 0, off.out);
  assert.equal(off.made.length, 1);
  assert.deepEqual(checksOf(off.made[0]), [{ context: PR_TESTS_CHECK, integration_id: GITHUB_ACTIONS_APP_ID }]);
  assert.match(off.made[0].name, /PR tests$/);
  assert.deepEqual(checksOf((await cli(['--apply'], { captain: 'true' })).made[0]), [{ context: GATE_CONTEXT }]);
  const unknown = await cli(['--apply'], { captain: 403 });
  assert.deepEqual([unknown.code, unknown.made], [4, []]);
  const json = capture();
  assert.equal(await main(['--json'], { out: [], log: json.log, err: () => {}, root }), 0);
  assert.deepEqual(checksOf(JSON.parse(json.out.join('\n'))[0]).map((c) => c.context), [PR_TESTS_CHECK]);
});

test('an old blocking rule on GitHub is named, and --remove deletes it', async () => {
  assert.match((await cli(['--dry-run'], { rulesets: [oldRule] })).out, new RegExp(`${oldRule.name.replaceAll('+', '\\+')}: still requires the gate stamp`));
  assert.deepEqual((await cli(['--remove'], { rulesets: [oldRule] })).made, ['/rulesets/5']);
});

test('setup step `ruleset`: the same three cases; an old blocking rule leaves a manual line', async () => {
  const run = async (o = {}) => {
    const made = [];
    const answer = { ...o };
    const exec = (_cmd, [, , method, path], { input } = {}) => {
      const p = path.replace('/repos/acme/demo', '');
      const ok = (v) => ({ status: 0, stdout: JSON.stringify(v), stderr: '' });
      if (method === 'POST') { made.push(JSON.parse(input)); return ok({ id: 1 }); }
      if (p.startsWith('/actions/variables/')) return typeof answer.captain === 'string' ? ok({ value: answer.captain }) : { status: 1, stdout: '', stderr: `gh: x (HTTP ${answer.captain ?? 404})` };
      if (p.startsWith('/rulesets?')) return ok((answer.rulesets ?? []).map(({ id, name }) => ({ id, name })));
      return ok(answer.rulesets.find((r) => p === `/rulesets/${r.id}`));
    };
    const r = await rulesetStep.apply({ root, repo: 'acme/demo', lang: 'en', config: config(), exec, confirm: async () => true });
    return { ...r, made };
  };
  const off = await run();
  assert.equal(off.status, 'done', off.lines.join('\n'));
  assert.deepEqual([checksOf(off.made[0]).map((c) => c.context), off.manual], [[PR_TESTS_CHECK], []]);
  assert.deepEqual(checksOf((await run({ captain: 'true' })).made[0]), [{ context: GATE_CONTEXT }]);
  const unknown = await run({ captain: 403 });
  assert.deepEqual([unknown.status, unknown.made, unknown.manual.length], ['manual', [], 1]);
  assert.match((await run({ rulesets: [oldRule] })).manual.join(), /no change can be merged/);
});

test('files that still write into the main branch: the advice says to update all of Teamwain first, only when the project has them', async () => {
  assert.deepEqual(oldWriters(root), [], 'a new installation has none');
  assert.deepEqual(oldWriters(undefined), []);
  const old = mkdtempSync(join(tmpdir(), 'teamwain-oldwriters-'));
  try {
    assert.deepEqual(oldWriters(old), [], 'a project without the files');
    const put = (f, text) => { mkdirSync(join(old, f, '..'), { recursive: true }); writeFileSync(join(old, f), text); };
    put('.claude/routines/implementator.md', 'first read `.teamwain/map.md`\n');
    assert.deepEqual(oldWriters(old), [], 'nothing writes the map');
    put('.github/workflows/repomap.yml', readFileSync(join(root, '.github', 'workflows', 'repomap.yml'), 'utf8'));
    assert.deepEqual(oldWriters(old), ['.claude/routines/implementator.md'], 'the role decides, not the workflow');
    put('.claude/routines/hodinova.md', 'commit it straight into the default branch\n');
    assert.equal(oldWriters(old).length, 2);
    const doctor = async (dir, o) => (await checkMainLockOnline({ call: github(o).api }, { config: config(), root: dir })).map((f) => f.message).join();
    const NOW = /do not have to wait/;
    for (const o of [{}, { rules: STAMP }]) { const text = await doctor(old, o); assert.match(text, /Ask someone[\s\S]*`teamwain sync`/); assert.doesNotMatch(text, NOW, 'without the PR tests the lock would block everything'); assert.doesNotMatch(await doctor(root, o), /teamwain sync/); }
    put('.github/workflows/pr-tests.yml', readFileSync(join(root, '.github', 'workflows', 'pr-tests.yml'), 'utf8'));
    for (const o of [{}, { rules: STAMP }]) assert.match(await doctor(old, o), NOW);
    assert.doesNotMatch(await doctor(old, { rules: STAMP, captain: 403 }), NOW, 'this one is locked already');
    for (const [dir, has] of [[old, true], [root, false]]) for (const priv of [false, true]) {
      const items = installItems({ repo: 'acme/demo', sessions: 'claude-routines', beginner: true, private: priv }).filter((i) => i.id === 'step-ruleset');
      const rows = await verifyItems(items, { api: github({}).api, repo: 'acme/demo', root: dir, config: config() });
      resetMissing();
      for (const [lang, ask] of [['cs', /poproste někoho/i], ['en', /ask someone/i], ['de', /bitten Sie jemanden/i]]) for (const re of [/`teamwain sync`/, ask]) assert.equal(re.test(checklistBody(rows, lang)), has, `${dir} private=${priv} ${lang}`);
      assert.deepEqual(missingKeys(), []);
    }
  } finally { rmSync(old, { recursive: true, force: true }); }
});
