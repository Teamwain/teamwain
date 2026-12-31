// Shared by the tests of the steps (T92q, #1048): the wizard with the gate on and the real tables of worker/migrations on SQLite. OFFLINE, invented data only.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../../../worker/src/app.mjs';
import { ERRORS, STEPS } from '../../../worker/src/steps.mjs';
import { fakeGitHub, fakeKv, makeEnv, ORIGIN, signIn } from './worker-harness.mjs';

const MIGRATIONS = new URL('../../../worker/migrations/', import.meta.url);
export const NOW = Date.UTC(2026, 11, 24, 18), DAY = 24 * 3600_000;
const iso = (ms) => new Date(ms).toISOString();

/** D1 on SQLite. `breakSteps` = `throw` | `hang`: only the statements that touch a table of the steps. */
export function stepsDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIGRATIONS).sort()) sqlite.exec(readFileSync(new URL(f, MIGRATIONS), 'utf8'));
  const db = { asked: 0, breakSteps: '' };
  const statement = (sql, values = []) => {
    const go = (fn) => async () => {
      db.asked += 1;
      if (/\bsteps\b|redeemed_at >=/.test(sql) && db.breakSteps === 'throw') throw new Error('D1_ERROR: secret detail');
      if (/\bsteps\b|redeemed_at >=/.test(sql) && db.breakSteps === 'hang') return new Promise(() => {});
      return fn(sqlite.prepare(sql));
    };
    return {
      sql, values, bind: (...v) => statement(sql, v), first: go((s) => s.get(...values) ?? null), all: go((s) => ({ results: s.all(...values) })),
      run: go((s) => ({ meta: { changes: Number(s.run(...values).changes) } })),
    };
  };
  db.prepare = (sql) => statement(sql);
  db.batch = async (list) => { sqlite.exec('BEGIN'); try { for (const s of list) { db.asked += 1; sqlite.prepare(s.sql).run(...s.values); } sqlite.exec('COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; } };
  const invite = ({ id = randomUUID(), uid = null, at = NOW, email = `${id}@example.com` } = {}) => {
    const code = randomBytes(32).toString('base64url');
    sqlite.prepare('INSERT INTO invitations (id, email, code_hash, created_at, expires_at, github_id, redeemed_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, email, createHash('sha256').update(code).digest('base64url'), iso(at), iso(at + 14 * DAY), uid, uid === null ? null : iso(at));
    return { id, code };
  };
  const steps = (id) => sqlite.prepare(`SELECT step, reached_at, error, app, ai FROM steps ${id ? 'WHERE invitation_id = ? ' : ''}ORDER BY step`).all(...(id ? [id] : [])).map((r) => ({ ...r }));
  /** Goes through EVERY column of every table of the steps, also one that somebody adds later: a value must be one of the kinds allowed here. */
  const checkColumns = () => {
    const ids = new Set(sqlite.prepare('SELECT id FROM invitations').all().map((r) => r.id));
    const time = (v) => v === null || /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v), count = Number.isSafeInteger, week = (v) => /^\d{4}-\d\d-\d\d$/.test(v);
    const word = (list) => (v) => list.includes(v);
    const [apps, ais] = [['web', 'app', 'tool'], ['claude', 'codex', 'copilot']];
    const ALLOWED = {
      steps: { invitation_id: (v) => ids.has(v), step: word(STEPS), reached_at: time, error: word([null, ...ERRORS]), app: word([null, ...apps]), ai: word([null, ...ais]) },
      weekly_changes: { invitation_id: (v) => ids.has(v), week, approved: count, returned: count },
      step_totals: { step: word(STEPS), app: word(['', ...apps]), ai: word(['', ...ais]), people: count },
      weekly_totals: { week, approved: count, returned: count },
    };
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'invitations'").all().map((t) => t.name);
    assert.deepEqual(tables.sort(), Object.keys(ALLOWED).sort(), 'a new table has to be judged here');
    for (const table of tables) {
      assert.deepEqual(sqlite.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((c) => c.name), Object.keys(ALLOWED[table]), `${table}: a new column has to be judged here`);
      for (const row of sqlite.prepare(`SELECT * FROM ${table}`).all()) for (const [column, value] of Object.entries(row)) assert.ok(ALLOWED[table][column](value), `${table}.${column}: ${value}`);
    }
    for (const { checked_at: at } of sqlite.prepare('SELECT checked_at FROM invitations').all()) assert.ok(time(at));
  };
  return { db, sqlite, invite, steps, checkColumns };
}

/** `enter()` signs a person in and accepts an invitation; `settled()` waits for what is written after the answers; `gh` tweaks GitHub (worker-harness.mjs). */
export function stepsWorld(env = {}) {
  const d = stepsDatabase();
  const gh = {};
  const github = fakeGitHub(gh);
  const kv = fakeKv();
  const state = { now: NOW, later: [] };
  const vars = makeEnv({ INVITES: 'on', INVITES_DB: d.db, ...env });
  const yes = async () => true;
  const app = createApp({ fetch: github.fetch, kv, sink: console, sleep: async () => {}, now: () => state.now, limits: { general: yes, desk: yes, invite: yes }, waitUntil: (p) => state.later.push(p) });
  const req = (method, path, { body, token, cookie, origin = ORIGIN } = {}) => app(new Request(`https://api.example.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'CF-Connecting-IP': '203.0.113.9', ...(origin && { Origin: origin }), ...(cookie && { Cookie: cookie }), ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) } }), vars);
  const w = { ...d, gh, github, kv, env: vars, app, req, state, settled: () => Promise.all(state.later) };
  w.enter = async () => {
    const { token } = await signIn(w);
    const { id, code } = d.invite();
    assert.equal((await req('POST', '/api/invite', { token, body: { code } })).status, 200);
    await w.settled();
    w.id = id;
    return { token };
  };
  return w;
}
