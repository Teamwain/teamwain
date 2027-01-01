#!/usr/bin/env node
// scripts/e2e/idle-minutes.mjs - T107 (#1235): how many Actions minutes a day the timers of a project cost when nobody works on it.
//   node scripts/e2e/idle-minutes.mjs            a table (workflow -> runs and started jobs a day) for a project with the train switched off and on
// It renders the callers of a project, follows them into the library workflows of THIS checkout and evaluates the `if:` of every job for a scheduled event. A job that starts counts one minute (GitHub bills
// whole minutes, a check of a few seconds is one minute; a skipped job starts no runner and costs nothing). It is a model of the START of jobs, not of their length. No network.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { CAPTAIN_VARIABLE } from '#core/config/takeover.mjs';
import { runSync } from '#core/init/sync.mjs';
import { PROFILE_VARIABLE } from '#core/profiles/gate.mjs';
import { decideAll } from '#core/train/window-guard.mjs';
import { scheduledAt } from '#core/train/window.mjs';
import { readTree, removeDir, renderProfile, tempOut } from './live/render.mjs';

const WF_DIR = resolve(import.meta.dirname, '..', '..', '.github', 'workflows');
const TOKEN_RE = /\s*(?:('(?:[^']|'')*')|(\d+(?:\.\d+)?)|(&&|\|\||==|!=|<=|>=|[!()<>[\],.])|([A-Za-z_][\w-]*|\*))/y;

function tokens(text) {
  const out = [];
  TOKEN_RE.lastIndex = 0;
  while (TOKEN_RE.lastIndex < text.trimEnd().length) {
    const at = TOKEN_RE.lastIndex;
    const m = TOKEN_RE.exec(text);
    if (!m) throw new Error(`cannot read the condition at ${at}: ${text.slice(at, at + 40)}`);
    out.push(m[1] !== undefined ? { v: m[1].slice(1, -1).replaceAll("''", "'") } : m[2] !== undefined ? { v: Number(m[2]) } : m[3] !== undefined ? { op: m[3] } : { id: m[4] });
  }
  return out;
}

const truthy = (v) => !(v === null || v === undefined || v === false || v === 0 || v === '');
/** GitHub compares strings without the case of letters; a missing value equals an empty text. */
const same = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : (a ?? '') === (b ?? ''));
const property = (o, k) => { if (o === null || typeof o !== 'object') return null; const own = Object.keys(o).find((x) => x.toLowerCase() === String(k).toLowerCase()); return own === undefined ? null : o[own]; };
const FUNCTIONS = {
  format: (f, ...a) => String(f).replace(/\{(\d+)\}/g, (_, i) => String(a[i] ?? '')),
  contains: (a, b) => (Array.isArray(a) ? a.some((x) => same(x, b)) : String(a ?? '').toLowerCase().includes(String(b ?? '').toLowerCase())),
  startswith: (a, b) => String(a ?? '').toLowerCase().startsWith(String(b ?? '').toLowerCase()),
  fromjson: (t) => JSON.parse(t), tojson: (v) => JSON.stringify(v),
};

/** The value of a GitHub expression (the part our workflows use). `status` = `{ success, cancelled }` of the needed jobs. */
export function evaluate(text, contexts, status = { success: true }) {
  const list = tokens(text);
  let i = 0;
  const op = (x) => list[i]?.op === x && (i += 1, true);
  const need = (x) => { if (!op(x)) throw new Error(`expected ${x} in the condition: ${text}`); };
  const path = (start) => {
    let v = start;
    for (;;) {
      if (op('.')) { const k = list[i].id; i += 1; v = k === '*' ? Object.values(v ?? []) : Array.isArray(v) ? v.map((x) => property(x, k)) : property(v, k); } else if (op('[')) { const k = or(); need(']'); v = Array.isArray(v) ? v[k] ?? null : property(v, k); } else return v;
    }
  };
  const primary = () => {
    if (op('(')) { const v = or(); need(')'); return v; }
    const t = list[i]; i += 1;
    if (t && 'v' in t) return t.v;
    if (!t?.id) throw new Error(`cannot read the condition: ${text}`);
    if (list[i]?.op === '(') {
      i += 1;
      const args = [];
      while (!op(')')) { args.push(or()); op(','); }
      const name = t.id.toLowerCase();
      if (name === 'always') return true;
      if (name === 'cancelled') return status.cancelled === true;
      if (name === 'success') return status.success === true;
      if (name === 'failure') return status.failure === true;
      if (!Object.hasOwn(FUNCTIONS, name)) throw new Error(`the function ${t.id} is not in the model: ${text}`);
      return path(FUNCTIONS[name](...args));
    }
    if (t.id === 'true' || t.id === 'false') return t.id === 'true';
    if (t.id === 'null') return null;
    if (!Object.hasOwn(contexts, t.id)) throw new Error(`the context ${t.id} is not in the model: ${text}`);
    return path(contexts[t.id]);
  };
  const not = () => (op('!') ? !truthy(not()) : primary());
  const eq = () => { let v = not(); for (;;) { if (op('==')) v = same(v, not()); else if (op('!=')) v = !same(v, not()); else return v; } };
  const and = () => { let v = eq(); while (op('&&')) { const r = eq(); v = truthy(v) ? r : v; } return v; };
  const or = () => { let v = and(); while (op('||')) { const r = and(); v = truthy(v) ? v : r; } return v; };
  const v = or();
  if (i !== list.length) throw new Error(`the condition has a tail that was not read: ${text}`);
  return v;
}

/** A value of a workflow: a whole `${{ }}` keeps its type, inside a text it becomes a part of it. */
function value(v, contexts) {
  if (typeof v !== 'string') return v;
  const whole = /^\$\{\{([\s\S]*)\}\}$/.exec(v.trim());
  if (whole && !whole[1].includes('${{')) return evaluate(whole[1], contexts);
  return v.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, e) => String(evaluate(e, contexts) ?? ''));
}

const HAS_STATUS = /\b(?:always|cancelled|failure|success)\s*\(/i;
const REUSABLE = /\/\.github\/workflows\/([\w.-]+\.ya?ml)@/;
const load = (file) => { const p = join(WF_DIR, file); if (!existsSync(p)) throw new Error(`the library workflow ${file} does not exist`); return parse(readFileSync(p, 'utf8')); };

/**
 * The jobs that start a runner in one run: `caller job / job`. `outputs(job id, workflow)` gives the outputs of a job that ran (what an idle project answers).
 * @returns {string[]}
 */
export function startedJobs(doc, { github, vars = {}, inputs = {}, outputs = () => ({}), name = 'caller' }) {
  const needs = {};
  const started = [];
  const jobs = Object.entries(doc.jobs ?? {});
  const wantedBy = (job) => [job.needs ?? []].flat();
  while (jobs.length) { // GitHub wants no order in the file: the next job is the first one whose needs are decided
    const at = jobs.findIndex(([, job]) => wantedBy(job).every((n) => needs[n]));
    if (at < 0) throw new Error(`${name}: ${jobs.map(([id]) => id).join(', ')} need a job that is missing (or each other)`);
    const [[id, job]] = jobs.splice(at, 1);
    const wanted = wantedBy(job);
    const contexts = { github, vars, inputs, needs: Object.fromEntries(wanted.map((n) => [n, needs[n]])) };
    const success = wanted.every((n) => needs[n].result === 'success');
    const cond = String(job.if ?? 'success()').trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1');
    const runs = (success || HAS_STATUS.test(cond)) && truthy(evaluate(cond, contexts, { success }));
    needs[id] = { result: runs ? 'success' : 'skipped', outputs: runs ? outputs(id, name) : {} };
    if (!runs) continue;
    const called = REUSABLE.exec(job.uses ?? '')?.[1];
    if (!called) { started.push(id); continue; }
    const lib = load(called);
    const declared = lib.on.workflow_call.inputs ?? {};
    const passed = Object.fromEntries(Object.entries(job.with ?? {}).map(([k, v]) => [k, value(v, contexts)]));
    const all = { ...Object.fromEntries(Object.entries(declared).map(([k, d]) => [k, d?.default ?? ''])), ...passed };
    const inner = startedJobs(lib, { github, vars, inputs: all, outputs, name: called });
    needs[id].result = inner.length ? 'success' : 'skipped';
    started.push(...inner.map((x) => `${id} / ${x}`));
  }
  return started;
}

const set = (field, min, max) => field.split(',').flatMap((part) => {
  const [range, step] = part.split('/');
  const [a, b] = range === '*' ? [min, max] : range.split('-').map(Number);
  const out = [];
  for (let x = a; x <= (b ?? (step ? max : a)); x += Number(step ?? 1)) out.push(x);
  return out;
});
/** How often a cron fires on an average day (a weekly one = 1/7). */
export function timesADay(cron) {
  const [m, h, dom, , dow] = cron.split(' ');
  return set(m, 0, 59).length * set(h, 0, 23).length * (dow === '*' ? 1 : new Set(set(dow, 0, 7).map((d) => d % 7)).size / 7) * (dom === '*' ? 1 : set(dom, 1, 31).length / 30.4);
}

const REPO = 'acme/demo';
const NOW = '2026-01-14T12:00:00Z';

/** What the jobs of a project without any work answer. `cron` = the time that started the run. */
function idleOutputs(train, enabled, cron) {
  return (id, workflow) => {
    if (id === 'guard') {
      const kind = workflow.includes('captain') ? 'captain' : 'deploy';
      const createdAt = scheduledAt(cron.cron, new Date(NOW), cron.timezone);
      const d = decideAll({ kind, event: 'schedule', enabled, schedule: cron.cron, scheduleZone: cron.timezone, createdAt, now: createdAt }, train);
      return { go: String(d.go), window: d.window ?? '', target: d.target ?? '', tap: String(d.tap), dry: 'false' };
    }
    if (id === 'plan') return { order: '[]', deferred: '[]', workflows: '[]', risk: '{}', riskb: '[]', titles: '{}', batch: 'false' };
    if (id === 'nightly') return { hunt: 'false' }; // nothing merged since the last hunt
    return {};
  };
}

/**
 * Runs and started jobs a day of the timers of a rendered project, incl. the workflows that wait for the end of such a run (`workflow_run`).
 * @param {{ [file: string]: string }} files `.github/workflows/<file>` -> text @param {{ train: object, enabled: boolean, vars?: object }} o
 * @returns {{ rows: { file: string, runs: number, minutes: number }[], minutes: number }}
 */
export function idleDay(files, { train, enabled, vars = {} }) {
  const docs = Object.fromEntries(Object.entries(files).map(([f, text]) => [f, parse(text)]));
  const rows = new Map();
  const add = (file, runs, jobs) => { const r = rows.get(file) ?? { file, runs: 0, minutes: 0 }; r.runs += runs; r.minutes += runs * jobs; rows.set(file, r); };
  const all = { ...vars, ...(enabled ? { [CAPTAIN_VARIABLE]: 'true' } : {}) };
  const repository = { full_name: REPO, fork: false };
  const base = { repository: REPO, ref: 'refs/heads/main', ref_name: 'main', sha: 'a'.repeat(40), actor: 'x' };
  for (const [file, doc] of Object.entries(docs)) {
    for (const cron of doc.on?.schedule ?? []) {
      const times = timesADay(cron.cron);
      const github = { ...base, event_name: 'schedule', event: { schedule: cron.cron, repository } };
      const jobs = startedJobs(doc, { github, vars: all, outputs: idleOutputs(train, enabled, cron), name: file });
      add(file, times, jobs.length);
      for (const [other, next] of Object.entries(docs)) {
        if (!next.on?.workflow_run?.workflows?.includes(doc.name)) continue;
        const run = { conclusion: jobs.length ? 'success' : 'skipped', head_branch: 'main', event: 'schedule', head_repository: { full_name: REPO }, name: doc.name };
        add(other, times, startedJobs(next, { github: { ...base, event_name: 'workflow_run', event: { workflow_run: run, repository } }, vars: all, outputs: idleOutputs(train, enabled, cron), name: other }).length);
      }
    }
  }
  const list = [...rows.values()].sort((a, b) => b.minutes - a.minutes || (a.file < b.file ? -1 : 1));
  return { rows: list, minutes: list.reduce((n, r) => n + r.minutes, 0) };
}

/**
 * The project the install wizard makes for a beginner (the one measured on `tovarna-e2e`), rendered without a network, then synced to a time zone with summer time: with `UTC` everywhere the crons of the train
 * would meet their windows whatever the zone handling does.
 */
export function sampleProject(timeZone = 'Europe/Prague') {
  const out = tempOut();
  try {
    renderProfile({ profile: SAMPLE_PROFILE, out, keepSchedules: true, lockfile: () => '{}\n' });
    const configFile = join(out, 'teamwain.config.json');
    const config = JSON.parse(readFileSync(configFile, 'utf8'));
    writeFileSync(configFile, `${JSON.stringify({ ...config, project: { ...config.project, timezone: timeZone } }, null, 2)}\n`);
    // the installation leaves the Dispatcher tick without a timer and the first `sync` adds it (every 15 minutes, dispatch.actions.cron): a cost of the automation, not of an idle project, so the installed file is measured
    const tick = join(out, '.github', 'workflows', 'dispatch-tick.yml');
    const installedTick = readFileSync(tick);
    const synced = runSync({ dir: out });
    if (synced.code !== 0) throw new Error(`sync failed: ${synced.lines.at(-1)}`);
    writeFileSync(tick, installedTick);
    const files = readTree(out);
    const text = (p) => files.get(p).data.toString('utf8');
    return { files: Object.fromEntries([...files.keys()].filter((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p)).map((p) => [p.split('/').at(-1), text(p)])), train: JSON.parse(text('deploy/release-train.json')), vars: { [PROFILE_VARIABLE]: SAMPLE_PROFILE } };
  } finally { removeDir(out); }
}
const SAMPLE_PROFILE = 'web-pwa';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const project = sampleProject();
  for (const enabled of [false, true]) {
    const day = idleDay(project.files, { ...project, enabled });
    console.log(`\ntrain ${enabled ? 'ON' : 'OFF'}: ${day.minutes.toFixed(1)} minutes a day`);
    for (const r of day.rows) console.log(`  ${r.file.padEnd(28)} runs ${r.runs.toFixed(1).padStart(5)}   minutes ${r.minutes.toFixed(1).padStart(5)}`);
  }
}
