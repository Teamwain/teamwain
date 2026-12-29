// T28a (#465): a repository made from the template has NO teamwain.config.json until the bootstrap writes it. Every workflow a PUSH starts must then stay green and do nothing
// (before: master-health ran `npm ci` without a package.json, opened the issue "master-red", and setup-check / pr-health / deploy-pages were red too). Offline, nothing is written outside temp dirs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { BOOTSTRAP_FILE } from '../bootstrap.mjs';
import { templateFiles } from '../build.mjs';

/** workflow file -> the jobs the gate must hold back (the others depend on them). */
const GATED = Object.freeze({
  'master-health.yml': ['health'],
  'deploy-pages.yml': ['build'],
});
/** T107B (#1238): the gate is a STEP of the library job (a job of its own costs a minute): workflow file -> that job. */
const GATED_INSIDE = Object.freeze({ 'setup-check.yml': 'check', 'pr-health.yml': 'health' });
/** A push workflow that is NOT gated needs a reason here (a new push workflow without a gate and without a reason fails the test). */
const PUSH_WITHOUT_GATE = Object.freeze({
  'repomap.yml': 'maps the files of the repository; works without a config and has nothing to install; the installation does not take the map for a file of the person (isOwned in adopt.mjs)',
  [BOOTSTRAP_FILE.split('/').pop()]: 'the bootstrap itself runs on an issue, never on a push',
});
const GATE_IF = "needs.installed.outputs.on == 'true'";
const dir = '.github/workflows/';
const rendered = (lang = 'en') => {
  const { files } = templateFiles({ lang });
  return new Map([...files].filter(([p]) => p.startsWith(dir)).map(([p, f]) => [p.slice(dir.length), { text: f.text, wf: parse(f.text) }]));
};

/** What is wrong with the gate of one workflow (an empty list = fine). The test mutates a workflow and expects this to find it. */
export function gateProblems(wf, jobs) {
  const out = [];
  const gate = wf.jobs?.installed;
  if (!gate) return ['no job `installed`'];
  if (JSON.stringify(gate.permissions) !== JSON.stringify({ contents: 'read' })) out.push('the gate job must have exactly contents: read');
  const run = gate.steps?.find((s) => s.id === 'gate')?.run ?? '';
  if (!/teamwain\.config\.json/.test(run)) out.push('the gate does not look for teamwain.config.json');
  if (gate.steps?.some((s) => /\/actions\/|run-task/.test(s.uses ?? ''))) out.push('the gate must not run any teamwain action or project code');
  if (!gate.steps?.some((s) => String(s.with?.['sparse-checkout'] ?? '') === 'teamwain.config.json')) out.push('the checkout must be sparse (the config only)');
  for (const j of jobs) {
    const needs = [wf.jobs[j]?.needs].flat();
    if (!needs.includes('installed')) out.push(`job ${j} does not need the gate`);
    if (!String(wf.jobs[j]?.if ?? '').includes(GATE_IF)) out.push(`job ${j} does not test the gate`);
  }
  return out;
}

test('T28a: every push workflow of the template is gated by the install gate (or has a written reason not to be)', () => {
  for (const lang of LANGUAGES) {
    const all = rendered(lang);
    for (const [file, { wf }] of all) {
      if (!wf.on?.push || !wf.on.push.branches) continue; // only a push to a BRANCH starts on the first commit (a tag-only push, e.g. app-build, never does)
      if (GATED_INSIDE[file]) continue; // its own test below
      if (GATED[file]) assert.deepEqual(gateProblems(wf, GATED[file]), [], `${lang} ${file}`);
      else assert.ok(PUSH_WITHOUT_GATE[file], `${lang} ${file}: a push workflow with no install gate and no reason in PUSH_WITHOUT_GATE`);
    }
    for (const file of [...Object.keys(GATED), ...Object.keys(GATED_INSIDE)]) assert.ok(all.has(file), `${lang}: ${file} is in the template`);
  }
});

const library = (file) => parse(readFileSync(new URL(`../../../.github/workflows/teamwain-lib-${file}`, import.meta.url), 'utf8'));
/** What is wrong with the gate inside a library job (an empty list = fine): after the gate nothing may run without its answer. */
export function insideProblems(job) {
  const at = job.steps.findIndex((s) => s.id === 'installed');
  if (at < 0) return ['no gate step'];
  const out = [];
  if (job.steps.slice(0, at).some((s) => !String(s.uses).startsWith('actions/checkout@'))) out.push('something runs before the gate');
  job.steps.slice(at + 1).forEach((s, i) => { if (s.if !== "${{ steps.installed.outputs.on == 'true' }}") out.push(`step ${i + 1} after the gate does not wait for it`); });
  return out;
}

test('T107B: the gate inside the library job: without the config only the checkout and the gate itself run; a mutation is seen', () => {
  for (const [file, id] of Object.entries(GATED_INSIDE)) {
    const job = library(file).jobs[id];
    assert.deepEqual(insideProblems(job), [], file);
    const open = structuredClone(job); delete open.steps.at(-1).if;
    assert.equal(insideProblems(open).length, 1, file);
    const callers = Object.values(rendered().get(file).wf.jobs);
    assert.equal(callers.length, 1, `${file}: one job = one minute`);
    assert.match(callers[0].uses, new RegExp(`teamwain-lib-${file.replace('.', '\\.')}@`));
  }
});

test('T28a: the gate step really decides: no config = on=false + a notice + exit 0 (a green run); with the config = on=true', () => {
  for (const file of [...Object.keys(GATED), ...Object.keys(GATED_INSIDE)]) {
    const run = GATED_INSIDE[file] ? library(file).jobs[GATED_INSIDE[file]].steps.find((s) => s.id === 'installed').run : rendered().get(file).wf.jobs.installed.steps.find((s) => s.id === 'gate').run;
    for (const [withConfig, want] of [[false, 'false'], [true, 'true']]) {
      const cwd = mkdtempSync(join(tmpdir(), 'gate-'));
      if (withConfig) writeFileSync(join(cwd, 'teamwain.config.json'), '{}');
      const out = join(cwd, 'out.txt');
      writeFileSync(out, '');
      const r = spawnSync('bash', ['-e', '-c', run], { cwd, env: { ...process.env, GITHUB_OUTPUT: out }, encoding: 'utf8' });
      assert.equal(r.status, 0, `${file}: the gate step must never fail (${r.stderr})`);
      assert.equal(readFileSync(out, 'utf8').trim(), `on=${want}`, `${file} withConfig=${withConfig}`);
      if (!withConfig) assert.match(r.stdout, /::notice::teamwain is not installed/, file);
    }
  }
});

test('T28a mutation: take the protection away and the test sees it (no `needs`, no `if`, a gate that always says yes, a gate with write rights)', () => {
  const base = rendered().get('master-health.yml').wf;
  assert.deepEqual(gateProblems(base, ['health']), []);
  const clone = () => structuredClone(base);
  const noNeeds = clone(); delete noNeeds.jobs.health.needs;
  assert.ok(gateProblems(noNeeds, ['health']).some((p) => /does not need/.test(p)));
  const noIf = clone(); delete noIf.jobs.health.if;
  assert.ok(gateProblems(noIf, ['health']).some((p) => /does not test/.test(p)));
  const noGate = clone(); delete noGate.jobs.installed;
  assert.ok(gateProblems(noGate, ['health']).length);
  const blind = clone(); blind.jobs.installed.steps.find((s) => s.id === 'gate').run = 'echo "on=true" >> "$GITHUB_OUTPUT"';
  assert.ok(gateProblems(blind, ['health']).some((p) => /does not look for/.test(p)));
  const writes = clone(); writes.jobs.installed.permissions = { contents: 'write' };
  assert.ok(gateProblems(writes, ['health']).some((p) => /contents: read/.test(p)));
  const full = clone(); full.jobs.installed.steps.push({ uses: 'any-owner/any-repo/actions/run-task@v0' });
  assert.ok(gateProblems(full, ['health']).some((p) => /must not run/.test(p)));
});

test('T28a: the first push of a fresh repository starts only skipped jobs: the dependent jobs of every gated workflow are skipped when the gate says false (no red, no issue)', () => {
  // GitHub semantics: a job whose `needs` job is fine and whose `if` is false is skipped; a run with only skipped jobs is green. The reusable `health` / `check` jobs are the only ones that could open an issue.
  for (const [file, jobs] of Object.entries(GATED)) {
    const wf = rendered().get(file).wf;
    for (const j of jobs) {
      const cond = String(wf.jobs[j].if).replace(/^\$\{\{|\}\}$/g, '').trim();
      // a push on a non-fork repository: the rest of the event is irrelevant to this question (the gate is the only thing that varies)
      const js = cond.replaceAll('github.event.repository.fork', 'false').replaceAll('github.event_name', "'push'").replace(/github\.event[\w.]*/g, 'undefined');
      const evaluate = (on) => Function('needs', `return Boolean(${js});`)({ installed: { outputs: { on } } });
      assert.equal(evaluate('false'), false, `${file}/${j} runs although the repository is not installed`);
      assert.equal(evaluate('true'), true, `${file}/${j} never runs`);
    }
  }
});
