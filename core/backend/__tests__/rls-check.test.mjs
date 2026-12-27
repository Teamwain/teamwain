// T14g2 (#348): (1) static RLS check, with mutations; (2) RLS scenarios against a real throw-away Postgres.
// Without a local Postgres server the database part SKIPS with a clear message (it does not fail).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rlsProblems, publicTables, stripSql } from '../rls-check.mjs';

// The runner ships INSIDE the template (it is copied into users' projects), so core must not `import` it by a relative
// path that leaves `core/` (the coupling gate counts such paths as upstream coupling). Loaded by URL instead.
const runner = await import(new URL('../../../templates/backend-supabase/tests/run-rls.mjs', import.meta.url).href);
const { assertLocalUrl, createCluster, findPostgresBin, migrationSql, runRlsTests } = runner;

const MIGRATION = migrationSql();

describe('rlsProblems: every table in public has RLS and at least one policy', () => {
  test('the shipped migrations are clean and list all four tables', () => {
    assert.deepEqual(publicTables(MIGRATION), ['lists', 'list_members', 'items', 'list_invites']);
    assert.deepEqual(rlsProblems(MIGRATION), []);
  });

  test('mutation: RLS not enabled on one table', () => {
    const m = MIGRATION.replace('alter table public.items enable row level security;', '');
    assert.notEqual(m, MIGRATION);
    assert.deepEqual(rlsProblems(m), ['items: row level security is not enabled']);
  });

  test('mutation: RLS enabled and then disabled again (last statement wins)', () => {
    assert.deepEqual(rlsProblems(`${MIGRATION}\nalter table public.items disable row level security;`), ['items: row level security is not enabled']);
    assert.deepEqual(rlsProblems(`${MIGRATION}\nalter table public.items disable row level security;\nalter table public.items enable row level security;`), []);
  });

  test('mutation: all policies of a table removed', () => {
    const m = MIGRATION.replace(/create policy items_\w+ on public\.items[\s\S]*?;\n/g, '');
    assert.deepEqual(rlsProblems(m), ['items: no policy']);
  });

  test('a new table with neither RLS nor policy reports both problems; other schemas are ignored', () => {
    assert.deepEqual(rlsProblems('create table public.notes (id int);'), ['notes: row level security is not enabled', 'notes: no policy']);
    assert.deepEqual(rlsProblems('create table notes (id int);'), ['notes: row level security is not enabled', 'notes: no policy']);
    assert.deepEqual(rlsProblems('create table if not exists "public"."notes" (id int);'), ['notes: row level security is not enabled', 'notes: no policy']);
    assert.deepEqual(rlsProblems('create table private.notes (id int);'), []);
  });

  test('a policy or RLS statement hidden in a comment does not count', () => {
    const sql = 'create table public.t (id int);\n-- alter table public.t enable row level security;\n/* create policy p on public.t for select using (true); */';
    assert.deepEqual(rlsProblems(sql), ['t: row level security is not enabled', 't: no policy']);
    assert.equal(stripSql('a -- b\n/* c */d'), 'a \nd');
  });

  test('a policy on ANOTHER table does not satisfy the table', () => {
    const sql = 'create table public.a (id int);\ncreate table public.b (id int);\nalter table public.a enable row level security;\nalter table public.b enable row level security;\ncreate policy pa on public.a for select using (true);';
    assert.deepEqual(rlsProblems(sql), ['b: no policy']);
  });

  test('output names places only, never SQL bodies', () => {
    for (const p of rlsProblems('create table public.t (secret_col text default \'hunter2\');')) assert.doesNotMatch(p, /hunter2|secret_col/);
  });
});

describe('assertLocalUrl: the tests never touch a remote project', () => {
  test('local hosts pass, anything else is refused', () => {
    for (const ok of ['postgresql://postgres:postgres@127.0.0.1:54322/postgres', 'postgresql://u@localhost/db', 'postgresql://u@[::1]/db', 'postgresql:///db?host=/var/run/postgresql']) assert.equal(assertLocalUrl(ok), ok);
    for (const bad of ['postgresql://u:p@db.abcdefghijklmnopqrst.supabase.co:5432/postgres', 'postgresql://u@10.0.0.5/db', 'https://example.com', 'nonsense']) assert.throws(() => assertLocalUrl(bad));
  });
});

const bin = findPostgresBin();
const SKIP = bin ? false : 'no local Postgres server (initdb, pg_ctl, psql) found: database RLS tests skipped. Install postgresql or run `supabase start` and use run-rls.mjs --url.';

describe('RLS against a real Postgres (throw-away local cluster, unix socket only)', { skip: SKIP }, () => {
  let cluster;
  before(() => { cluster = createCluster(bin); });
  after(() => cluster?.stop());

  test('the migration and the seed apply cleanly; seed data is visible to its owners only', () => {
    const db = cluster.newDb('t_seed', { seed: true });
    const q = (user, sql) => cluster.psql(db, { input: `set role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}"}', false); ${sql}`, args: ['-t', '-A'] }).out.trim().split('\n').pop();
    assert.equal(q('11111111-1111-4111-8111-111111111111', 'select count(*) from public.items;'), '2'); // Anna: Groceries
    assert.equal(q('22222222-2222-4222-8222-222222222222', 'select count(*) from public.items;'), '2'); // Ben: member of Groceries
    assert.equal(q('33333333-3333-4333-8333-333333333333', "select count(*) from public.items where list_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';"), '0'); // Cara
  });

  test('all RLS scenarios of tests/rls.sql pass on the shipped migration', () => {
    const res = runRlsTests(cluster, cluster.newDb('t_ok'));
    assert.ok(res.ok, res.output.slice(-600));
    assert.ok((res.output.match(/NOTICE:\s+ok - /g) ?? []).length >= 30, 'all scenarios ran');
  });

  test('mutation: RLS switched off on items is caught', () => {
    const m = MIGRATION.replace('alter table public.items enable row level security;', '');
    assert.notEqual(m, MIGRATION);
    const res = runRlsTests(cluster, cluster.newDb('t_mut_off', { migration: m }));
    assert.equal(res.ok, false);
    assert.match(res.output, /RLS TEST FAILED/);
  });

  test('mutation: policy `using (true)` on items is caught', () => {
    const m = MIGRATION.replace(/(create policy items_select on public\.items\s+for select to authenticated\s+using \()public\.is_list_member\(list_id\)(\))/, '$1true$2');
    assert.notEqual(m, MIGRATION);
    const res = runRlsTests(cluster, cluster.newDb('t_mut_true', { migration: m }));
    assert.equal(res.ok, false);
    assert.match(res.output, /RLS TEST FAILED/);
  });

  test('mutation: anon granted read access is caught', () => {
    const m = `${MIGRATION}\ngrant select on public.items to anon;\ncreate policy items_anon on public.items for select to anon using (true);`;
    const res = runRlsTests(cluster, cluster.newDb('t_mut_anon', { migration: m }));
    assert.equal(res.ok, false);
    assert.match(res.output, /anon cannot read items/);
  });

  test('mutation: members allowed to change the owner is caught', () => {
    const m = `${MIGRATION}\ngrant update (owner_id) on public.lists to authenticated;`;
    const res = runRlsTests(cluster, cluster.newDb('t_mut_owner', { migration: m }));
    assert.equal(res.ok, false);
    assert.match(res.output, /cannot change the owner/);
  });
});
