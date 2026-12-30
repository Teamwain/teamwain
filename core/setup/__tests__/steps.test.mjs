// T6b (#182): `teamwain setup` GitHub steps — OFFLINE tests with a fake `gh` / `git` (core/setup/__tests__/fake-gh.mjs). No call leaves the process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSetup } from '../run.mjs';
import { STEPS } from '../steps/index.mjs';
import { wantedEnvironments } from '../steps/environments.mjs';
import { wantedSecrets } from '../steps/secret-names.mjs';
import { privateActionsWarning, runsPerMonth } from '../steps/preflight.mjs';
import { checkSetupSecretsOnline } from '../../doctor/checks-setup-secrets.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { notifyChannels } from '#core/init/init.mjs';
import { ANSWERS, DATE, GATE_CONTEXT, SECRET, fakeGithub, noDoctor, project } from './fake-gh.mjs';

const gh = (fake, extra = {}) => ({ exec: fake.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE, ...extra });
const run = (dir, fake, o = {}) => runSetup({ raw: { ...ANSWERS, ...(o.raw ?? {}) }, dir, skipRepoCheck: true, doctor: o.doctor ?? noDoctor, env: {}, github: gh(fake, o.github) });
const cfgOf = (dir) => JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
const label = (c) => `${c.cmd} ${c.args.join(' ')}`;

test('order of the steps: labels, environments, ruleset, secrets, files (commit, push, draft PR), doctor, trial issue', async () => {
  const dir = project();
  const f = fakeGithub();
  const r = await run(dir, f);
  assert.equal(r.code, 0, r.lines.join('\n'));
  const w = f.writes().map(label);
  const at = (re) => w.findIndex((l) => re.test(l));
  const order = [at(/api -X POST \/repos\/acme\/demo\/labels/), at(/api -X PUT \/repos\/acme\/demo\/environments/), at(/api -X POST \/repos\/acme\/demo\/rulesets/), at(/secret set/), at(/git switch -c teamwain\/setup-2026-12-10/), at(/git push -u origin refs\/heads\/teamwain\/setup-2026-12-10:refs\/heads\/teamwain\/setup-2026-12-10$/), at(/api -X POST \/repos\/acme\/demo\/pulls/), at(/api -X POST \/repos\/acme\/demo\/issues/)];
  assert.ok(order.every((i) => i >= 0), `every write happened: ${JSON.stringify(order)}\n${w.join('\n')}`);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), `in the order of the issue:\n${w.join('\n')}`);
  assert.ok(r.lines.some((l) => l.includes('doctor (online')), 'the online doctor ran after the PR');
  assert.ok(f.st.prs[0].draft === true && f.st.prs[0].base === 'main', 'a DRAFT PR into the default branch');
  assert.ok(f.st.issues[0].labels.includes('prompt') && f.st.issues[0].labels.includes('prompt:navrh') && !f.st.issues[0].labels.includes('prompt:pripraveno'), 'the trial issue is created as `navrh`, not started');
  assert.ok(f.st.labels.includes('prompt:pripraveno') && f.st.labels.includes('needs-changes'));
});

test('init choices of the review: approvers in trust.actors (owner first), channel notify = variable NAMES only, run actions = dispatch actions without a server', async () => {
  const dir = project();
  await run(dir, fakeGithub());
  const c = cfgOf(dir);
  assert.deepEqual(c.trust.actors, ['acme-owner', 'second-user']);
  const ch = notifyChannels()[0];
  assert.equal(c.adapters.notify, ch);
  assert.ok(Object.keys(c.adapterOptions[`notify-${ch}`]).length >= 1 && Object.keys(c.adapterOptions[`notify-${ch}`]).every((k) => /Env$/.test(k)), 'only the *Env options');
  assert.ok(Object.values(c.adapterOptions[`notify-${ch}`]).every((v) => /^[A-Z][A-Z0-9_]*$/.test(v)), 'names, never values');
  assert.equal(c.dispatch.mode, 'actions');
  assert.ok(!('server' in c));
});

test('environments: reviewers = owner + approvers for the deploy environment, the dispatch environment has none', async () => {
  const dir = project();
  const f = fakeGithub();
  await run(dir, f);
  const rev = (name) => f.st.environments[name].protection_rules.find((x) => x.type === 'required_reviewers')?.reviewers.map((x) => x.reviewer.id);
  assert.deepEqual(rev('deploy-command'), [11, 22]);
  assert.equal(rev('teamwain-dispatch'), undefined);
});

test('environments: the new dispatch environment (no reviewers, holds a write token) is limited to the default branch; an existing unlimited one is reported', async () => {
  const f = fakeGithub();
  await run(project(), f);
  const e = f.st.environments['teamwain-dispatch'];
  assert.deepEqual(e.deployment_branch_policy, { protected_branches: false, custom_branch_policies: true });
  assert.deepEqual(e.branches, ['main']);
  assert.deepEqual(f.st.environments['deploy-command'].branches, ['main'], 'T94q: a real deploy refuses an environment that other branches may use');
  const g = fakeGithub({ environments: { 'teamwain-dispatch': { name: 'teamwain-dispatch', deployment_branch_policy: null, protection_rules: [] } } });
  const r = await run(project(), g);
  assert.equal(g.st.environments['teamwain-dispatch'].branches, undefined, 'an existing environment is never changed');
  assert.ok(r.lines.some((l) => l.includes('Deployment branches')), r.lines.join('\n'));
  const h = fakeGithub({ environments: { 'teamwain-dispatch': { name: 'teamwain-dispatch', deployment_branch_policy: { protected_branches: true, custom_branch_policies: false }, protection_rules: [] } } });
  assert.match((await run(project(), h)).lines.join('\n'), /`teamwain-dispatch` accepts every protected branch, not only main/, 'an older one: the checklist counts it as not done, so the step says what to do');
});

test('T94q: an existing approval environment that accepts other branches is reported, never changed; one with chosen branches is not mentioned', async () => {
  const reviewed = (deployment_branch_policy) => ({ 'deploy-command': { name: 'deploy-command', deployment_branch_policy, protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: 11 } }, { type: 'User', reviewer: { id: 22 } }] }] } });
  const lines = async (policy) => { const g = fakeGithub({ environments: reviewed(policy) }); const r = await run(project(), g); assert.equal(g.st.environments['deploy-command'].branches, undefined); return r.lines.join('\n'); };
  assert.match(await lines(null), /`deploy-command`.*Deployment branches/);
  assert.match(await lines({ protected_branches: true, custom_branch_policies: false }), /`deploy-command`.*Deployment branches/);
  assert.doesNotMatch(await lines({ protected_branches: false, custom_branch_policies: true }), /`deploy-command`.*Deployment branches/);
});

test('an existing environment is only ADDED to: reviewers merged, wait timer and branch policy carried over, never a DELETE', async () => {
  const dir = project();
  const f = fakeGithub({ environments: { 'deploy-command': { name: 'deploy-command', deployment_branch_policy: { protected_branches: true, custom_branch_policies: false }, protection_rules: [{ type: 'wait_timer', wait_timer: 5 }, { type: 'required_reviewers', prevent_self_review: true, reviewers: [{ type: 'User', reviewer: { id: 99 } }] }] } } });
  await run(dir, f);
  const put = f.calls.find((c) => c.args.includes('PUT') && c.args.some((a) => a.includes('/environments/deploy-command')));
  const body = JSON.parse(put.input);
  assert.deepEqual(body.reviewers.map((x) => x.id), [99, 11, 22]);
  assert.equal(body.wait_timer, 5);
  assert.equal(body.prevent_self_review, true);
  assert.deepEqual(body.deployment_branch_policy, { protected_branches: true, custom_branch_policies: false });
  assert.ok(!f.calls.some((c) => c.args.includes('DELETE')), 'nothing is deleted');
});

test('secrets: the value is NEVER in an argument, the log, the output or a file; it goes to `gh secret set` through stdin only', async () => {
  const dir = project();
  const f = fakeGithub();
  const r = await run(dir, f);
  const sets = f.calls.filter((c) => c.args[0] === 'secret');
  assert.ok(sets.length >= 4, 'the dispatch, deploy token and channel secrets were offered');
  for (const c of sets) { assert.equal(c.input, SECRET); assert.ok(!c.args.some((a) => String(a).includes(SECRET)), 'not in argv'); assert.ok(c.args.includes('--env') && c.args.includes('--repo')); }
  for (const c of f.calls.filter((x) => x.args[0] !== 'secret')) assert.ok(!JSON.stringify(c).includes(SECRET), `not in ${label(c)}`);
  assert.ok(!r.lines.join('\n').includes(SECRET), 'not in the output');
  for (const rel of ['teamwain.config.json', 'docs/instalace.md']) assert.ok(!readFileSync(join(dir, rel), 'utf8').includes(SECRET), `not in ${rel}`);
  assert.ok(f.calls.every((c) => !c.args.some((a) => String(a).includes('FAKE-GH-LOGIN-TOKEN'))), 'the gh login token is not in any argument');
});

test('secrets: "set later" (empty value) is skipped and listed for the doctor; an existing secret is not overwritten', async () => {
  const dir = project();
  const f = fakeGithub({ secrets: { 'teamwain-dispatch': ['TEAMWAIN_DISPATCH_ENV'] } });
  const r = await run(dir, f, { github: { readSecret: async () => null } });
  assert.equal(f.calls.filter((c) => c.args[0] === 'secret').length, 0);
  const text = r.lines.join('\n');
  assert.ok(text.includes('TEAMWAIN_DISPATCH_ENV already set') && text.includes('TEAMWAIN_DISPATCH_GITHUB_TOKEN skipped (set later)'));
  assert.ok(text.includes('gh secret set TEAMWAIN_DISPATCH_GITHUB_TOKEN --env teamwain-dispatch'), 'the way to set it later is listed, value-free');
});

test('idempotence: the second run changes nothing (no write call at all)', async () => {
  const dir = project();
  const f = fakeGithub();
  const first = await run(dir, f);
  assert.equal(first.code, 0, first.lines.join('\n'));
  const before = f.calls.length;
  const second = await run(dir, f);
  assert.equal(second.code, 0, second.lines.join('\n'));
  const added = f.calls.slice(before).filter((c) => f.writes().includes(c));
  assert.deepEqual(added.map(label), [], 'no write in the second run');
  assert.ok(second.lines.join('\n').includes('Nothing to change'), 'T67: the second run is an adoption run that finds everything in place');
});

test('never a push to the default branch (and never --force); the PR is a draft into it', async () => {
  const dir = project();
  const f = fakeGithub();
  await run(dir, f);
  const pushes = f.calls.filter((c) => c.cmd === 'git' && c.args[0] === 'push');
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0].args, ['push', '-u', 'origin', 'refs/heads/teamwain/setup-2026-12-10:refs/heads/teamwain/setup-2026-12-10']);
  assert.ok(f.calls.every((c) => !c.args.some((a) => a === '--force' || a === '-f' || a === 'main') || c.cmd !== 'git'));
});

test('files: a remote that is not the repository = no push at all', async () => {
  const dir = project();
  const f = fakeGithub({ origin: 'git@github.com:someone/else.git' });
  const r = await run(dir, f);
  assert.equal(r.code, 3);
  assert.ok(!f.calls.some((c) => c.cmd === 'git' && ['push', 'commit', 'switch'].includes(c.args[0])));
  assert.ok(r.lines.join('\n').includes('is not acme/demo'));
});

test('without --yes and without a terminal nothing is written; `gh` not logged in = exit 2 and nothing written', async () => {
  const dir = project();
  const f = fakeGithub();
  const r1 = await run(dir, f, { github: { yes: false, canConfirm: false } });
  assert.equal(r1.code, 2);
  assert.equal(f.calls.length, 0);
  assert.ok(!existsSync(join(dir, 'teamwain.config.json')));
  const g = fakeGithub({ authed: false });
  const r2 = await run(dir, g);
  assert.equal(r2.code, 2);
  assert.ok(r2.lines.join('\n').includes('gh auth login'));
  assert.deepEqual(g.writes(), []);
  assert.ok(!existsSync(join(dir, 'teamwain.config.json')));
});

test('confirmation: a declined write is not made, the others go on', async () => {
  const dir = project();
  const f = fakeGithub();
  const asked = [];
  const r = await run(dir, f, { raw: { projectLanguage: 'cs' }, github: { yes: false, canConfirm: true, confirm: async (q) => { asked.push(q); return !/štítků/.test(q); } } }); // T7q: the Czech wording is pinned under an explicit cs
  assert.ok(asked.length >= 5, 'asked before the writes');
  assert.ok(!f.calls.some((c) => c.args.join(' ').includes('/labels') && !String(c.input).includes('teamwain:setup') && c.args.includes('POST'))); // the checklist label is not a step label
  assert.ok(f.st.prs.length === 1 && f.st.issues.filter((i) => !String(i.body).includes('teamwain-setup-checklist')).length === 1);
  assert.ok(r.lines.join('\n').includes('labels: declined'));
});

test('existing labels and an existing different ruleset are left as they are (reported, never overwritten)', async () => {
  const dir = project();
  const settings = JSON.parse(readFileSync(join(dir, 'deploy', 'ruleset.json'), 'utf8'));
  const f = fakeGithub({ labels: ['Prompt', 'prompt:navrh'], rulesets: [{ id: 7, name: 'main - PR only + gate stamp', target: 'branch', enforcement: 'disabled', conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } }, bypass_actors: [], rules: [] }] });
  const r = await run(dir, f);
  assert.deepEqual(settings.requiredChecks, [GATE_CONTEXT]);
  assert.ok(!f.calls.some((c) => c.args.includes('POST') && c.args.some((a) => a.endsWith('/labels')) && /"name":"(prompt|prompt:navrh)"/i.test(c.input)), 'existing labels (case-insensitive) are not created again');
  assert.ok(!f.calls.some((c) => (c.args.includes('PUT') || c.args.includes('PATCH') || c.args.includes('DELETE')) && c.args.some((a) => a.includes('/rulesets'))));
  assert.ok(r.lines.join('\n').includes('exists and differs'));
  assert.equal(f.st.rulesets[0].enforcement, 'disabled');
});

test('private repository + actions: the minutes warning with the estimate of docs/servery.md; public repository: none', async () => {
  const priv = await run(project(), fakeGithub({ isPrivate: true }), { raw: { projectLanguage: 'cs' } }); // T7q: Czech wording under an explicit cs
  const text = priv.lines.join('\n');
  assert.ok(text.includes('POZOR: soukromý repozitář') && text.includes('2880') && text.includes('5760') && text.includes('vlastní server') && text.includes('delší interval') && text.includes('veřejný repozitář'));
  const pub = await run(project(), fakeGithub({ isPrivate: false }), { raw: { projectLanguage: 'cs' } });
  assert.ok(!pub.lines.join('\n').includes('POZOR: soukromý repozitář'));
  assert.equal(runsPerMonth('*/15 * * * *'), 2880);
  assert.equal(runsPerMonth('*/30 * * * *'), 1440);
  assert.equal(runsPerMonth('0 5 * * *'), null);
  assert.ok(privateActionsWarning('0 5 * * *')[0].includes('docs/servery.md'));
});

test('the names: environments and secrets come from the config (placeholders SET-* are left out)', () => {
  const dir = project();
  const base = { schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['acme-owner'] }, adapters: { deploy: 'command', approve: 'none', notify: 'webhook' }, dispatch: { mode: 'actions' },
    adapterOptions: { 'deploy-command': { deployCommand: ['SET-DEPLOY-PROGRAM'], tokenEnv: 'SET_TOKEN_VARIABLE', tokenSecret: 'DEPLOY_TOKEN', environment: 'SET-ENV' }, 'notify-webhook': { urlEnv: 'NOTIFY_WEBHOOK_URL', format: 'slack' } } };
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(base));
  const c = loadProjectConfig(dir);
  assert.deepEqual(wantedEnvironments(c), [{ name: 'teamwain-dispatch', reviewers: false }]);
  const names = wantedSecrets(c).map((s) => `${s.env}/${s.name}`).sort();
  assert.deepEqual(names, ['factory-secrets/NOTIFY_WEBHOOK_URL', 'teamwain-dispatch/TEAMWAIN_DISPATCH_ENV', 'teamwain-dispatch/TEAMWAIN_DISPATCH_GITHUB_TOKEN']);
});

test('doctor --online: a secret nobody stored yet is a WARNING by name (never an error, never a value)', async () => {
  const dir = project();
  await run(dir, fakeGithub());
  const config = loadProjectConfig(dir);
  const client = (have) => ({ call: async (m, p) => { assert.equal(m, 'GET'); const env = decodeURIComponent(/environments\/([^/]+)\/secrets/.exec(p)[1]); return { secrets: (have[env] ?? []).map((name) => ({ name })) }; } });
  const missing = await checkSetupSecretsOnline(client({ 'teamwain-dispatch': ['TEAMWAIN_DISPATCH_ENV'] }), { config, releaseTrain: null });
  assert.ok(missing.length >= 3 && missing.every((f) => f.level === 'warn' && f.id === 'setup-secrets'));
  assert.ok(missing.some((f) => f.message.includes('TEAMWAIN_DISPATCH_GITHUB_TOKEN')) && !missing.some((f) => f.message.includes('TEAMWAIN_DISPATCH_ENV ')));
  const all = {};
  for (const w of wantedSecrets(config, null)) (all[w.env] ??= []).push(w.name);
  assert.deepEqual(await checkSetupSecretsOnline(client(all), { config, releaseTrain: null }), []);
});

test('files: started on a branch with work of its own = nothing is pushed, the installation PR would carry it; no commit of its own = as before', async () => {
  const dir = project(), f = fakeGithub({ branch: 'feature/orders', ahead: 2 });
  const r = await run(dir, f);
  assert.equal(r.code, 3);
  assert.ok(!f.calls.some((c) => c.cmd === 'git' && ['push', 'commit', 'switch'].includes(c.args[0])));
  assert.match(r.lines.join('\n'), /2 commit\(s\) here are not in origin\/main yet[^]*git switch -c teamwain\/setup-2026-12-10 origin\/main/);
  const h = fakeGithub({ branch: 'feature/orders', ahead: null });
  assert.equal((await run(project(), h)).code, 3);
  assert.ok(h.calls.some((c) => c.cmd === 'git' && c.args[0] === 'fetch') && h.st.prs.length === 0, 'it cannot be told even after a fetch = nothing is pushed');
  const g = fakeGithub({ branch: 'feature/orders', ahead: 0 });
  await run(project(), g);
  assert.equal(g.st.prs.length, 1);
});

test('environments: no branch may use it (an interrupted run, or closed on purpose) = said and never opened; a chosen branch is not mentioned', async () => {
  const limited = (branches) => ({ 'teamwain-dispatch': { name: 'teamwain-dispatch', deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }, protection_rules: [], branches } });
  const f = fakeGithub({ environments: limited([]) });
  const r = await run(project(), f);
  assert.deepEqual(f.st.environments['teamwain-dispatch'].branches, []);
  assert.match(r.lines.join('\n'), /No branch may use the environment `teamwain-dispatch`/);
  const g = fakeGithub({ environments: limited(['release']) });
  const s = await run(project(), g);
  assert.deepEqual(g.st.environments['teamwain-dispatch'].branches, ['release']);
  assert.doesNotMatch(s.lines.join('\n'), /No branch may use/);
});

test('files: changed files beside an open installation PR go into it; from another branch it says that they are not there, never "already open"', async () => {
  const f = fakeGithub({ branch: 'teamwain/setup-2026-12-10' }), step = STEPS.find((s) => s.id === 'files');
  f.st.prs.push({ html_url: 'https://github.com/acme/demo/pull/1', head: 'teamwain/setup-2026-12-10' });
  const go = (dirty) => { f.st.dirty = dirty; f.calls.length = 0; return step.apply({ root: '/x', repo: 'acme/demo', date: DATE, files: ['teamwain.config.json'], lang: 'en', config: { project: { defaultBranch: 'main' } }, exec: f.exec, confirm: async () => true }); };
  assert.equal((await go(false)).status, 'nochange');
  assert.equal((await go(true)).status, 'done');
  assert.deepEqual(f.calls.filter((c) => c.cmd === 'git' && ['switch', 'push'].includes(c.args[0])).map((c) => c.args), [['push', '-u', 'origin', 'refs/heads/teamwain/setup-2026-12-10:refs/heads/teamwain/setup-2026-12-10']]);
  assert.equal(f.st.prs.length, 1);
  f.at('main');
  const r = await go(true);
  assert.equal(r.status, 'failed');
  assert.match(r.manual.join(), /git switch teamwain\/setup-2026-12-10/);
  assert.ok(!f.calls.some((c) => c.args[0] === 'push'));
});
