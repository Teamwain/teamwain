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

/** T107B (#1238), T281 (#1642): the gate is a STEP of the first job (a job of its own costs a minute): push workflow -> where that job is ([library file or null = the template itself, job]). */
const GATED = Object.freeze({ 'master-health.yml': ['master-health.yml', 'gate'], 'deploy-pages.yml': [null, 'build'] });
/** The same gate in the library jobs that a push no longer starts by themselves, or starts in a project without `pages`. */
const GATED_LIBRARY = Object.freeze({ 'setup-check.yml': 'check', 'pr-health.yml': 'health', 'after-push.yml': 'after' });
/** A push workflow that is NOT gated needs a reason here (a new push workflow without a gate and without a reason fails the test). */
const PUSH_WITHOUT_GATE = Object.freeze({
  [BOOTSTRAP_FILE.split('/').pop()]: 'the bootstrap itself runs on an issue, never on a push',
});
const dir = '.github/workflows/';
const rendered = (lang = 'en') => {
  const { files } = templateFiles({ lang });
  return new Map([...files].filter(([p]) => p.startsWith(dir)).map(([p, f]) => [p.slice(dir.length), { text: f.text, wf: parse(f.text) }]));
};

const library = (file) => parse(readFileSync(new URL(`../../../.github/workflows/teamwain-lib-${file}`, import.meta.url), 'utf8'));
/** Every gated job: name -> job. */
const gatedJobs = (lang) => new Map([
  ...Object.entries(GATED).map(([f, [lib, id]]) => [f, (lib ? library(lib) : rendered(lang).get(f).wf).jobs[id]]),
  ...Object.entries(GATED_LIBRARY).map(([f, id]) => [`library ${f}`, library(f).jobs[id]]),
]);
const ANSWER = "steps.installed.outputs.on == 'true'";
/** What is wrong with the gate inside a job (an empty list = fine): before it only the checkout (and the temp folder of an own server), after it nothing runs without its answer or the answer of a step that waited for it. */
export function insideProblems(job) {
  const at = job.steps.findIndex((s) => s.id === 'installed');
  if (at < 0) return ['no gate step'];
  const out = [];
  if (job.steps.slice(0, at).some((s) => !String(s.uses).startsWith('actions/checkout@') && s.id !== 'twtmp')) out.push('something runs before the gate');
  const waits = new Set();
  job.steps.slice(at + 1).forEach((s, i) => {
    const cond = String(s.if ?? '').replace(/^\$\{\{\s*|\s*\}\}$/g, '');
    const parts = cond.split(' && ');
    // a condition on the output or the outcome `success` of a step that itself waits is false when that step was skipped
    const behind = parts.some((p) => { const id = /^(?:contains\()?steps\.(\w+)\.(?:outputs\.\w+(?: == 'true'| != ''|, ' \w+ '\))|outcome == 'success')$/.exec(p)?.[1]; return id && waits.has(id); });
    if (parts.includes(ANSWER) || behind) { if (s.id) waits.add(s.id); } else if (!/JOB_TMP/.test(JSON.stringify(s.env ?? {}))) out.push(`step ${i + 1} after the gate does not wait for it`);
  });
  return out;
}

test('T28a: every push workflow of the template is gated by the install gate (or has a written reason not to be)', () => {
  for (const lang of LANGUAGES) {
    const all = rendered(lang);
    for (const [file, { wf }] of all) {
      if (!wf.on?.push || !wf.on.push.branches) continue; // only a push to a BRANCH starts on the first commit (a tag-only push, e.g. app-build, never does)
      assert.ok(GATED[file] || PUSH_WITHOUT_GATE[file], `${lang} ${file}: a push workflow with no install gate and no reason in PUSH_WITHOUT_GATE`);
    }
    for (const file of Object.keys(GATED)) assert.ok(all.get(file)?.wf.on.push, `${lang}: ${file} is in the template`);
    for (const [name, job] of gatedJobs(lang)) assert.deepEqual(insideProblems(job), [], `${lang} ${name}`);
  }
});

test('T28a mutation: take the protection away and the test sees it', () => {
  for (const [name, job] of gatedJobs()) {
    const open = structuredClone(job); delete open.steps.filter((s) => s.if?.includes(ANSWER)).at(-1).if;
    assert.ok(insideProblems(open).length >= 1, name);
    const none = structuredClone(job); none.steps = none.steps.filter((s) => s.id !== 'installed');
    assert.deepEqual(insideProblems(none), ['no gate step'], name);
    const early = structuredClone(job); early.steps.unshift({ run: 'npm ci' });
    assert.ok(insideProblems(early).includes('something runs before the gate'), name);
  }
});

test('T28a: the gate step really decides: no config = on=false + a notice + exit 0 (a green run); with the config = on=true', () => {
  for (const [file, job] of gatedJobs()) {
    const { run } = job.steps.find((s) => s.id === 'installed');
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

test('T28a: the first push of a fresh repository opens no issue: the job behind each gate does not start when the gate says false', () => {
  assert.match(rendered().get('deploy-pages.yml').wf.jobs.after.if, /&& needs\.build\.outputs\.on == 'true' &&/);
  assert.match(library('master-health.yml').jobs.report.if, /needs\.gate\.result == 'success' && needs\.gate\.outputs\.on == 'true'/);
});
