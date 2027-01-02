// T69k1 (#681, cut of T69 #629): every template workflow has one row in templates/workflows/minutes-audit.json (cron, runner placeholders, class, reason).
// A new cron, a changed runs-on placeholder or a new template without a row turns this test red, so nobody adds Actions minutes by accident.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { TEMPLATE_DIR } from './wf-helpers.mjs';

export const CLASSES = ['server', 'worker', 'github'];
// Number of templates with `schedule:` today. Lower it when a cron moves to the Worker; never raise it without a decision (it is a manual safety net).
export const MAX_SCHEDULED = 15; // T196 (#1402): + app-walk.yml, off by default, once a week
const HINT = 'update templates/workflows/minutes-audit.json (#629)';

const HOSTED_LABEL = /^(ubuntu|windows|macos)-|-latest$/i; // case-insensitive: GitHub matches labels without case

export const DONE_CUTS = ['T69k1', 'T69k2', 'T69k3', 'T69l', 'T69l2']; // cuts already merged: a row's `next` must not name them (it must point at a future cut)

/** Quoted string literals inside a `${{ }}` expression, recursing into their content (so `fromJSON('["macOS-15"]')` yields `macOS-15`). */
function quoted(expr) {
  return [...expr.matchAll(/'([^']*)'|"([^"]*)"/g)].flatMap((m) => {
    const s = m[1] ?? m[2];
    return [s, ...quoted(s)];
  });
}

/** Values of `strategy.matrix.<key>` of a job: the array form and every `include[].<key>`. */
function matrixValues(job, key) {
  const m = job?.strategy?.matrix;
  if (!m || typeof m !== 'object') return [];
  // Context property names are case-insensitive in GitHub expressions (`matrix.OS` reads key `os`).
  const pick = (o) => (o && typeof o === 'object' ? Object.keys(o).filter((k) => k.toLowerCase() === key.toLowerCase()).map((k) => o[k]) : []);
  const inc = Array.isArray(m.include) ? m.include.flatMap(pick) : [];
  return [...pick(m), ...inc].flat(Infinity).filter((x) => typeof x === 'string');
}

function runsOnValues(v, job) {
  if (typeof v === 'string') {
    if (!v.includes('${{')) return [v];
    // An expression stays `dynamic`, but hosted literals inside it and the values of `matrix.<key>` it reads are checked as literals.
    const keys = [...v.matchAll(/\bmatrix(?:\.([A-Za-z_][\w-]*)|\[\s*['"]([^'"]+)['"]\s*\])/gi)].map((m) => m[1] ?? m[2]);
    const fromMatrix = keys.flatMap((k) => matrixValues(job, k)).flatMap((x) => (x.includes('${{') ? quoted(x) : [x]));
    return ['dynamic', ...quoted(v).filter((x) => HOSTED_LABEL.test(x)), ...fromMatrix];
  }
  if (Array.isArray(v)) return v.flatMap((x) => runsOnValues(x, job));
  if (v && typeof v === 'object') return runsOnValues([v.group, v.labels].flat().filter((x) => x != null), job);
  return [];
}

/** Facts of one template text: its cron list and the sorted unique runs-on values (`__RUNS_ON_*__` placeholders, literal job `runs-on`, `dynamic` for `${{ }}` expressions). */
export function facts(text) {
  const doc = parse(text);
  const on = doc?.on;
  const schedule = (on && typeof on === 'object' ? on.schedule || [] : []).map((s) => s.cron);
  const jobs = Object.values(doc?.jobs || {});
  // Placeholders count wherever they appear (also as `with:` inputs of reusable-workflow callers); literals and expressions only from a job's own runs-on.
  const runsOn = [...new Set([...(text.match(/__RUNS_ON_[A-Z]+__/g) || []), ...jobs.flatMap((j) => runsOnValues(j?.['runs-on'], j))])].sort();
  return { schedule, runsOn };
}

/** Violations of the audit rows against the given { file: text } templates; pure, so the tests can feed it synthetic input. */
export function audit(rows, templates, max = MAX_SCHEDULED) {
  const errors = [];
  const files = Object.keys(templates).sort();
  const seen = new Map();
  for (const r of rows) seen.set(r.file, (seen.get(r.file) || 0) + 1);
  for (const f of files) if (seen.get(f) !== 1) errors.push(`${f}: needs exactly one row (has ${seen.get(f) || 0}); ${HINT}`);
  for (const f of seen.keys()) if (!(f in templates)) errors.push(`${f}: row without a template; ${HINT}`);
  for (const r of rows) {
    if (!(r.file in templates)) continue;
    const a = facts(templates[r.file]);
    if (JSON.stringify(a.schedule) !== JSON.stringify(r.schedule)) errors.push(`${r.file}: schedule differs from the file; ${HINT}`);
    if (JSON.stringify(a.runsOn) !== JSON.stringify(r.runsOn)) errors.push(`${r.file}: runsOn differs from the file; ${HINT}`);
    const literals = a.runsOn.filter((v) => HOSTED_LABEL.test(v));
    if (literals.length && !(r.class === 'github' && /literal/i.test(r.why || ''))) errors.push(`${r.file}: literal runs-on ${literals.join(', ')}: use a __RUNS_ON_*__ placeholder (#629)`);
    if (r.class === 'server' && r.runsOn.length && r.runsOn.every((v) => v === '__RUNS_ON_HOSTED__') && !String(r.next || '').trim()) errors.push(`${r.file}: a server row that runs only hosted needs next (who converts the job, when)`);
    const done = DONE_CUTS.find((c) => new RegExp(`^${c}\\b`).test(String(r.next || '').trim()));
    if (done) errors.push(`${r.file}: next names ${done}, a cut that is already merged; name a future cut ("T69x: what")`);
    if (!CLASSES.includes(r.class)) errors.push(`${r.file}: class must be one of ${CLASSES.join(', ')}`);
    if (typeof r.why !== 'string' || !r.why.trim()) errors.push(`${r.file}: why is empty`);
    else if (r.class === 'github' && r.schedule.length && !/secret|deploy/i.test(r.why)) errors.push(`${r.file}: a scheduled github row must name a secret or deploy in why (otherwise it belongs on the Worker or the server)`);
  }
  const scheduled = files.filter((f) => facts(templates[f]).schedule.length).length;
  if (scheduled > max) errors.push(`${scheduled} templates have schedule:, the ceiling is ${max} (lower it, never raise it without a decision)`);
  return errors;
}

const load = () => Object.fromEntries(readdirSync(TEMPLATE_DIR).filter((f) => f.endsWith('.yml')).map((f) => [f, readFileSync(join(TEMPLATE_DIR, f), 'utf8')]));
const rows = () => JSON.parse(readFileSync(join(TEMPLATE_DIR, 'minutes-audit.json'), 'utf8'));
const has = (errs, re) => errs.some((e) => re.test(e));

describe('minutes audit (#629)', () => {
  test('the real templates match minutes-audit.json', () => {
    assert.deepEqual(audit(rows(), load()), []);
  });

  test('exactly the scheduled templates are counted', () => {
    const n = Object.values(load()).filter((t) => facts(t).schedule.length).length;
    assert.equal(n, rows().filter((r) => r.schedule.length).length);
    assert.ok(n <= MAX_SCHEDULED);
  });

  test('a cron added to a template without a row update fails', () => {
    const t = load();
    t['ack.yml'] = t['ack.yml'].replace(/\n  (workflow_dispatch|issues|issue_comment):/, "\n  schedule:\n    - cron: '1 2 * * *'\n  $1:");
    assert.ok(facts(t['ack.yml']).schedule.length, 'the synthetic cron was injected');
    assert.ok(has(audit(rows(), t), /ack\.yml: schedule differs/));
  });

  test('a changed runs-on placeholder without a row update fails', () => {
    const t = load();
    t['ack.yml'] = t['ack.yml'].replaceAll('__RUNS_ON_HOSTED__', '__RUNS_ON_CONTROL__');
    assert.ok(has(audit(rows(), t), /ack\.yml: runsOn differs/));
  });

  test('a new template without a row fails, a row without a template fails', () => {
    const t = load();
    t['brand-new.yml'] = t['ack.yml'];
    assert.ok(has(audit(rows(), t), /brand-new\.yml: needs exactly one row/));
    const t2 = load();
    delete t2['ack.yml'];
    assert.ok(has(audit(rows(), t2), /ack\.yml: row without a template/));
  });

  test('a scheduled github row without secret/deploy in why fails', () => {
    const r = rows().map((x) => (x.file === 'ai-stall.yml' ? { ...x, class: 'github', why: 'just because' } : x));
    assert.ok(has(audit(r, load()), /ai-stall\.yml: a scheduled github row/));
  });

  test('unknown class and empty why fail', () => {
    const r = rows().map((x) => (x.file === 'ack.yml' ? { ...x, class: 'cloud', why: ' ' } : x));
    const errs = audit(r, load());
    assert.ok(has(errs, /ack\.yml: class must be/) && has(errs, /ack\.yml: why is empty/));
  });

  test('a literal hosted runs-on is caught even when the row is updated to match', () => {
    const t = load();
    t['repomap.yml'] = t['repomap.yml'].replaceAll('__RUNS_ON_HOSTED__', 'ubuntu-latest');
    assert.ok(has(audit(rows(), t), /repomap\.yml: runsOn differs/));
    const r = rows().map((x) => (x.file === 'repomap.yml' ? { ...x, runsOn: ['ubuntu-latest'] } : x));
    assert.ok(has(audit(r, t), /repomap\.yml: literal runs-on ubuntu-latest: use a __RUNS_ON_/));
    const ok = r.map((x) => (x.file === 'repomap.yml' ? { ...x, class: 'github', why: 'literal label kept on purpose; uses a secret' } : x));
    assert.ok(!has(audit(ok, t), /literal runs-on/));
  });

  test('facts reads literal, array and expression runs-on', () => {
    const y = (v) => `on: push\njobs:\n  a:\n    runs-on: ${v}\n    steps: []\n  b:\n    uses: ./x.yml\n`;
    assert.deepEqual(facts(y('ubuntu-latest')).runsOn, ['ubuntu-latest']);
    assert.deepEqual(facts(y('[self-hosted, linux]')).runsOn, ['linux', 'self-hosted']);
    assert.deepEqual(facts(y('${{ inputs.x }}')).runsOn, ['dynamic']);
    const t = load();
    t['repomap.yml'] = t['repomap.yml'].replaceAll('__RUNS_ON_HOSTED__', '${{ inputs.x }}');
    assert.ok(has(audit(rows(), t), /repomap\.yml: runsOn differs/));
    const r = rows().map((x) => (x.file === 'repomap.yml' ? { ...x, runsOn: ['dynamic'] } : x));
    assert.ok(!has(audit(r, t), /runsOn differs/));
  });

  test('a server row that runs only hosted needs next', () => {
    const r = rows().map((x) => (x.file === 'dead-code.yml' ? { ...x, runsOn: ['__RUNS_ON_HOSTED__'], next: '' } : x));
    assert.ok(has(audit(r, load()), /dead-code\.yml: a server row that runs only hosted/));
  });

  test('the ceiling counts scheduled templates', () => {
    assert.ok(has(audit(rows(), load(), MAX_SCHEDULED - 1), /ceiling is/));
  });

  test('hosted literals inside a ${{ }} expression are caught', () => {
    const y = (v) => `on: push\njobs:\n  a:\n    runs-on: ${v}\n    steps: []\n`;
    const t = load();
    for (const v of ["${{ inputs.x && 'ubuntu-latest' || 'self-hosted' }}", `\${{ fromJSON('["macOS-15"]') }}`]) {
      t['ack.yml'] = y(v);
      const r = rows().map((x) => (x.file === 'ack.yml' ? { ...x, runsOn: facts(t['ack.yml']).runsOn } : x));
      assert.ok(has(audit(r, t), /ack\.yml: literal runs-on .*use a __RUNS_ON_/), v);
    }
    t['ack.yml'] = y("${{ inputs.x && '__RUNS_ON_GATE__' || '__RUNS_ON_HOSTED__' }}");
    const r = rows().map((x) => (x.file === 'ack.yml' ? { ...x, runsOn: facts(t['ack.yml']).runsOn } : x));
    assert.ok(!has(audit(r, t), /literal runs-on/));
  });

  test('matrix values behind runs-on are read as literals', () => {
    const y = (os, extra = '') => `on: push\njobs:\n  a:\n    strategy:\n      matrix:\n        os: ${os}\n${extra}    runs-on: \${{ matrix.os }}\n    steps: []\n`;
    const check = (text) => {
      const t = { ...load(), 'ack.yml': text };
      return audit(rows().map((x) => (x.file === 'ack.yml' ? { ...x, runsOn: facts(text).runsOn } : x)), t);
    };
    assert.ok(has(check(y('[ubuntu-24.04]')), /literal runs-on ubuntu-24\.04/));
    assert.ok(has(check(y('[__RUNS_ON_GATE__]', '        include:\n          - os: windows-2022\n')), /literal runs-on windows-2022/));
    assert.ok(!has(check(y('[__RUNS_ON_GATE__]')), /literal runs-on/));
    // bracket access and other casing read the same key (GitHub context names are case-insensitive)
    for (const expr of ["matrix['os']", 'matrix.OS', 'Matrix.os']) {
      const text = y('[ubuntu-24.04]').replace('matrix.os }}', `${expr} }}`);
      assert.ok(has(check(text), /literal runs-on ubuntu-24\.04/), expr);
    }
  });

  test('next must not name a merged cut', () => {
    for (const next of ['T69k1', 'T69k2', 'T69k3: again', ' T69k2 ']) {
      const r = rows().map((x) => (x.file === 'dead-code.yml' ? { ...x, next } : x));
      assert.ok(has(audit(r, load()), /dead-code\.yml: next names T69k\d/), next);
    }
    const ok = rows().map((x) => (x.file === 'dead-code.yml' ? { ...x, next: 'T69n: move the scan to the server' } : x));
    assert.ok(!has(audit(ok, load()), /next names/));
  });
});
