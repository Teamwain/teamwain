// T95d1 (#925): the shape of the workflow in which a person confirms a built version: what a comment of anybody may start, that nothing here may write contents, and that no text of a person leaves the event file.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parse } from 'yaml';
import { DEFAULT_WORKFLOW_TAP_FILES } from '#core/config/risk-b.mjs';
import { compileTapFiles } from '#core/approval/wf-veto.mjs';
import { MOBILE_RELEASE_WORKFLOWS, MOBILE_REPLY_WORKFLOWS, MOBILE_TRIAL_WORKFLOWS } from '#core/init/workflows.mjs';
import { WATCH_RUN } from '#core/mobile/constants.mjs';
import { OWN_CHECK_PREFIX } from '#core/mobile/gate.mjs';
import { REPLY_MARK } from '#core/mobile/reply.mjs';
import { TRIAL_MARK } from '#core/mobile/trial.mjs';
import { TEMPLATE_DIR, WF_DIR, evalIf, ownEvent, read, runBlocks, stripComments } from './wf-helpers.mjs';
import { TASKS } from '../run-task.mjs';

const [file] = MOBILE_TRIAL_WORKFLOWS;
const load = (path) => { const text = stripComments(read(path)); return { text, doc: parse(text) }; };
const lib = load(join(WF_DIR, `teamwain-lib-${file}`));
const caller = load(join(TEMPLATE_DIR, file));
const { jobs } = lib.doc;
const stepOf = (job) => job.steps.find((s) => s.with?.task === 'mobile-trial');
const BASE = { 'github.ref': 'refs/heads/main', 'github.repository': 'acme/demo', 'inputs.repo': 'acme/demo', 'inputs.default-branch': 'main', ...ownEvent('acme/demo') };
const DONE = { ...BASE, 'github.event_name': 'workflow_run', 'github.event.workflow_run.head_repository.full_name': 'acme/demo', 'github.event.workflow_run.conclusion': 'success',
  'github.event.workflow_run.event': 'workflow_dispatch', 'github.event.workflow_run.path': '.github/workflows/mobile-release-tap.yml', 'needs.look.result': 'success', 'needs.look.outputs.proceed': 'true' };
const COMMENT = { ...BASE, 'github.event_name': 'issue_comment', 'github.event.action': 'created', 'github.event.comment.user.type': 'User', 'github.event.issue.user.login': 'github-actions[bot]',
  'github.event.issue.body': `${TRIAL_MARK} platform=ios -->\nq`, 'needs.check.result': 'success', 'needs.check.outputs.proceed': 'true' };
const started = (ctx) => Object.keys(jobs).filter((id) => evalIf(jobs[id].if.replace(/^\$\{\{\s*|\s*\}\}$/g, ''), ctx));

describe('the trial of a mobile version on a phone', () => {
  test('each event starts its own jobs only; a fork, another repository or another branch start nothing', () => {
    assert.deepEqual([started(DONE), started(COMMENT)], [['look', 'open'], ['check', 'answer']]);
    for (const bad of [{ 'github.event.repository.fork': true }, { 'github.event.repository.full_name': 'evil/demo' }, { 'github.repository': 'evil/demo' }, { 'github.ref': 'refs/heads/other' }]) for (const ctx of [DONE, COMMENT]) assert.deepEqual(started({ ...ctx, ...bad }), [], JSON.stringify(bad));
  });
  test('it opens after a run that answered a release, also a red one, never after a request or a skipped run', () => {
    const reply = { ...DONE, 'github.event.workflow_run.path': '.github/workflows/mobile-release-reply-tap.yml', 'github.event.workflow_run.event': 'issue_comment' };
    for (const ctx of [DONE, reply, { ...DONE, 'github.event.workflow_run.conclusion': 'failure' }]) assert.deepEqual(started(ctx), ['look', 'open']);
    for (const bad of [{ ...reply, 'github.event.workflow_run.event': 'workflow_dispatch' }, { ...reply, 'github.event.workflow_run.conclusion': 'skipped' }, { ...DONE, 'github.event.workflow_run.path': '.github/workflows/mobile-release-request.yml' }, { ...DONE, 'github.event.workflow_run.head_repository.full_name': 'evil/demo' }]) assert.ok(!started(bad).includes('look'));
    // a comment of anybody under a request makes such a finished run: the job with the key waits for the one without it
    for (const bad of [{ 'needs.look.outputs.proceed': 'false' }, { 'needs.look.outputs.proceed': '' }, { 'needs.look.result': 'failure' }, { 'needs.look.result': 'skipped' }]) assert.deepEqual(started({ ...reply, ...bad }), ['look'], JSON.stringify(bad));
    const names = [...MOBILE_REPLY_WORKFLOWS, ...MOBILE_RELEASE_WORKFLOWS].map((f) => load(join(TEMPLATE_DIR, f)).doc.name);
    assert.deepEqual([...caller.doc.on.workflow_run.workflows].sort(), [...new Set(names)].sort(), 'the display names of the release workflows');
    for (const [way, f] of [['reply', MOBILE_REPLY_WORKFLOWS[0]], ['buttons', 'mobile-release-tap.yml']]) assert.equal(WATCH_RUN[way], load(join(TEMPLATE_DIR, f)).doc.name, 'the message about a long build names the right workflow');
  });
  test('a comment anywhere else starts no job; the trial and the release never read the comment of each other', () => {
    for (const bad of [{ 'github.event.issue.user.login': 'stranger' }, { 'github.event.issue.body': `${REPLY_MARK} sha=x` }, { 'github.event.comment.user.type': 'Bot' }, { 'github.event.action': 'edited' }]) assert.ok(!started({ ...COMMENT, ...bad }).includes('check'), JSON.stringify(bad));
    for (const bad of [{ 'needs.check.outputs.proceed': 'false' }, { 'needs.check.outputs.proceed': '' }, { 'needs.check.result': 'failure' }]) assert.ok(!started({ ...COMMENT, ...bad }).includes('answer'), JSON.stringify(bad));
    const release = parse(read(join(WF_DIR, `teamwain-lib-${MOBILE_REPLY_WORKFLOWS[0]}`))).jobs.check.if;
    assert.ok(release.includes(REPLY_MARK) && !TRIAL_MARK.includes(REPLY_MARK) && !REPLY_MARK.includes(TRIAL_MARK));
  });
  test('no job may write contents or start a workflow; the jobs a stranger can start read only and have no secret; the key is only where it is checked', () => {
    for (const p of [caller.doc.jobs.mobile_release, ...Object.values(jobs)].map((j) => j.permissions)) assert.deepEqual([p.contents, p.actions === 'write'], ['read', false]);
    for (const [id, rights] of [['check', { contents: 'read', issues: 'read' }], ['look', { contents: 'read', issues: 'read', statuses: 'read' }]]) {
      const { permissions, environment } = jobs[id];
      assert.deepEqual([permissions, environment, stepOf(jobs[id]).env], [rights, undefined, { GH_TOKEN: '${{ github.token }}' }], id);
      assert.doesNotMatch(JSON.stringify(jobs[id]), /secrets\./);
      assert.equal(jobs[id].outputs.proceed, `\${{ steps.${id}.outputs.proceed }}`);
    }
    assert.deepEqual([jobs.answer.needs, jobs.open.needs], ['check', 'look']);
    const keyed = Object.keys(jobs).filter((id) => stepOf(jobs[id]).env.RELEASE_APPROVAL_HMAC_KEY);
    assert.deepEqual(keyed, ['open', 'answer']);
    for (const id of keyed) assert.equal(jobs[id].environment, '${{ inputs.workflows-environment }}', id);
  });
  test('the code is of the default branch, there is no shell, no text of a person leaves the event file, and no comment cancels an answer', () => {
    assert.ok(TASKS['mobile-trial']);
    for (const [id, job] of Object.entries(jobs)) {
      assert.equal(job.steps.length, 3, id);
      assert.deepEqual(job.steps[0].with, { ref: '${{ inputs.default-branch }}', 'persist-credentials': false }, id);
      assert.equal(stepOf(job).with.args, `--${id}`);
    }
    assert.deepEqual(runBlocks(lib.text), []);
    const free = /github\.event\.(?:comment\.body|issue\.title|issue\.body|workflow_run\.(?:display_title|head_branch|head_commit))|toJSON/;
    assert.doesNotMatch(lib.text.split('\n').filter((l) => !/^ {4}if: /.test(l)).join('\n'), free);
    assert.doesNotMatch(caller.text, free);
    assert.deepEqual([caller.doc.concurrency, lib.doc.concurrency, Object.keys(jobs).filter((id) => jobs[id].concurrency)], [undefined, undefined, []]);
  });
  test('the reminder is a step of the morning summary: no schedule of its own, only where the trial is installed, and it never fails the summary', () => {
    assert.deepEqual(Object.keys(caller.doc.on), ['workflow_run', 'issue_comment']);
    const { jobs: { summary } } = parse(read(join(WF_DIR, 'teamwain-lib-night-summary.yml')));
    const step = stepOf(summary);
    assert.deepEqual([step.with.args, step['continue-on-error'], step.env.RELEASE_APPROVAL_HMAC_KEY], ['--remind', true, undefined]);
    assert.ok(step.if.includes(`hashFiles('.github/workflows/${file}') != ''`) && step.if.includes("github.event_name == 'schedule'"));
    assert.equal(summary.permissions.issues, 'write');
  });
  test('its own checks are left out of the next release, and a change of the file is always approved by a person', () => {
    assert.deepEqual(Object.keys(caller.doc.jobs).map((id) => `${id} / `), [OWN_CHECK_PREFIX]);
    assert.ok(compileTapFiles(DEFAULT_WORKFLOW_TAP_FILES).some((re) => re.test(file)));
  });
});
