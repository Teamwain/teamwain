// T95c2 (#924): the shape of the workflows of the mobile release: who may start them, which job may write what, where the key and the one-time code are.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { DEFAULT_WORKFLOW_TAP_FILES } from '#core/config/risk-b.mjs';
import { compileTapFiles } from '#core/approval/wf-veto.mjs';
import { MOBILE_RELEASE_WORKFLOWS } from '#core/init/workflows.mjs';
import { OWN_CHECK_PREFIX } from '#core/mobile/gate.mjs';
import { TASKS } from '../run-task.mjs';
import { REPO, TEMPLATE_DIR, WF_DIR, evalIf, ownEvent, read, runBlocks, stripComments } from './wf-helpers.mjs';

const load = (dir, f) => { const text = stripComments(read(join(dir, f))); return { text, doc: parse(text) }; };
const req = load(WF_DIR, 'teamwain-lib-mobile-release-request.yml');
const tap = load(WF_DIR, 'teamwain-lib-mobile-release-tap.yml');
const callers = MOBILE_RELEASE_WORKFLOWS.map((f) => load(TEMPLATE_DIR, f));
const jobs = { ...req.doc.jobs, ...tap.doc.jobs };
const stepOf = (job) => job.steps.find((s) => s.with?.task === 'mobile-release');
const CTX = { 'github.event_name': 'workflow_dispatch', 'github.ref': 'refs/heads/main', 'github.repository': 'acme/demo', 'inputs.repo': 'acme/demo', 'inputs.default-branch': 'main', ...ownEvent('acme/demo'),
  'needs.tap.result': 'success', 'needs.tap.outputs.approved': 'true', 'needs.tag.result': 'success' };
const runs = (job, over = {}) => evalIf(job.if.replace(/^\$\{\{\s*|\s*\}\}$/g, ''), { ...CTX, ...over });

describe('mobile release workflows', () => {
  test('only by hand: no push, no schedule, no pull request, anywhere', () => {
    for (const c of callers) assert.deepEqual(Object.keys(c.doc.on), ['workflow_dispatch']);
    for (const l of [req, tap]) assert.deepEqual(Object.keys(l.doc.on), ['workflow_call']);
  });
  test('every job refuses a fork, another repository, another branch and another event', () => {
    assert.deepEqual(Object.keys(jobs), ['request', 'tap', 'tag', 'watch']);
    for (const [id, job] of Object.entries(jobs)) {
      assert.equal(runs(job), true, id);
      for (const bad of [{ 'github.event.repository.fork': true }, { 'github.event.repository.full_name': 'evil/demo' }, { 'github.repository': 'evil/demo' }, { 'github.ref': 'refs/heads/other' }, { 'github.event_name': 'pull_request' }, { 'github.event_name': 'push' }]) {
        assert.equal(runs(job, bad), false, `${id}: ${JSON.stringify(bad)}`);
      }
    }
  });
  test('the tag only after an approval, the watching only after the tag', () => {
    for (const bad of [{ 'needs.tap.outputs.approved': 'false' }, { 'needs.tap.outputs.approved': '' }, { 'needs.tap.result': 'failure' }]) assert.equal(runs(jobs.tag, bad), false, JSON.stringify(bad));
    for (const result of ['failure', 'skipped', 'cancelled']) assert.equal(runs(jobs.watch, { 'needs.tag.result': result }), false, result);
    assert.equal(jobs.tag.needs, 'tap');
    assert.deepEqual(jobs.tag.concurrency, { group: '${{ inputs.group-prefix }}mobile-release-tag', 'cancel-in-progress': false }, 'one tag at a time, a started one is never cut off');
    assert.deepEqual(jobs.watch.needs, ['tap', 'tag']);
  });
  test('the smallest rights: contents are written by the job `tag` alone, and it does nothing but the one task', () => {
    assert.deepEqual(req.doc.permissions, {});
    assert.deepEqual(tap.doc.permissions, {});
    assert.deepEqual(Object.fromEntries(Object.entries(jobs).map(([id, j]) => [id, j.permissions])), {
      request: { contents: 'read', checks: 'read', statuses: 'write', actions: 'read', issues: 'read' }, tap: { contents: 'read', checks: 'read', actions: 'read', statuses: 'write', issues: 'read' },
      tag: { contents: 'write', statuses: 'read', issues: 'read' }, watch: { contents: 'read', checks: 'read', statuses: 'read' },
    });
    for (const [id, job] of Object.entries(jobs)) {
      assert.equal(job.steps.length, 3, id);
      assert.deepEqual(job.steps[0].with, { ref: '${{ inputs.default-branch }}', 'persist-credentials': false }, `${id}: the default branch, no credentials kept`);
      assert.equal(stepOf(job).with.args, `--${id}`);
    }
    assert.deepEqual([...runBlocks(req.text), ...runBlocks(tap.text)], [], 'no shell');
    assert.ok(TASKS['mobile-release']);
  });
  test('the approval key only in the steps that check it; the one-time code nowhere; no key of a store or of the build service', () => {
    const keyed = Object.entries(jobs).filter(([, j]) => stepOf(j).env.RELEASE_APPROVAL_HMAC_KEY).map(([id]) => id);
    assert.deepEqual(keyed, ['request', 'tap', 'tag']);
    for (const id of keyed) assert.equal(jobs[id].environment, '${{ inputs.workflows-environment }}', id);
    for (const l of [req, tap]) {
      assert.equal((l.text.match(/secrets\.APPROVAL_HMAC_KEY/g) ?? []).length, l === req ? 1 : 2);
      assert.doesNotMatch(l.text, /nonce|inputs\.version|github\.event\.inputs/);
    }
    const all = [req, tap, ...callers].map((l) => l.text).join('\n');
    assert.deepEqual([...new Set([...all.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]))].sort(), ['APPROVAL_HMAC_KEY', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID', '__APPROVAL_HMAC_SECRET__', '__EVENT_HMAC_SECRET__', '__NOTIFY_BOT_TOKEN_SECRET__', '__NOTIFY_CHAT_ID_SECRET__']);
    assert.match(callers[1].text, /^run-name: .* r=\$\{\{ inputs\.run \}\} /m);
    assert.doesNotMatch(callers[1].text, /inputs\.nonce/);
  });
  test('the job of both callers carries the name the release leaves out of its own checks', () => {
    for (const c of callers) assert.deepEqual(Object.entries(c.doc.jobs).map(([id, j]) => `${j.name ?? id} / `), [OWN_CHECK_PREFIX]);
  });
  test('a change of these workflows is always a tap', () => {
    const tapFiles = compileTapFiles(DEFAULT_WORKFLOW_TAP_FILES);
    for (const f of MOBILE_RELEASE_WORKFLOWS) assert.ok(tapFiles.some((re) => re.test(f)), f);
  });
  test('the code never moves or deletes a tag', () => {
    for (const f of ['core/mobile/create-tag.mjs', 'core/mobile/approval.mjs', 'core/train/cli/mobile-release.mjs', 'core/mobile/question.mjs']) assert.doesNotMatch(readFileSync(join(REPO, f), 'utf8'), /'(?:PATCH|PUT|DELETE)'|force:/, f);
  });
});
