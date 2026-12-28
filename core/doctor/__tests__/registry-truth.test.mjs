// T88v (#1083): the rotation registry, worker/README.md and SECURITY.md say where the keys really are. A key described as a repository secret would be pasted where a workflow of any branch can read it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { workflowSecretNames } from '../checks-secrets.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const WORKFLOWS = '.github/workflows';

/** Every wording that sends a key among the repository secrets, not only the one used last time. */
const REPO_SECRET = /\brepo(?:sitory)? secrets?\b|\bsecrets? of (?:(?:the|this|your) repo(?:sitory)?|tovarna-dev)\b/i;

/** `[secret, environment]` of every job that reads a secret; environment = null when the job has none. */
function jobSecrets() {
  const found = [];
  for (const file of readdirSync(join(ROOT, WORKFLOWS)).filter((f) => /\.ya?ml$/.test(f))) {
    for (const job of Object.values(parse(read(WORKFLOWS, file)).jobs)) {
      const environment = job.environment?.name ?? job.environment ?? null;
      for (const name of workflowSecretNames({ [file]: JSON.stringify(job) })) found.push([name, environment]);
    }
  }
  return found;
}
/** Only the jobs with a fixed environment, not one that the project names by an input. */
const fixedSecrets = () => jobSecrets().filter(([, env]) => env && !env.includes('${{'));
const registry = () => JSON.parse(read('teamwain.secret-rotation.json')).secrets;

test('every wording of a repository secret is recognised', () => {
  for (const text of ['repo secret', 'Repo secrets', 'repository secret', 'repository secrets', 'secret of the repository', 'secrets of the repository', 'Secret of tovarna-dev']) assert.match(text, REPO_SECRET);
  assert.doesNotMatch('secret of the environment worker', REPO_SECRET);
});

test('the registry names the environment that the workflow really reads the secret from, never the repository', () => {
  const used = fixedSecrets();
  for (const [secret, environment] of [['CLOUDFLARE_API_TOKEN', 'worker'], ['E2E_TOKEN', 'e2e']]) assert.ok(used.some(([name, env]) => name === secret && env === environment), secret);
  for (const [name, env] of used) {
    const entry = registry().find((s) => s.name === name);
    assert.ok(entry, `${name} is not in the registry`);
    assert.match(entry.provider, new RegExp(`\\bsecret of the environment ${env}\\b`), name);
    assert.doesNotMatch(`${entry.provider} ${entry.notes}`, REPO_SECRET, name);
  }
});

test('a secret that is read only in environments does not link to the repository secrets', () => {
  const jobs = jobSecrets();
  const onlyEnv = registry().filter((s) => jobs.some(([name]) => name === s.name) && jobs.every(([name, env]) => name !== s.name || env));
  for (const name of ['EVENT_HMAC', 'TEAMWAIN_DISPATCH_ENV']) assert.ok(onlyEnv.some((s) => s.name === name), name);
  for (const s of onlyEnv) {
    assert.doesNotMatch(s.rotateAt, /\/settings\/secrets\/actions/, s.name);
    assert.doesNotMatch(s.provider, REPO_SECRET, s.name);
  }
});

test('worker/README.md sends the secrets of the wizard to the environment `worker`', () => {
  const text = read('worker', 'README.md');
  // allowed: the warning itself, and the secret that the person saves in a project of their own
  assert.doesNotMatch(text.replaceAll('never a repository secret', '').replaceAll('repository secret `TEAMWAIN_DISPATCH_ENV`', ''), REPO_SECRET);
  for (const [name] of fixedSecrets().filter(([, env]) => env === 'worker')) {
    assert.match(text.split('\n').find((l) => l.includes(`\`${name}\``)) ?? '', /environment `worker`/, name);
  }
});

test('SECURITY.md does not promise a second factor that only the settings of Cloudflare hold', () => {
  const text = read('SECURITY.md');
  assert.doesNotMatch(text, /Cloudflare Access with a second factor/);
  assert.match(text, /second factor depends only on the settings of the operator at Cloudflare: the program does not check it/);
});
