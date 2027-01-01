// T281 (#1642): the guard of the jobs one part of an app starts (1 job = 1 paid minute at least). It renders the project the wizard makes, sends it the events of one part and counts the jobs that start.
// A new job, or one that lost its condition, goes over the limit and turns this red: add a step to teamwain-lib-after-push.yml, or make the limit a decision (docs/workflows.md).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleProject } from '../../e2e/idle-minutes.mjs';
import { jobsOfEvent, jobsOfPart } from '../push-jobs.mjs';

/** `push`: gate, build, the one small job. With GitHub Pages also `deploy`: it needs the environment and the identity of Pages, which no other job may have, and the preview (its publication, its removal after the merge) deploys the site again: 2 jobs each time. */
export const MAX_JOBS = Object.freeze({ private: { push: 3, pull: 5, part: 9 }, pages: { push: 6, pull: 7, part: 14 } });
const project = sampleProject();
const count = (pages, files = project.files) => jobsOfPart(files, { vars: project.vars, pages });
const all = (part) => Object.values(part).flat();

describe('jobs of one part of an app', () => {
  for (const [kind, max] of Object.entries(MAX_JOBS)) {
    test(`${kind}: a push, a pull request and the whole part are under their limits`, () => {
      const part = count(kind === 'pages');
      assert.ok(part.push.length <= max.push, `a push starts ${part.push.length} jobs, the limit is ${max.push}: ${part.push.join(', ')}`);
      assert.ok(part.pull.length <= max.pull, `a pull request starts ${part.pull.length} jobs, the limit is ${max.pull}: ${part.pull.join(', ')}`);
      assert.ok(all(part).length <= max.part, `one part starts ${all(part).length} jobs, the limit is ${max.part}`);
    });
  }
  test('a private project: the gate, the build and exactly one more job; closing the merged pull request starts nothing', () => {
    const part = count(false);
    assert.deepEqual(part.push.sort(), ['deploy-pages.yml: after / after', 'deploy-pages.yml: build', 'master-health.yml: health / gate']);
    assert.deepEqual(part.merge, []);
    assert.deepEqual(part.task, ['ack.yml: ack / ack'], 'only the label the workflow answers');
  });
  test('with Pages the deploys started by hand count: one for the preview, one for the site without it', () => {
    const part = count(true);
    for (const step of ['pull', 'push']) assert.deepEqual(part[step].filter((j) => j.endsWith('(by hand)')), ['deploy-pages.yml: build (by hand)', 'deploy-pages.yml: deploy (by hand)'], step);
    assert.ok(!all(count(false)).some((j) => j.endsWith('(by hand)')));
  });
  test('the cleanup of a preview starts for a pull request closed without a merge or merged elsewhere, never for a merge into the default branch', () => {
    const starts = (over) => jobsOfEvent(project.files, { name: 'pull_request', event: { action: 'closed', pull_request: { number: 7, state: 'closed', merged: true, base: { ref: 'main' }, head: { sha: 'a', ref: 'work', repo: { full_name: 'acme/demo' } }, user: { login: 'jana', type: 'User' }, labels: [], ...over } } }, { vars: project.vars, pages: true }).includes('pr-preview-cleanup.yml: cleanup');
    assert.deepEqual([starts({}), starts({ merged: false }), starts({ base: { ref: 'other' } })], [false, true, true]);
  });
  test('mutation: one more workflow started by a push, or a small task with its own trigger again, goes over the limit', () => {
    const extra = 'name: Extra\non:\n  push:\n    branches: [main]\njobs:\n  a:\n    runs-on: ubuntu-slim\n    steps: []\n';
    assert.equal(count(false, { ...project.files, 'extra.yml': extra }).push.length, MAX_JOBS.private.push + 1);
    const own = project.files['repomap.yml'].replace(/^on:\n/m, 'on:\n  push:\n    branches: [main]\n');
    assert.notEqual(own, project.files['repomap.yml']);
    assert.equal(count(false, { ...project.files, 'repomap.yml': own }).push.length, MAX_JOBS.private.push + 1);
  });
});
