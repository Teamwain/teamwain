// T41b (#809): a new web-auth project and the workflow that changes its database agree on where the migrations are. The workflow's own bash step runs in a real project; no network, no database.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { starterWebFiles } from '../starter-web.mjs';
import { planMigrations } from '#core/backend/sql-guard.mjs';

const wf = parse(readFileSync(new URL('../../../templates/workflows/backend-migrate.yml', import.meta.url), 'utf8'));
const stepById = (id) => wf.jobs.plan.steps.find((s) => s.id === id);
const OLD = 'supabase/migrations';
const NEW = 'backend/supabase/migrations';
const CHANGE = '20270101000000_first_change.sql';

const write = (root, rel, data) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), data); };
function newProject() {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-migrate-'));
  for (const [rel, f] of starterWebFiles({ appName: 'Trial', profile: 'web-auth' })) write(root, rel, f.data);
  return root;
}
/** Runs the "Find the migrations folder" step of the real template in `root`. */
function find(root) {
  const out = join(root, 'gh-output');
  writeFileSync(out, '');
  const r = spawnSync('bash', ['-eo', 'pipefail', '-c', stepById('dir').run], { cwd: root, env: { PATH: process.env.PATH, GITHUB_OUTPUT: out }, encoding: 'utf8' });
  return { status: r.status, log: r.stdout, ...Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split('='))) };
}

describe('backend-migrate finds the migrations of a new project (T41b)', () => {
  test('the first database change of a new project is in the plan', () => {
    const root = newProject();
    write(root, `${NEW}/${CHANGE}`, 'alter table public.items add column note text;\n');
    const r = find(root);
    assert.deepEqual([r.status, r.dir, r.workdir], [0, NEW, 'backend']);
    const plan = planMigrations(join(root, r.dir));
    assert.ok(plan.files.includes(CHANGE) && plan.files.length > 1, plan.files.join());
  });
  test('an older project with supabase/migrations is still read', () => {
    const root = mkdtempSync(join(tmpdir(), 'teamwain-migrate-'));
    write(root, `${OLD}/1_a.sql`, 'select 1;\n');
    const r = find(root);
    assert.deepEqual([r.status, r.dir, r.workdir], [0, OLD, '.']);
  });
  test('migrations in both folders stop the run: none is left out silently', () => {
    const root = newProject();
    write(root, `${OLD}/1_a.sql`, 'select 1;\n');
    const r = find(root);
    assert.equal(r.status, 1);
    assert.match(r.log, /::error::/);
  });
  test('no migration anywhere: the plan stays red', () => {
    const root = newProject();
    for (const n of readdirSync(join(root, NEW))) rmSync(join(root, NEW, n));
    const r = find(root);
    assert.equal(planMigrations(join(root, r.dir)).files.length, 0);
  });
  test('the plan and both CLI calls use the folder that was found; both jobs check it out', () => {
    const plan = wf.jobs.plan.steps.find((s) => s.with?.task === 'backend-plan');
    assert.equal(plan.with.args, '--dir=${{ steps.dir.outputs.dir }}');
    assert.equal(wf.jobs.apply.env.MIGRATIONS_WORKDIR, '${{ needs.plan.outputs.workdir }}');
    const pushes = wf.jobs.apply.steps.filter((s) => /db push/.test(s.run ?? ''));
    assert.equal(pushes.length, 2);
    for (const s of pushes) assert.match(s.run, /db push [^\n]*--workdir "\$MIGRATIONS_WORKDIR"/);
    for (const job of [wf.jobs.plan, wf.jobs.apply]) assert.match(job.steps[0].with['sparse-checkout'], /^supabase\nbackend\/supabase$/m);
  });
});
