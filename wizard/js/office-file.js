// wizard/js/office-file.js — CH22, CH23: can this project start the company desk by itself? A project of today has the file `office.yml` from the start and says so in the comment of its installation. An older one does not have it:
// a request would wait there for ever, so the card (office.js) shows the shortest way: a page of GitHub with the file filled in, which the person only saves. Our access is for issues only, so the page can neither look for the file nor write it.
// Pure, but for `able`, which reads through the lent access. The same file runs in the browser (window.WizardOfficeFile) and in the tests (CommonJS), which compare the file and the mark with core/.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./change.js'), require('./plan-text.js'));
  else root.WizardOfficeFile = factory(root.WizardChange, root.WizardPlanText);
})(typeof self !== 'undefined' ? self : this, function (CH, PT) {
  'use strict';

  /** OFFICE_MARK of core/setup/office-idea.mjs. */
  const MARK = '<!-- teamwain-office-ready v1 -->', PATH = '.github/workflows/office.yml', FIRST = 100, STARTS = 5;
  /** What stands on the buttons of GitHub; never translated. */
  const THERE = { save: 'Commit changes', propose: 'Propose changes' };
  /** The file as a private project of the wizard has it (templates/workflows/office.yml), with the exact version this wizard came with (package.json, a test compares them): nobody here knows the version of the project, and the tag `v0` stays on 0.3.2, which has no such file. `\x23` = the sign in front of a number, which would look like a colour written by hand. */
  const TEXT = [
    'name: Company desk',
    '',
    '# Caller of the teamwain reusable workflow `teamwain-lib-office.yml` (T132, \x231288). Installed only with `office.actions: true` in teamwain.config.json. Works only in a PRIVATE project.',
    '# By hand (Actions -> Company desk -> Run workflow) or by the label `teamwain:office` on a task with the lines `what:`, `admin:`, ... It first writes a plan into the task; only the answer "yes" of a person who may approve carries exactly that plan out.',
    '# The keys: TEAMWAIN_CLOUDFLARE_SETUP (delete it when it is done) and, for an app, TEAMWAIN_DEPLOY_KEY. Both are secrets of this project; a missing one is asked for in the task, with a link.',
    '# What people write is read from the event file by the script, so nothing of it stands in this file. No `concurrency` here: a comment of anybody must never cancel an answer.',
    '',
    'on:',
    '  workflow_dispatch:',
    '    inputs:',
    '      what:',
    '        description: \'What to do\'',
    '        type: choice',
    '        required: true',
    '        options: [\'company desk\', \'app with shared data\', \'renew after a new version\', \'trial of an app\', \'remove a trial\', \'the AI may ask an app\']',
    '      admin:',
    '        description: \'E-mail of the first administrator\'',
    '        type: string',
    '        required: true',
    '      name:',
    '        description: \'App, its trial and the AI: part of the address, for example vacations. To remove a trial: its whole name, for example vacations-zkouska\'',
    '        type: string',
    '        required: false',
    '      switch:',
    '        description: \'The AI may ask an app only: switch it on or off. A plan comes first\'',
    '        type: choice',
    '        required: false',
    '        default: \'off\'',
    '        options: [\'off\', \'on\']',
    '      title:',
    '        description: \'App only: the title people see\'',
    '        type: string',
    '        required: false',
    '      about:',
    '        description: \'App only: what it is for, one sentence\'',
    '        type: string',
    '        required: false',
    '      sensitive:',
    '        description: \'App only: it holds sensitive data\'',
    '        type: boolean',
    '        required: false',
    '        default: false',
    '      account:',
    '        description: \'Number of the Cloudflare account (only when you have more of them)\'',
    '        type: string',
    '        required: false',
    '  issues:',
    '    types: [labeled]',
    '  issue_comment:',
    '    types: [created]',
    '',
    'permissions: {}',
    '',
    'jobs:',
    '  office:',
    '    # a called workflow may not ask for more than this job grants: the union of its jobs. The job that reads a comment and the one with the keys only read the project; the one that opens a change with the number of a new database has no key',
    '    permissions:',
    '      contents: write',
    '      issues: write',
    '      pull-requests: write',
    '    uses: teamwain/teamwain/.github/workflows/teamwain-lib-office.yml@v0.10.1',
    '    with:',
    '      repo: ${{ github.repository }}',
    '      runs-on-light: \'"ubuntu-slim"\'',
    '      runs-on-hosted: \'"ubuntu-24.04"\'',
    '      default-branch: main',
    '    secrets:',
    '      TEAMWAIN_CLOUDFLARE_SETUP: ${{ secrets.TEAMWAIN_CLOUDFLARE_SETUP }}',
    '      TEAMWAIN_DEPLOY_KEY: ${{ secrets.TEAMWAIN_DEPLOY_KEY }}',
    ''
  ].join('\n');
  const fileUrl = (repo) => `https://github.com/${repo}/new/main?${new URLSearchParams({ filename: PATH, value: TEXT })}`;

  const says = (comments) => comments.some((c) => c.user && c.user.login === CH.BOT && c.user.type === 'Bot' && String(c.body || '').split(/\r?\n/).includes(MARK));
  /** Does the installation say that the file is there? `commentsOf(path)` = all comments of an issue. */
  async function able(gh, issues, me, commentsOf) {
    const first = await gh('GET', `${issues}?state=all&sort=created&direction=asc&per_page=${FIRST}`);
    for (const i of first.filter((x) => CH.isStart(x) && PT.isTheirs(x, me)).slice(-STARTS)) if (says(await commentsOf(`${issues}/${i.number}`))) return true;
    return false;
  }

  /** What to do about the missing file. `o`: known = the installation does not have it for sure (else nobody knows why nothing came, and nothing is claimed), tr (escaped), link, button, row, repo, opened = the page of GitHub was opened, more = what stands behind the buttons. */
  const steps = (o) => `<p role="status">${o.tr(o.known ? 'office.file.why' : 'office.file.maybe')}</p><ol class="how"><li>${o.tr('office.file.open')}</li><li>${o.tr('office.file.save', THERE)}</li><li>${o.tr('office.file.propose', THERE)}</li></ol><p class="hint">${o.tr('office.file.there')}</p>`
    + o.row(o.link(fileUrl(o.repo), o.opened ? 'btn' : 'btn main', o.label('office.key.github'), ' data-action="office-file" id="office-file"'), o.button(o.opened ? 'btn main' : 'btn', 'office-file-saved', 'office.file.done'), o.more);

  return { MARK, PATH, TEXT, THERE, fileUrl, says, able, steps };
});
