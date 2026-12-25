// T94c2 (#919): in a deploy workflow only the steps that send a message may read EVENT_HMAC. The deploy jobs run commands and code of the project, so the secret in their `env` (or in the `env` of the workflow) would be in its hands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { DEFAULT_SECRET_ENV } from '#core/events/config.mjs';

const DIR = join(import.meta.dirname, '..', '..', '..', '.github', 'workflows');
const DEPLOYS = ['admin-fn', 'command', 'functions', 'hosting', 'new-fn', 'rules'].map((n) => `teamwain-lib-deploy-${n}.yml`);
const load = (file) => parse(readFileSync(join(DIR, file), 'utf8'));
const SECRET = '${{ secrets.EVENT_HMAC }}';
/** The secret by name (both notations), or all secrets at once. */
const READS = /\bsecrets\s*(?:\.\s*EVENT_HMAC\b|\[\s*'EVENT_HMAC'\s*\])|\btoJSON\(\s*secrets\s*\)/i;
const reads = (value) => READS.test(JSON.stringify(value ?? null));

const RUN_TASK = /^teamwain\/teamwain\/actions\/run-task@/;
/** `task args` of the steps that send a message: the only ones that may read the secret. */
const SENDS = new Set(['admin-notify', 'after-run', 'deploy-precheck --notify', 'hosting-notify', 'rules-notify']);
/** What else may run in a job with such a step: checkout, Node, the guard of the branch and the dispatch of the probe. No command of the project. */
const HARMLESS_USES = /^(?:actions\/checkout|teamwain\/teamwain\/actions\/setup)@/;
const GUARD = /^if \[ "\$GITHUB_REPOSITORY" != "\$GUARD_REPO" \] \|\| \[ "\$GITHUB_REF" != "\$GUARD_REF" \]; then\n {2}echo "::error::[^"`]*"\n {2}exit 1\nfi\n$/;
const what = (step) => (RUN_TASK.test(step.uses ?? '') ? [step.with?.task, step.with?.args].filter(Boolean).join(' ') : step.uses ?? 'a shell command');
const sends = (step) => RUN_TASK.test(step.uses ?? '') && SENDS.has(what(step));
const harmless = (step) => sends(step) || HARMLESS_USES.test(step.uses ?? '') || GUARD.test(step.run ?? '') || (RUN_TASK.test(step.uses ?? '') && step.with?.task === 'probe-dispatch');

/** Every place where the secret is within reach of something else than a step that sends a message, with the reason. */
function leaks({ jobs, ...top }) {
  const out = reads(top) ? ['workflow: the secret above the jobs'] : [];
  for (const [id, { steps = [], ...job }] of Object.entries(jobs)) {
    if (reads(job)) out.push(`${id}: the secret in the job, every step sees it`);
    for (const step of steps.filter(reads)) {
      const { [DEFAULT_SECRET_ENV]: own, ...env } = step.env ?? {};
      if (!sends(step)) out.push(`${id}: the secret in a step that sends no message (${what(step)})`);
      else if (own !== SECRET || reads({ ...step, env })) out.push(`${id}: the secret outside of ${DEFAULT_SECRET_ENV}`);
    }
    if (reads({ job, steps })) for (const step of steps.filter((s) => !harmless(s))) out.push(`${id}: a job with the secret runs ${what(step)}`);
  }
  return out;
}

test('the list of deploy workflows with the secret is complete', () => {
  const found = readdirSync(DIR).filter((f) => f.startsWith('teamwain-lib-deploy-') && readFileSync(join(DIR, f), 'utf8').includes('secrets.EVENT_HMAC'));
  assert.deepEqual(found.sort(), DEPLOYS);
});

for (const file of DEPLOYS) {
  test(`${file}: only the steps that send a message read the secret`, () => {
    const wf = load(file);
    assert.deepEqual(leaks(wf), []);
    assert.ok(Object.values(wf.jobs).flatMap((j) => j.steps ?? []).some((s) => s.env?.[DEFAULT_SECRET_ENV] === SECRET), 'a step that sends has it');
  });

  test(`${file}: mutations, the secret within reach of the deploy or of the code of the project is found for that reason`, () => {
    const after = (edit) => { const wf = load(file); edit(wf); return leaks(wf); };
    const secret = { [DEFAULT_SECRET_ENV]: SECRET };
    assert.deepEqual(after((wf) => { wf.env = { ...wf.env, ...secret }; }), ['workflow: the secret above the jobs']);
    for (const value of [SECRET, "${{ secrets['EVENT_HMAC'] }}", '${{ toJSON(secrets) }}']) {
      const inJob = after((wf) => { wf.jobs.deploy.env = { ...wf.jobs.deploy.env, ANY: value }; });
      assert.ok(inJob.includes('deploy: the secret in the job, every step sees it'), `${value}: ${inJob}`);
    }
    const { steps } = load(file).jobs.deploy;
    steps.forEach((step, i) => {
      const inStep = after((wf) => { const s = wf.jobs.deploy.steps[i]; s.env = { ...s.env, ...secret }; });
      assert.ok(inStep.includes(`deploy: the secret in a step that sends no message (${what(step)})`), `step ${i}: ${inStep}`);
    });
    const wf = load(file);
    const [id, job] = Object.entries(wf.jobs).find(([, j]) => reads(j));
    job.steps.push({ run: 'npm run anything' });
    assert.deepEqual(leaks(wf), [`${id}: a job with the secret runs a shell command`]);
  });
}

test('deploy-command: the secret at the step with the command of the project is found because of that step', () => {
  for (const which of ['build', 'deploy', 'smoke', 'rollback']) {
    const wf = load('teamwain-lib-deploy-command.yml');
    const step = wf.jobs.deploy.steps.find((s) => s.with?.args === `--which=${which}`);
    step.env = { ...step.env, [DEFAULT_SECRET_ENV]: SECRET };
    assert.ok(leaks(wf).includes(`deploy: the secret in a step that sends no message (deploy-command --which=${which})`), which);
  }
});
