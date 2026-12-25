// T14g1 (#344): static checks of templates/backend-supabase (no Docker, no network): RLS on every public table with a policy, no destructive SQL, README in 3 languages, no secret key.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { rlsProblems, stripSql } from '../../backend/rls-check.mjs'; // one RLS check, no duplicate logic (T14g3)

const ROOT = join(import.meta.dirname, '..', '..', '..');
const DIR = join(ROOT, 'templates', 'backend-supabase');
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
/** Destructive statements: drop, truncate, delete from without where. */
export function destructiveProblems(sql) {
  const problems = [];
  for (const stmt of stripSql(sql).toLowerCase().split(';')) {
    if (/\bdrop\s+/.test(stmt)) problems.push(`drop: ${stmt.trim().slice(0, 60)}`);
    if (/\btruncate\b/.test(stmt)) problems.push(`truncate: ${stmt.trim().slice(0, 60)}`);
    if (/\bdelete\s+from\b/.test(stmt) && !/\bwhere\b/.test(stmt)) problems.push(`delete without where: ${stmt.trim().slice(0, 60)}`);
  }
  return problems;
}

const sqlFiles = () => walk(DIR).filter((f) => f.endsWith('.sql'));
const migrations = () => sqlFiles().filter((f) => f.includes(`${join('supabase', 'migrations')}`));

describe('the template as shipped', () => {
  test('there is a migration and a seed', () => {
    assert.ok(migrations().length >= 1);
    assert.ok(existsSync(join(DIR, 'supabase', 'seed.sql')));
  });

  test('every table in public has row level security enabled and at least one policy', () => {
    const all = migrations().map((f) => readFileSync(f, 'utf8')).join('\n');
    assert.ok(/create\s+table/i.test(all), 'the migration creates tables');
    assert.deepEqual(rlsProblems(all), []);
    for (const t of ['lists', 'list_members', 'items', 'list_invites']) assert.match(all, new RegExp(`create table public\\.${t}\\b`));
  });

  test('anon is never named in a policy (not signed in = no access)', () => {
    const s = stripSql(migrations().map((f) => readFileSync(f, 'utf8')).join('\n'));
    for (const m of s.matchAll(/create\s+policy[\s\S]*?;/gi)) assert.doesNotMatch(m[0], /\banon\b/i);
  });

  test('no destructive SQL in migrations or seed', () => {
    for (const f of sqlFiles()) assert.deepEqual(destructiveProblems(readFileSync(f, 'utf8')), [], f);
  });

  test('the seed holds only fictional data (reserved example.test addresses)', () => {
    const seed = readFileSync(join(DIR, 'supabase', 'seed.sql'), 'utf8');
    const emails = seed.match(/[\w.+-]+@[\w.-]+\.[a-z]+/gi) ?? [];
    assert.ok(emails.length > 0);
    for (const e of emails) assert.match(e, /@example\.test$/i);
  });

  test('README exists in en, cs and de and covers RLS, local start and the secret key', () => {
    for (const lang of ['en', 'cs', 'de']) {
      const p = join(DIR, `README.${lang}.md`);
      assert.ok(existsSync(p), p);
      const text = readFileSync(p, 'utf8');
      assert.match(text, /row level security/i, lang);
      assert.match(text, /supabase start/, lang);
      assert.match(text, /service_role/, lang);
      assert.match(text, /sb_secret_/, lang);
    }
  });

  test('no secret key, JWT or real project URL inside the template', () => {
    for (const f of walk(DIR)) {
      const text = readFileSync(f, 'utf8');
      assert.doesNotMatch(text, /sb_secret_[A-Za-z0-9_-]{16,}/, f);
      assert.doesNotMatch(text, /sb_publishable_[A-Za-z0-9_-]{16,}/, f);
      assert.doesNotMatch(text, /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, f);
      assert.doesNotMatch(text, /https:\/\/[a-z0-9]{15,}\.supabase\.co/i, f);
      assert.doesNotMatch(text, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, f);
    }
  });

  test('.env.example holds public values only and explains why the secret key is not there (T14g3)', () => {
    const p = join(DIR, '.env.example');
    assert.ok(existsSync(p));
    const lines = readFileSync(p, 'utf8').split('\n');
    const assigned = lines.filter((l) => /^[A-Z_]+=/.test(l));
    assert.deepEqual(assigned, ['SUPABASE_URL=', 'SUPABASE_PUBLISHABLE_KEY='], 'no value, only the two public names');
    const comments = lines.filter((l) => l.startsWith('#')).join('\n');
    assert.match(comments, /NEVER/);
    assert.match(comments, /sb_secret_/);
    assert.match(comments, /service_role/);
    assert.match(comments, /sbp_/);
  });

  test('T96e: the READMEs link docs/backend.md in the public repository, it is not in the project', () => {
    for (const l of ['en', 'cs', 'de']) {
      const lines = readFileSync(join(DIR, `README.${l}.md`), 'utf8').split('\n').filter((x) => x.includes('backend.md'));
      assert.equal(lines.length, 1, l);
      assert.ok(lines[0].includes('[docs/backend.md](https://github.com/teamwain/teamwain/blob/main/docs/backend.md)'), l);
    }
  });

  test('all files have at most 350 lines; docs/backend.md exists and points to the template and the decision', () => {
    for (const f of walk(DIR)) assert.ok(readFileSync(f, 'utf8').split('\n').length <= 350, f);
    const doc = readFileSync(join(ROOT, 'docs', 'backend.md'), 'utf8');
    assert.match(doc, /templates\/backend-supabase/);
    assert.match(doc, /2026-12-13-backend-pro-zacatecnika/);
    assert.match(doc, /controller of the users' data is the operator of the app/);
  });
});

describe('the checkers catch mutations (mutation proof)', () => {
  const sql = readFileSync(join(DIR, 'supabase', 'migrations', readdirSync(join(DIR, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql'))[0]), 'utf8');

  test('removing `enable row level security` of one table fails', () => {
    const mutated = sql.replace('alter table public.items enable row level security;', '');
    assert.notEqual(mutated, sql);
    assert.deepEqual(rlsProblems(mutated), ['items: row level security is not enabled']);
  });

  test('a table without a policy fails', () => {
    const mutated = `${sql}\ncreate table public.notes (id uuid primary key);\nalter table public.notes enable row level security;`;
    assert.deepEqual(rlsProblems(mutated), ['notes: no policy']);
  });

  test('RLS hidden in a comment does not count', () => {
    const mutated = sql.replace('alter table public.items enable row level security;', '-- alter table public.items enable row level security;');
    assert.deepEqual(rlsProblems(mutated), ['items: row level security is not enabled']);
  });

  test('drop table, truncate and delete without where fail; delete with where passes', () => {
    assert.equal(destructiveProblems(`${sql}\ndrop table public.items;`).length, 1);
    assert.equal(destructiveProblems(`${sql}\ntruncate public.items;`).length, 1);
    assert.equal(destructiveProblems(`${sql}\ndelete from public.items;`).length, 1);
    assert.deepEqual(destructiveProblems(`${sql}\ndelete from public.items where done;`), []);
  });
});
