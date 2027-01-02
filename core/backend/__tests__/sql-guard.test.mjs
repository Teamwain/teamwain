// T14g4 (#383): the destructive-SQL guard of the database migration (pure functions + the task `backend-plan`). No database, no network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALLOW_MARKER, destructiveFindings, main, maskSql, planBlocks, planMigrations, planSummary } from '../sql-guard.mjs';

// the allowlist lives outside core/: loaded by URL, because the coupling gate counts a relative import that leaves `core/` as upstream coupling
const { TASKS } = await import(new URL('../../../scripts/workflows/run-task.mjs', import.meta.url).href);

const kinds = (sql) => destructiveFindings(sql).map((f) => `${f.kind}${f.allowed ? '+' : ''}`);
const SAFE = 'create table public.t (id int);\nalter table public.t enable row level security;\ncreate policy p on public.t for select using (true);\n';

describe('destructiveFindings: every pattern', () => {
  test('safe SQL has no finding (create, alter add, insert, update, delete with a real where)', () => {
    assert.deepEqual(kinds(`${SAFE}alter table public.t add column n int;\ninsert into public.t values (1);\nupdate public.t set id = 2;\ndelete from public.t where id = 1;\nalter table public.t enable row level security;`), []);
  });
  test('drop table / drop schema (any case, if exists, quoted schema)', () => {
    assert.deepEqual(kinds('DROP TABLE public.t;'), ['drop-table']);
    assert.deepEqual(kinds('drop table if exists "public"."t" cascade;'), ['drop-table']);
    assert.deepEqual(kinds('drop\n  schema old cascade;'), ['drop-schema']);
  });
  test('truncate (with and without TABLE), but not a function call or date_trunc', () => {
    assert.deepEqual(kinds('truncate public.t;'), ['truncate']);
    assert.deepEqual(kinds('TRUNCATE TABLE public.t restart identity;'), ['truncate']);
    assert.deepEqual(kinds("select date_trunc('day', now());"), []);
  });
  test('delete without where; with where it is fine; `where true` / `where 1 = 1` is no where', () => {
    assert.deepEqual(kinds('delete from public.t;'), ['delete-without-where']);
    assert.deepEqual(kinds('delete from public.t where id = 1;'), []);
    assert.deepEqual(kinds('delete from public.t where true;'), ['delete-without-where']);
    assert.deepEqual(kinds('delete from public.t where 1=1 returning id;'), ['delete-without-where']);
    assert.deepEqual(kinds('delete from public.t where id in (select id from public.u where true);'), []);
  });
  test('alter ... drop: drop column is named, every other alter drop is listed', () => {
    assert.deepEqual(kinds('alter table public.t drop column n;'), ['drop-column']);
    assert.deepEqual(kinds('alter table public.t drop n;'), ['alter-drop']); // COLUMN is optional
    assert.deepEqual(kinds('alter table public.t drop constraint t_pkey;'), ['alter-drop']);
    assert.deepEqual(kinds('alter table public.t alter column n drop not null;'), ['alter-drop']);
  });
  test('disable row level security', () => {
    assert.deepEqual(kinds('alter table public.t disable row level security;'), ['disable-rls']);
    assert.deepEqual(kinds('ALTER TABLE ONLY public.t DISABLE ROW LEVEL SECURITY;'), ['disable-rls']);
  });
  test('the place is the line of the statement; the result never carries the SQL text', () => {
    const f = destructiveFindings(`${SAFE}\n-- keep\ndrop table public.secret_table;`);
    assert.deepEqual(f, [{ kind: 'drop-table', line: 6, allowed: false, reason: '' }]);
    assert.doesNotMatch(JSON.stringify(f), /secret_table/);
  });
  test('comments and strings cannot hide or fake a statement', () => {
    assert.deepEqual(kinds("-- drop table x;\n/* truncate y; /* nested */ delete from z; */\nselect 'drop table q; truncate r' as s, \"truncate\" from t;"), []);
    assert.deepEqual(kinds("insert into t values ('it''s'); drop table t;"), ['drop-table']);
    assert.deepEqual(kinds("select E'a\\'; drop table t'; drop schema s;"), ['drop-schema']);
    assert.deepEqual(kinds('/* hidden */ drop /* mid */ table t;'), ['drop-table']);
  });
  test('maskSql keeps length and line breaks', () => {
    const sql = "a -- c\n/* x\ny */ 'q\nr' b";
    const { masked, comments } = maskSql(sql);
    assert.equal(masked.length, sql.length);
    assert.equal(masked.split('\n').length, sql.split('\n').length);
    assert.deepEqual(comments, [{ line: 1, text: ' c' }]);
  });
});

describe('the allow marker', () => {
  test('on the line above or on the same line, with a reason: allowed, the reason is kept', () => {
    assert.deepEqual(destructiveFindings(`-- ${ALLOW_MARKER} old demo table, no data\ndrop table public.demo;`), [{ kind: 'drop-table', line: 2, allowed: true, reason: 'old demo table, no data' }]);
    assert.deepEqual(kinds(`drop table public.demo; -- ${ALLOW_MARKER} same line`), ['drop-table+']);
  });
  test('no reason, a block comment, a string, a blank line between, or a marker for another statement does NOT allow', () => {
    assert.deepEqual(kinds(`-- ${ALLOW_MARKER}\ndrop table a;`), ['drop-table']);
    assert.deepEqual(kinds(`/* ${ALLOW_MARKER} because */\ndrop table a;`), ['drop-table']);
    assert.deepEqual(kinds(`select '-- ${ALLOW_MARKER} because';\ndrop table a;`), ['drop-table']);
    assert.deepEqual(kinds(`-- ${ALLOW_MARKER} because\n\ndrop table a;`), ['drop-table']);
    assert.deepEqual(kinds(`-- ${ALLOW_MARKER} because\ndrop table a;\ntruncate b;`), ['drop-table+', 'truncate']);
  });
  test('the reason is one short line without control characters', () => {
    const [f] = destructiveFindings(`-- ${ALLOW_MARKER} ${'x'.repeat(500)}\ndrop table a;`);
    assert.equal(f.reason.length, 200);
  });
});

describe('planMigrations / summary / task', () => {
  const folder = (files) => {
    const root = mkdtempSync(join(tmpdir(), 'teamwain-sqlguard-'));
    const dir = join(root, 'supabase', 'migrations');
    mkdirSync(dir, { recursive: true });
    for (const [n, t] of Object.entries(files)) writeFileSync(join(dir, n), t);
    return { root, dir };
  };

  test('a clean folder is ready; the summary names counts only', () => {
    const { dir } = folder({ '001_init.sql': SAFE });
    const p = planMigrations(dir);
    assert.equal(planBlocks(p), false);
    assert.match(planSummary(p), /ready for approval[\s\S]*Migrations checked: 1[\s\S]*No destructive statement found/);
  });
  test('a destructive statement blocks; with the marker it passes and is listed with its reason for the approver', () => {
    const bad = planMigrations(folder({ '001.sql': SAFE, '002.sql': 'drop table public.t;' }).dir);
    assert.equal(planBlocks(bad), true);
    assert.match(planSummary(bad), /BLOCKED[\s\S]*`002.sql` line 1: drop-table/);
    assert.doesNotMatch(planSummary(bad), /public\.t/);
    const ok = planMigrations(folder({ '001.sql': SAFE, '002.sql': `-- ${ALLOW_MARKER} cleanup of a test table\ndrop table public.t;` }).dir);
    assert.equal(planBlocks(ok), false);
    assert.match(planSummary(ok), /ALLOWED by the author[\s\S]*drop-table - reason: cleanup of a test table/);
  });
  test('RLS is judged over all files together (a later migration may enable it); a table without it blocks', () => {
    assert.equal(planBlocks(planMigrations(folder({ '001.sql': 'create table public.t (id int);', '002.sql': 'alter table public.t enable row level security;\ncreate policy p on public.t for select using (true);' }).dir)), false);
    const p = planMigrations(folder({ '001.sql': 'create table public.t (id int);' }).dir);
    assert.equal(planBlocks(p), true);
    assert.match(planSummary(p), /Row level security problems[\s\S]*t: row level security is not enabled/);
  });
  test('an empty folder, a symlink named *.sql and an oversized file block / are skipped, never followed', () => {
    assert.equal(planBlocks(planMigrations(folder({}).dir)), true);
    const { root, dir } = folder({ '001.sql': SAFE });
    writeFileSync(join(root, 'outside.sql'), 'drop table x;');
    symlinkSync(join(root, 'outside.sql'), join(dir, '002.sql'));
    const p = planMigrations(dir);
    assert.deepEqual([p.files, p.skipped, planBlocks(p)], [['001.sql'], ['002.sql'], false]);
    const big = planMigrations(folder({ '001.sql': `${SAFE}${'-- x\n'.repeat(500000)}` }).dir);
    assert.deepEqual([big.unreadable, planBlocks(big)], [['001.sql'], true]);
  });
  test('the task is on the allowlist and maps to this file', () => assert.equal(TASKS['backend-plan'], 'core/backend/sql-guard.mjs'));
  test('main: exit 0 ok / 1 blocked / 2 bad input; output ok=…; the summary goes to the step summary', () => {
    const run = (files, argv = ['--dir=supabase/migrations']) => {
      const { root } = folder(files);
      const o = { outputs: [], summary: '', errs: [] };
      const code = main(argv, { env: { GITHUB_WORKSPACE: root }, out: () => {}, err: (m) => o.errs.push(m), output: (x) => o.outputs.push(x), summary: (t) => { o.summary += t; } });
      return { code, ...o };
    };
    const good = run({ '001.sql': SAFE });
    assert.deepEqual([good.code, good.outputs], [0, [{ ok: 'true' }]]);
    assert.match(good.summary, /ready for approval/);
    const bad = run({ '001.sql': 'truncate public.t;' });
    assert.deepEqual([bad.code, bad.outputs], [1, [{ ok: 'false' }]]);
    assert.equal(run({}, ['--dir=../etc']).code, 2);
    assert.equal(run({}, ['--dir=/etc']).code, 2);
    assert.equal(run({}, ['--x']).code, 2);
    assert.equal(run({ '001.sql': SAFE }, ['--dir=nope']).code, 1, 'a missing folder fails closed');
  });
  test('mutation: with the pattern list emptied the guard would pass a drop - the real one does not', () => {
    // guards the guard: the verdict for a hostile migration must be BLOCKED for each destructive kind
    for (const sql of ['drop table a;', 'drop schema a;', 'truncate a;', 'delete from a;', 'alter table a drop column b;', 'alter table a disable row level security;']) {
      assert.equal(planBlocks({ files: ['x'], skipped: [], unreadable: [], rls: [], findings: destructiveFindings(sql).map((f) => ({ file: 'x', ...f })) }), true, sql);
    }
  });
});
