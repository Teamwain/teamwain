// T80d (#749): the installation speaks to a person - the comment fits the choice made in the wizard, the issue opens with a sentence, and every reader of the body still understands it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrapWorkflow } from '#core/template/bootstrap.mjs';
import { runSetupCi } from '#core/setup/ci.mjs';
import { parseIssueForm } from '#core/setup/issue-form.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { chatTaskOfBody, checkAnswers, EMPTY_RESPONSE, FORM_LABELS, ISSUE_INTRO, ISSUE_TITLE, issueBody, START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { DATE, fakeGithub, noDoctor, project } from '../../../core/setup/__tests__/fake-gh.mjs';
import { wiz } from './helpers.mjs';

const M = wiz('model');
const TOKEN = `${'ghs'}_${'FAKE-INSTALLATION-TOKEN-0123456789'}`; // assembled, so no scanner takes the fixture for a real token
const answersOf = (lang, choice) => checkAnswers(M.buildAnswers({ ...M.initialState(lang), tz: 'Europe/Prague', ai: { choice, window: 'day' } })).answers;
/** The body as it was before T80d: the fields only. */
const oldBody = (answers) => Object.entries(FORM_LABELS).map(([k, label]) => `### ${label}\n\n${answers[k] ?? EMPTY_RESPONSE}\n`).join('\n');

/** The project as the template repository makes it: the caller of the PR tests is there (the lock of the main branch requires that check, T88d). */
function fromTemplate() {
  const dir = project();
  mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
  const caller = readFileSync(new URL('../../../templates/workflows/pr-tests.yml', import.meta.url), 'utf8');
  writeFileSync(join(dir, '.github', 'workflows', 'pr-tests.yml'), caller.replaceAll('__DEFAULT_BRANCH__', 'main'));
  return dir;
}

async function summaryOf(body) {
  const f = fakeGithub({ users: { acme: 11 }, issues: [{ number: 1, state: 'open', title: ISSUE_TITLE, author_association: 'OWNER', body, labels: [] }], forbidden: [/\/rulesets$/] });
  const r = await runSetupCi({ issue: 1, dir: fromTemplate(), env: { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'acme/demo' }, exec: f.exec, doctor: noDoctor, date: DATE });
  assert.equal(r.code, 0, r.lines.join('\n'));
  return r.summary;
}

test('chat-task: the comment points at the button of the wizard and never at a Routine, a token or the Dispatcher secret', async () => {
  for (const lang of LANGUAGES) {
    const s = await summaryOf(issueBody(answersOf(lang, 'claude')));
    assert.ok(s.includes(t('setup.ci.human.chatTask', {}, lang)), lang);
    assert.doesNotMatch(s, /token|routine|TEAMWAIN_DISPATCH_ENV/i, lang);
  }
});

test('routines-api and a form without the mode: the comment keeps the Routine instructions', async () => {
  const api = answersOf('cs', 'api');
  for (const answers of [{ ...api, aiMode: 'routines-api' }, { ...api, aiMode: undefined }]) {
    const s = await summaryOf(issueBody(answers));
    assert.match(s, /TEAMWAIN_DISPATCH_ENV/);
    assert.match(s, /Routine/);
    assert.ok(!s.includes(t('setup.ci.human.chatTask', {}, 'cs')));
  }
});

test('the new body reads like the old one: same answers, no error, no warning, chatTaskOfBody agrees; CRLF too', () => {
  for (const lang of LANGUAGES) for (const choice of ['claude', 'api']) {
    const answers = answersOf(lang, choice);
    for (const body of [issueBody(answers), issueBody(answers).replaceAll('\n', '\r\n')]) {
      assert.deepEqual(parseIssueForm(body), parseIssueForm(oldBody(answers)), `${lang} ${choice}`);
      assert.deepEqual(parseIssueForm(body).warnings, []);
      assert.equal(chatTaskOfBody(body), chatTaskOfBody(oldBody(answers)));
    }
  }
});

test('the body opens with the sentence in the project language and folds the fields; the copy of the worker matches the locales', () => {
  for (const lang of LANGUAGES) {
    for (const [k, v] of Object.entries(ISSUE_INTRO[lang])) assert.equal(v, t(`setup.issueIntro.${k}`, {}, lang), `${lang} ${k}`);
    const body = issueBody(answersOf(lang, 'claude'));
    assert.ok(body.startsWith(`### ${ISSUE_INTRO[lang].heading}\n\n${ISSUE_INTRO[lang].text}\n\n<details>`), lang);
    assert.ok(body.trimEnd().endsWith('</details>'), lang);
  }
  assert.ok(issueBody({}).startsWith(`### ${ISSUE_INTRO.en.heading}`), 'no language = English');
});

test('the title still starts the bootstrap workflow of the template', () => {
  const yml = bootstrapWorkflow({ slug: 'teamwain/teamwain', ref: 'v0' });
  const prefix = /startsWith\(github\.event\.issue\.title, '([^']+)'\)/.exec(yml)[1];
  assert.equal(prefix, START_TITLE_PREFIX);
  assert.ok(ISSUE_TITLE.startsWith(prefix));
});
