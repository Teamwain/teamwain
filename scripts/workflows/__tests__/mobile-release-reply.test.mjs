// T95c4 (#936): the shape of the workflow that takes the answer "yes" from an issue: what a comment of anybody may start, where the key and the rights to write are, and that no text of a person leaves the event file.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parse } from 'yaml';
import { DEFAULT_WORKFLOW_TAP_FILES } from '#core/config/risk-b.mjs';
import { compileTapFiles } from '#core/approval/wf-veto.mjs';
import { MOBILE_REPLY_WORKFLOWS } from '#core/init/workflows.mjs';
import { OWN_CHECK_PREFIX } from '#core/mobile/gate.mjs';
import { REPLY_MARK } from '#core/mobile/reply.mjs';
import { TEMPLATE_DIR, WF_DIR, evalIf, ownEvent, read, runBlocks, stripComments } from './wf-helpers.mjs';

const [file] = MOBILE_REPLY_WORKFLOWS;
const load = (path) => { const text = stripComments(read(path)); return { text, doc: parse(text) }; };
const lib = load(join(WF_DIR, `teamwain-lib-${file}`));
const caller = load(join(TEMPLATE_DIR, file));
const { jobs } = lib.doc;
const stepOf = (job) => job.steps.find((s) => s.with?.task === 'mobile-release');
const BASE = { 'github.ref': 'refs/heads/main', 'github.repository': 'acme/demo', 'inputs.repo': 'acme/demo', 'inputs.default-branch': 'main', ...ownEvent('acme/demo') };
const HAND = { ...BASE, 'github.event_name': 'workflow_dispatch' };
const COMMENT = { ...BASE, 'github.event_name': 'issue_comment', 'github.event.action': 'created', 'github.event.comment.user.type': 'User', 'github.event.issue.state': 'open',
  'github.event.issue.user.login': 'github-actions[bot]', 'github.event.issue.body': `${REPLY_MARK} sha=x run=1 -->\nq`,
  'needs.check.result': 'success', 'needs.check.outputs.proceed': 'true', 'needs.answer.result': 'success', 'needs.answer.outputs.approved': 'true', 'needs.tag.result': 'success' };
const runs = (id, ctx) => evalIf(jobs[id].if.replace(/^\$\{\{\s*|\s*\}\}$/g, ''), ctx);
const ANSWERING = ['check', 'answer', 'tag', 'watch'];

describe('mobile release by an answer in an issue', () => {
  test('triggers: by hand and a new comment only; an edit starts nothing', () => {
    assert.deepEqual(caller.doc.on.issue_comment, { types: ['created'] });
    assert.deepEqual(Object.keys(caller.doc.on), ['workflow_dispatch', 'issue_comment']);
    assert.deepEqual(Object.keys(lib.doc.on), ['workflow_call']);
  });
  test('the request only by hand, the answer only by a comment; a fork, another repository or another branch start nothing', () => {
    assert.deepEqual(Object.keys(jobs), ['request', ...ANSWERING]);
    assert.equal(runs('request', HAND), true);
    assert.equal(runs('request', { ...HAND, 'github.event_name': 'issue_comment' }), false);
    for (const id of ANSWERING) { assert.equal(runs(id, COMMENT), true, id); assert.equal(runs(id, { ...COMMENT, 'github.event_name': 'workflow_dispatch' }), false, id); }
    for (const bad of [{ 'github.event.repository.fork': true }, { 'github.event.repository.full_name': 'evil/demo' }, { 'github.repository': 'evil/demo' }, { 'github.ref': 'refs/heads/other' }]) {
      assert.equal(runs('request', { ...HAND, ...bad }), false);
      for (const id of ANSWERING) assert.equal(runs(id, { ...COMMENT, ...bad }), false, `${id}: ${JSON.stringify(bad)}`);
    }
  });
  test('a comment anywhere else starts no job at all', () => {
    for (const bad of [{ 'github.event.issue.user.login': 'stranger' }, { 'github.event.issue.body': 'hello' }, { 'github.event.comment.user.type': 'Bot' }, { 'github.event.action': 'edited' }]) assert.equal(runs('check', { ...COMMENT, ...bad }), false, JSON.stringify(bad));
  });
  test('the job a stranger can start reads only and has no secret and no environment; every other job waits for it', () => {
    const { permissions, environment, needs } = jobs.check;
    assert.deepEqual([permissions, environment, needs], [{ contents: 'read', issues: 'read' }, undefined, undefined]);
    assert.deepEqual(stepOf(jobs.check).env, { GH_TOKEN: '${{ github.token }}' });
    assert.doesNotMatch(JSON.stringify(jobs.check), /secrets\./);
    assert.deepEqual([jobs.answer.needs, jobs.tag.needs, jobs.watch.needs], ['check', 'answer', ['answer', 'tag']]);
    for (const bad of [{ 'needs.check.outputs.proceed': 'false' }, { 'needs.check.outputs.proceed': '' }, { 'needs.check.result': 'failure' }]) assert.equal(runs('answer', { ...COMMENT, ...bad }), false, JSON.stringify(bad));
    for (const bad of [{ 'needs.answer.outputs.approved': 'false' }, { 'needs.answer.outputs.approved': '' }, { 'needs.answer.result': 'failure' }]) assert.equal(runs('tag', { ...COMMENT, ...bad }), false, JSON.stringify(bad));
    for (const result of ['failure', 'skipped', 'cancelled']) assert.equal(runs('watch', { ...COMMENT, 'needs.tag.result': result }), false, result);
  });
  test('the smallest rights: contents are written by the job `tag` alone; the key is only where it is checked', () => {
    assert.deepEqual([caller.doc.permissions, lib.doc.permissions], [{}, {}]);
    assert.deepEqual(Object.entries(jobs).filter(([, j]) => j.permissions.contents === 'write').map(([id]) => id), ['tag']);
    const keyed = Object.entries(jobs).filter(([, j]) => stepOf(j).env.RELEASE_APPROVAL_HMAC_KEY).map(([id]) => id);
    assert.deepEqual(keyed, ['request', 'answer', 'tag']);
    for (const id of keyed) assert.equal(jobs[id].environment, '${{ inputs.workflows-environment }}', id);
    assert.equal((lib.text.match(/secrets\.APPROVAL_HMAC_KEY/g) ?? []).length, 3);
    assert.deepEqual(jobs.tag.concurrency, { group: '${{ inputs.group-prefix }}mobile-release-tag', 'cancel-in-progress': false }, 'the same queue as after a tap');
  });
  test('the code is always of the default branch, there is no shell, and no text of a person leaves the event file', () => {
    for (const [id, job] of Object.entries(jobs)) {
      assert.equal(job.steps.length, 3, id);
      assert.deepEqual(job.steps[0].with, { ref: '${{ inputs.default-branch }}', 'persist-credentials': false }, id);
      assert.equal(stepOf(job).with.args, `--${id}`);
    }
    assert.deepEqual(runBlocks(lib.text), []);
    const free = /github\.event\.(?:comment\.body|issue\.title|issue\.body)|inputs\.version|toJSON/;
    assert.doesNotMatch(lib.text.split('\n').filter((l) => !/^ {4}if: /.test(l)).join('\n'), free);
    assert.doesNotMatch(jobs.check.if, /comment\.body|issue\.title/);
    assert.doesNotMatch(caller.text, free);
    assert.match(caller.text, /^run-name: .*\(c=\{1\}\)', github\.event\.issue\.number, github\.event\.comment\.id\)/m, 'a later answer finds the run by it');
  });
  test('no comment can cancel an answer: the caller and the jobs that read or approve have no `concurrency`, nothing cancels a started run', () => {
    assert.equal(caller.doc.concurrency, undefined);
    for (const job of Object.values(caller.doc.jobs)) assert.equal(job.concurrency, undefined);
    assert.equal(lib.doc.concurrency, undefined);
    assert.deepEqual(Object.keys(jobs).filter((id) => jobs[id].concurrency), ['request', 'tag']);
    for (const id of ['request', 'tag']) assert.equal(jobs[id].concurrency['cancel-in-progress'], false, id);
  });
  test('its own checks are left out of the next release, and a change of the file is always approved by a person', () => {
    assert.deepEqual(Object.keys(caller.doc.jobs).map((id) => `${id} / `), [OWN_CHECK_PREFIX]);
    assert.ok(compileTapFiles(DEFAULT_WORKFLOW_TAP_FILES).some((re) => re.test(file)));
  });
});
