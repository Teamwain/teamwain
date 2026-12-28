// T144 (#1312): the company desk is switched on by the answer of the wizard, only in a private project, and without the answer the installation is the same to the byte. OFFLINE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSync } from '#core/init/sync.mjs';
import { runSetupCi } from '../ci.mjs';
import { formLabel, parseIssueForm } from '../issue-form.mjs';
import { officeIdea } from '../office-idea.mjs';
import { DATE, fakeGithub, noDoctor, project } from './fake-gh.mjs';

const { checkAnswers, issueBody } = await import(new URL('../../../worker/src/input.mjs', import.meta.url).href); // a URL: core does not depend on the worker (scripts/coupling)
const ENV = { GH_TOKEN: 'made-up-run-token-0123456789', GITHUB_REPOSITORY: 'acme/demo' }, OFFICE = '.github/workflows/office.yml', ANSWERS = { projectLanguage: 'en', aiMode: 'chat-task' };
const treeOf = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const p = join(e.parentPath, e.name); return [p.slice(dir.length + 1), readFileSync(p, 'utf8')]; }).sort());
async function install(answers, isPrivate = true) {
  const checked = checkAnswers({ ...ANSWERS, ...answers }); assert.equal(checked.error, undefined);
  const f = fakeGithub({ isPrivate, users: { acme: 11 }, issues: [{ number: 1, state: 'open', title: '[teamwain:start] Install', author_association: 'OWNER', body: issueBody(checked.answers), labels: [] }], forbidden: [/\/rulesets$/] }), dir = project();
  const r = await runSetupCi({ issue: 1, dir, env: ENV, exec: f.exec, doctor: noDoctor, date: DATE }); assert.equal(r.code, 0, r.lines.join('\n'));
  return { dir, r, config: JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')) };
}

test('the answer is one of two words; nothing else gets through the backend or the installation', () => {
  for (const v of ['true', 'false']) { const { answers } = checkAnswers({ officeActions: v }); assert.equal(answers.officeActions, v); assert.equal(parseIssueForm(issueBody(answers)).officeActions, v === 'true'); }
  for (const v of ['yes', 'TRUE', ' true', '1', true, 1, {}]) assert.equal(checkAnswers({ officeActions: v }).error, 'answers.officeActions', String(v));
  assert.equal(checkAnswers({ office: 'true' }).error, 'answers.office'); assert.equal(parseIssueForm(`### ${formLabel('officeActions', 'cs')}\n\nano`).errors.length, 1); assert.doesNotMatch(issueBody({}), /Company desk/); assert.equal(parseIssueForm(issueBody({})).officeActions, undefined);
});
test('"true" in a private project: the setting is there, the person gets one link, and the next sync adds the workflow', async () => {
  const { dir, r, config } = await install({ officeActions: 'true' }); assert.deepEqual(config.office, { actions: true }); assert.ok(!existsSync(join(dir, OFFICE)), 'the installation never writes a workflow');
  const { url, title, body } = officeIdea({ repo: 'acme/demo', lang: 'en' }); assert.ok(r.summary.includes(url)); const q = new URL(url).searchParams; assert.deepEqual([q.get('labels'), q.get('title'), q.get('body')], ['teamwain:idea', title, body]); assert.match(body, /`office\.actions` to `true`[^]*`teamwain sync`/); assert.doesNotMatch(url, /[()\s]/, 'whole in a link');
  runSync({ dir }); assert.match(readFileSync(join(dir, OFFICE), 'utf8'), /teamwain-lib-office\.yml@/);
});
test('without the answer, or with "false", every file is the same to the byte and nothing is said about it', async () => {
  const plain = await install({}), off = await install({ officeActions: 'false' }); assert.deepEqual(treeOf(off.dir), treeOf(plain.dir)); assert.equal(plain.config.office, undefined); for (const { r } of [plain, off]) assert.doesNotMatch(r.summary, /company desk/i);
});
test('a public project: installed without it, and it says so', async () => {
  const shown = await install({ officeActions: 'true' }, false), plain = await install({}, false); assert.deepEqual(treeOf(shown.dir), treeOf(plain.dir)); assert.match(shown.r.summary, /company desk was not switched on/);
});
