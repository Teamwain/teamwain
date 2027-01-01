// T144 (#1312): the company desk is switched on by the answer of the wizard, only in a private project, and without the answer the installation is the same to the byte. OFFLINE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSync } from '#core/init/sync.mjs';
import { runSetupCi } from '../ci.mjs';
import { formLabel, parseIssueForm } from '../issue-form.mjs';
import { OFFICE_MARK } from '../office-idea.mjs';
import { templateFiles } from '#core/template/build.mjs';
import { DATE, fakeGithub, noDoctor, project } from './fake-gh.mjs';

const { checkAnswers, issueBody } = await import(new URL('../../../worker/src/input.mjs', import.meta.url).href); // a URL: core does not depend on the worker (scripts/coupling)
const ENV = { GH_TOKEN: 'made-up-run-token-0123456789', GITHUB_REPOSITORY: 'acme/demo' }, OFFICE = '.github/workflows/office.yml', ANSWERS = { projectLanguage: 'en', aiMode: 'chat-task' };
const treeOf = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const p = join(e.parentPath, e.name); return [p.slice(dir.length + 1), readFileSync(p, 'utf8')]; }).sort());
const TEMPLATE = [...templateFiles({ lang: 'en' }).files].filter(([p]) => p.startsWith('.github/workflows/')), FILE = TEMPLATE.find(([p]) => p === OFFICE)?.[1].text;
/** The project has the workflows of the template repository; `has` = also the file of the desk (false = an older template). */
async function install(answers, isPrivate = true, has = false) {
  const checked = checkAnswers({ ...ANSWERS, ...answers }); assert.equal(checked.error, undefined);
  const f = fakeGithub({ isPrivate, users: { acme: 11 }, issues: [{ number: 1, state: 'open', title: '[teamwain:start] Install', author_association: 'OWNER', body: issueBody(checked.answers), labels: [] }], forbidden: [/\/rulesets$/] }), dir = project();
  mkdirSync(join(dir, '.github/workflows'), { recursive: true }); for (const [p, f] of TEMPLATE) if (has || p !== OFFICE) writeFileSync(join(dir, p), f.text);
  const r = await runSetupCi({ issue: 1, dir, env: ENV, exec: f.exec, doctor: noDoctor, date: DATE }); assert.equal(r.code, 0, r.lines.join('\n'));
  return { dir, r, config: JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')) };
}

test('the answer is one of two words; nothing else gets through the backend or the installation', () => {
  for (const v of ['true', 'false']) { const { answers } = checkAnswers({ officeActions: v }); assert.equal(answers.officeActions, v); assert.equal(parseIssueForm(issueBody(answers)).officeActions, v === 'true'); }
  for (const v of ['yes', 'TRUE', ' true', '1', true, 1, {}]) assert.equal(checkAnswers({ officeActions: v }).error, 'answers.officeActions', String(v));
  assert.equal(checkAnswers({ office: 'true' }).error, 'answers.office'); assert.equal(parseIssueForm(`### ${formLabel('officeActions', 'cs')}\n\nano`).errors.length, 1); assert.doesNotMatch(issueBody({}), /Company desk/); assert.equal(parseIssueForm(issueBody({})).officeActions, undefined);
});
test('CH22: the template has the file, so the desk is ready at once: the mark, nothing to do for the person or for the AI, and the next sync keeps it', async () => {
  for (const answers of [{}, { officeActions: 'true' }]) {
    const { dir, r } = await install(answers, true, true); assert.ok(r.summary.split('\n').includes(OFFICE_MARK)); assert.doesNotMatch(r.summary, /company desk|issues\/new|office\.actions/i);
    assert.equal(readFileSync(join(dir, OFFICE), 'utf8'), FILE); const m = JSON.parse(readFileSync(join(dir, '.teamwain/manifest.json'), 'utf8')); assert.ok(m.files[OFFICE]); runSync({ dir }); assert.ok(existsSync(join(dir, OFFICE)));
  }
});
test('private, public or not known: what the template carries is recorded like the other workflows, `sync --check` finds nothing about the desk, and only `false` keeps the file out', async () => {
  for (const isPrivate of [true, false]) { const { dir, r } = await install({}, isPrivate, true), files = JSON.parse(readFileSync(join(dir, '.teamwain/manifest.json'), 'utf8')).files; assert.ok(files[OFFICE] && files['.github/workflows/pr-tests.yml'], String(isPrivate)); assert.ok(r.summary.includes(OFFICE_MARK)); assert.ok(!runSync({ dir, check: true, lang: 'en' }).lines.some((l) => l.includes(OFFICE)), String(isPrivate)); }
});
test('an older template without the file: no mark, one link to GitHub with the whole file filled in, no idea for the AI (CH23), and the next sync adds it', async () => {
  const { dir, r, config } = await install({ officeActions: 'true' }); assert.deepEqual(config.office, { actions: true }); assert.ok(!existsSync(join(dir, OFFICE)), 'the installation never writes a workflow'); assert.ok(!r.summary.includes(OFFICE_MARK)); assert.doesNotMatch(r.summary, /teamwain%3Aidea/);
  const link = /https:\/\/github\.com\/acme\/demo\/new\/main\?[^\s)]+/.exec(r.summary)[0], q = new URL(link).searchParams; assert.equal(q.get('filename'), OFFICE); assert.match(q.get('value'), /^name: Company desk\n[^]*TEAMWAIN_DEPLOY_KEY \}\}\n$/); assert.ok(link.length < 6000, 'GitHub refuses very long addresses');
  runSync({ dir }); assert.equal(readFileSync(join(dir, OFFICE), 'utf8'), q.get('value'));
});
test('without the answer, or with "false", every file is the same to the byte and nothing is said about it', async () => {
  const plain = await install({}), off = await install({ officeActions: 'false' }); assert.deepEqual(treeOf(off.dir), treeOf(plain.dir)); assert.equal(plain.config.office, undefined); for (const { r } of [plain, off]) assert.doesNotMatch(r.summary, /company desk/i);
});
test('a public project: installed without it, and it says so', async () => {
  const shown = await install({ officeActions: 'true' }, false), plain = await install({}, false); assert.deepEqual(treeOf(shown.dir), treeOf(plain.dir)); assert.match(shown.r.summary, /company desk was not switched on/);
});
