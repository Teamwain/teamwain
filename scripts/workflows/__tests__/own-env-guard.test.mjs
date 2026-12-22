// T24b (#566): the workflows of THIS repository that read deploy secrets (deploy-worker, e2e-live) take them only from a GitHub environment
// (a repository secret is readable by a workflow pushed on ANY branch) and run only from `main`. Text-based like the other workflow tests.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { jobsOf, read, stripComments, WF_DIR } from './wf-helpers.mjs';

const MAIN_GUARD = /^\s*if:\s*\$\{\{\s*github\.ref == 'refs\/heads\/main'/m;
const SECRET_REF = /\$\{\{\s*secrets\.([A-Z0-9_]+)\s*\}\}/g;
const load = (f) => read(join(WF_DIR, f));
/** Secrets (other than the automatic token) that a text reads. */
const secretsOf = (text) => [...new Set([...stripComments(text).matchAll(SECRET_REF)].map((m) => m[1]))].filter((n) => n !== 'GITHUB_TOKEN');

describe('own deploy workflows: environment + main-only (T24b)', () => {
  test('deploy-worker: the job that reads secrets has environment worker and the main guard', () => {
    const jobs = jobsOf(load('deploy-worker.yml'));
    assert.match(jobs.deploy, /^ {4}environment: worker\s*$/m, 'job deploy declares environment: worker');
    assert.match(jobs.deploy, MAIN_GUARD, 'job deploy runs only for refs/heads/main');
    assert.deepEqual(secretsOf(jobs.deploy).sort(), ['CLOUDFLARE_API_TOKEN', 'GH_APP_CLIENT_SECRET', 'GH_APP_PRIVATE_KEY']);
  });

  test('deploy-worker: a run from another branch fails loudly (guard job) and the guard job touches no secret or environment', () => {
    const jobs = jobsOf(load('deploy-worker.yml'));
    assert.ok(jobs.guard, 'job guard exists');
    assert.match(jobs.guard, /if:\s*\$\{\{\s*github\.ref != 'refs\/heads\/main'/);
    assert.match(jobs.guard, /exit 1/);
    assert.deepEqual(secretsOf(jobs.guard), []);
    assert.doesNotMatch(jobs.guard, /environment:/);
  });

  test('e2e-live: the job has environment e2e and the main guard; only E2E_TOKEN is read', () => {
    const text = load('e2e-live.yml');
    const jobs = jobsOf(text);
    assert.match(jobs.live, /^ {4}environment: e2e\s*$/m, 'job live declares environment: e2e');
    assert.match(jobs.live, MAIN_GUARD, 'job live runs only for refs/heads/main');
    assert.match(jobs.live, /github\.event\.repository\.fork == false/);
    assert.deepEqual(secretsOf(text), ['E2E_TOKEN']);
  });

  test('no job of the two workflows reads a secret outside a job with an environment', () => {
    for (const f of ['deploy-worker.yml', 'e2e-live.yml']) {
      for (const [id, block] of Object.entries(jobsOf(load(f)))) {
        if (secretsOf(block).length) assert.match(block, /^ {4}environment: (worker|e2e)\s*$/m, `${f}: job ${id} reads a secret without an environment`);
      }
    }
  });

  test('the environment names are not mixed up (worker secrets never in e2e and the reverse)', () => {
    assert.doesNotMatch(load('deploy-worker.yml'), /environment: e2e/);
    assert.doesNotMatch(load('e2e-live.yml'), /environment: worker/);
  });
});
