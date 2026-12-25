// T8c + T8d (#219): `teamwain setup` for a TEAM — organization repos (nightShift.authorAssociations) and GitHub teams as environment reviewers. A fake `gh`: nothing leaves the process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSetup } from '../run.mjs';
import { normalizeAnswers, initCommand, initOptions } from '../answers.mjs';
import { wantedAssociations } from '../steps/team.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from './fake-gh.mjs';

const gh = (fake) => ({ exec: fake.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE });
const run = (dir, fake, raw = {}, extra = {}) => runSetup({ raw: { ...ANSWERS, ...raw }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: gh(fake), ...extra });
const assoc = (dir) => JSON.parse(readFileSync(join(dir, 'deploy/work-queue.json'), 'utf8')).nightShift.authorAssociations;
const rev = (f, name) => f.st.environments[name].protection_rules.find((x) => x.type === 'required_reviewers')?.reviewers.map((x) => `${x.type}:${x.reviewer.id}`);

test('M1: organization repo -> MEMBER is added (OWNER kept), the file goes into the setup PR', async () => {
  const dir = project();
  const f = fakeGithub({ ownerType: 'Organization' });
  const r = await run(dir, f);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(assoc(dir), ['OWNER', 'MEMBER']);
  assert.ok(f.calls.some((c) => c.cmd === 'git' && c.args[0] === 'add' && c.args.includes('deploy/work-queue.json')), 'the changed file is committed');
});

test('M1: COLLABORATOR only when asked', async () => {
  assert.deepEqual(wantedAssociations(false), ['OWNER', 'MEMBER']);
  const dir = project();
  await run(dir, fakeGithub({ ownerType: 'Organization' }), { collaborators: 'ano' });
  assert.deepEqual(assoc(dir), ['OWNER', 'MEMBER', 'COLLABORATOR']);
});

test('M1: a personal repository is unchanged (also with collaborators = ano)', async () => {
  const dir = project();
  const f = fakeGithub({ ownerType: 'User' });
  const r = await run(dir, f, { collaborators: 'ano' });
  assert.equal(r.code, 0);
  assert.deepEqual(assoc(dir), ['OWNER']);
  assert.ok(r.lines.some((l) => l.includes('personal repository')));
});

test('M1: owner type unknown -> fail closed (OWNER only) + a hint', async () => {
  const dir = project();
  const r = await run(dir, fakeGithub({ ownerType: null }));
  assert.deepEqual(assoc(dir), ['OWNER']);
  assert.ok(r.lines.some((l) => /fail closed/.test(l)));
  assert.ok(r.lines.some((l) => /owner type of the repository could not be read/.test(l)), 'the hint is in the manual list');
});

test('M1: idempotent — a second run changes nothing; a declined confirmation changes nothing', async () => {
  const dir = project();
  await run(dir, fakeGithub({ ownerType: 'Organization' }));
  const r2 = await run(dir, fakeGithub({ ownerType: 'Organization' }));
  assert.ok(r2.lines.some((l) => l.includes('already complete')));
  assert.deepEqual(assoc(dir), ['OWNER', 'MEMBER']);
  const d2 = project();
  const f = fakeGithub({ ownerType: 'Organization' });
  await run(d2, f, {}, { github: { ...gh(f), confirm: async (q) => !/nightShift/.test(q) } });
  assert.deepEqual(assoc(d2), ['OWNER']);
});

test('M11: a GitHub team is an environment reviewer (type Team); trust.actors keeps logins only', async () => {
  const dir = project();
  const f = fakeGithub({ ownerType: 'Organization' });
  const r = await run(dir, f, { approvers: 'second-user, acme/platform' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(rev(f, 'deploy-command'), ['User:11', 'User:22', 'Team:33']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')).trust.actors, ['acme-owner', 'second-user']);
});

test('M11: a team that does not exist is an error (the step fails, nothing is created for it)', async () => {
  const f = fakeGithub({ ownerType: 'Organization' });
  const r = await run(project(), f, { approvers: 'acme/ghosts' });
  assert.equal(r.code, 3, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /team acme\/ghosts does not exist/.test(l)));
  assert.equal(f.st.environments['deploy-command'], undefined);
});

test('M11: an existing environment is only added to; a user id equal to the team id does not hide the team', async () => {
  const env = { name: 'deploy-command', deployment_branch_policy: null, protection_rules: [{ type: 'required_reviewers', prevent_self_review: true, reviewers: [{ type: 'User', reviewer: { id: 33 } }] }] };
  const f = fakeGithub({ ownerType: 'Organization', environments: { 'deploy-command': env } });
  await run(project(), f, { approvers: 'acme/platform' });
  assert.deepEqual(rev(f, 'deploy-command'), ['User:33', 'User:11', 'Team:33']);
  const again = await run(project(), f, { approvers: 'acme/platform' });
  assert.ok(again.lines.some((l) => l.includes('deploy-command already complete')), 'idempotent');
});

test('answers: team format, the team must belong to the organization of the repo, init gets logins only', () => {
  assert.deepEqual(normalizeAnswers({ ...ANSWERS, approvers: 'second-user,acme/platform' }).errors, []);
  assert.match(normalizeAnswers({ ...ANSWERS, approvers: 'other/platform' }).errors.join(), /must belong to the organization acme/);
  assert.match(normalizeAnswers({ ...ANSWERS, approvers: 'acme/a/b' }).errors.join(), /logins or teams/);
  const a = normalizeAnswers({ ...ANSWERS, approvers: 'second-user,acme/platform' }).answers;
  assert.deepEqual(initOptions(a, '.').actors, ['second-user']);
  assert.ok(!initCommand(a).includes('platform'));
});

test('dry run (--plan): shows the team step and the team, calls nothing', async () => {
  const f = fakeGithub({ ownerType: 'Organization' });
  const r = await runSetup({ raw: { ...ANSWERS, approvers: 'acme/platform' }, dir: project(), plan: true, github: gh(f) });
  const text = r.lines.join('\n');
  assert.match(text, /team: in a repository of an organization/);
  assert.match(text, /acme\/platform/);
  assert.equal(f.calls.length, 0);
});
