#!/usr/bin/env node
// scripts/workflows/push-jobs.mjs - T281 (#1642): how many jobs (= started machines, a whole paid minute each at least) one part of an app costs: an approved task, its pull request, the merge.
//   node scripts/workflows/push-jobs.mjs        a table for the project the wizard makes, private without GitHub Pages and with them
// A run that starts another one (`--which=dispatch`: the preview of a pull request, the site without a removed preview) counts with it. The same model as scripts/e2e/idle-minutes.mjs: the callers of a rendered project, followed into the library workflows of THIS checkout, the `if:` of every job evaluated for the event. It counts STARTS, not their length. No network.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { emit } from '#core/protocol/tokens.mjs';
import { DEPLOY_WORKFLOW } from '#adapters/deploy-pages/lib/preview-announce.mjs';

const { sampleProject, startedJobs } = await import(new URL('../e2e/idle-minutes.mjs', import.meta.url).href);

const REPO = 'acme/demo';
const SHA = 'a'.repeat(40);
const repository = { full_name: REPO, fork: false, name: 'demo' };
const person = { login: 'jana', type: 'User' };
const pull = (over) => ({ number: 7, draft: false, merged: false, base: { ref: 'main' }, head: { sha: SHA, ref: 'work', repo: { full_name: REPO } }, user: person, labels: [], ...over });

/** What the jobs answer when everything goes well. `pages` = the site is on GitHub Pages; without it the project is private and gets the app as one file. */
const outputsOf = (pages) => (id, workflow) => {
  if (workflow === 'pr-preview.yml') return { gate: { on: 'true', state: pages ? 'pages' : 'file', lang: 'cs' }, build: { staged: pages ? 'true' : '', pictures: 'true', app: pages ? '' : 'app.html' }, publish: { status: pages ? 'published' : 'pictures' } }[id] ?? {};
  if (id === 'installed') return { on: 'true' }; // callers from before T281
  if (id === 'build') return { on: 'true', web: pages ? 'true' : '', deploy: pages ? 'true' : 'false', app: pages ? '' : 'app.html' };
  if (id === 'deploy') return { page_url: 'https://acme.github.io/demo/' };
  if (id === 'gate') return { on: 'true', red: 'false', chat_task: 'true' };
  if (id === 'cleanup') return { changed: 'true' };
  return {};
};

const TYPES = Object.freeze({ pull_request: ['opened', 'synchronize', 'reopened'] });
/** Does the event start this workflow? */
function startsOn(on, name, event) {
  if (!on || typeof on !== 'object' || !Object.hasOwn(on, name)) return false;
  const t = on[name] ?? {};
  if (event.action && !(t.types ?? TYPES[name] ?? [event.action]).includes(event.action)) return false;
  if (name === 'push' && !t.branches) return !t.tags;
  const base = name === 'push' ? 'main' : event.pull_request?.base.ref;
  return !t.branches || !base || t.branches.includes(base);
}

const WF_DIR = resolve(import.meta.dirname, '..', '..', '.github', 'workflows');
/** Does this started job (`job` or `caller job / job`) start the Pages deploy by hand? Only with Pages: without a published site no such step runs. */
function startsDeploy(doc, name) {
  const [id, inner] = name.split(' / ');
  const called = /\/([\w.-]+\.ya?ml)@/.exec(doc.jobs[id].uses ?? '')?.[1];
  const job = called ? parse(readFileSync(join(WF_DIR, called), 'utf8')).jobs[inner] : doc.jobs[id];
  return (job.steps ?? []).some((s) => String(s.with?.args ?? '').includes('--which=dispatch'));
}

/** The jobs one event starts, incl. the deploys they start by hand and the workflows that wait for the end of a started one: `['file: job', …]`. */
export function jobsOfEvent(files, { name, event }, { vars = {}, pages = false } = {}) {
  const docs = Object.entries(files).map(([file, text]) => [file, parse(text)]);
  const base = { repository: REPO, ref: 'refs/heads/main', ref_name: 'main', sha: SHA, actor: 'jana' };
  const outputs = outputsOf(pages);
  const deploy = docs.find(([file]) => file === DEPLOY_WORKFLOW)?.[1];
  const run = (file, doc, github, follow = true) => {
    const jobs = startedJobs(doc, { github: { ...base, ...github }, vars, outputs, name: file });
    const more = follow && pages && deploy ? jobs.filter((j) => startsDeploy(doc, j)).flatMap(() => run(DEPLOY_WORKFLOW, deploy, { event_name: 'workflow_dispatch', event: { repository } }, false).map((j) => `${j} (by hand)`)) : [];
    return [...jobs.map((j) => `${file}: ${j}`), ...more];
  };
  const out = [];
  for (const [file, doc] of docs) {
    if (!startsOn(doc.on, name, event)) continue;
    const jobs = run(file, doc, { event_name: name, event: { ...event, repository } });
    out.push(...jobs);
    for (const [other, next] of docs) {
      if (!next.on?.workflow_run?.workflows?.includes(doc.name)) continue;
      const done = { conclusion: jobs.length ? 'success' : 'skipped', head_branch: name === 'pull_request' ? 'work' : 'main', event: name, head_repository: { full_name: REPO }, name: doc.name };
      out.push(...run(other, next, { event_name: 'workflow_run', event: { workflow_run: done, repository } }));
    }
  }
  return out;
}

const [READY, RUNNING] = ['label.pripraveno', 'label.bezi'].map((id) => emit(id, 'cs'));
const task = (label, all) => ({ name: 'issues', event: { action: 'labeled', label: { name: label }, issue: { number: 5, user: person, labels: all.map((n) => ({ name: n })) } } });
/** One part of an app: the task gets its labels, one pull request, one merge (= the pull request closes and the default branch gets a push). */
export const PART = Object.freeze({
  task: [task('prompt', ['prompt']), task(READY, ['prompt', READY]), task(RUNNING, ['prompt', RUNNING])],
  pull: [{ name: 'pull_request', event: { action: 'opened', pull_request: pull() } }],
  merge: [{ name: 'pull_request', event: { action: 'closed', pull_request: pull({ merged: true, state: 'closed' }) } }],
  push: [{ name: 'push', event: { before: 'b'.repeat(40), after: SHA } }],
});

/** `{ task: [...], pull: [...], merge: [...], push: [...] }`: the started jobs of every step of one part. */
export const jobsOfPart = (files, o) => Object.fromEntries(Object.entries(PART).map(([step, events]) => [step, events.flatMap((e) => jobsOfEvent(files, e, o))]));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const project = sampleProject();
  for (const pages of [false, true]) {
    const part = jobsOfPart(project.files, { vars: project.vars, pages });
    console.log(`\n${pages ? 'with GitHub Pages' : 'private, without GitHub Pages'}: ${Object.values(part).flat().length} jobs for one part`);
    for (const [step, jobs] of Object.entries(part)) console.log(`  ${step.padEnd(6)} ${String(jobs.length).padStart(2)}  ${jobs.join(' · ')}`);
  }
}
