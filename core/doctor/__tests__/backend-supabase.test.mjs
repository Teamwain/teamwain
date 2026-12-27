// Doctor `backend-supabase` (T14g7, #411): offline (template on disk) and online (repository variables, GET only) - only for the profile web-auth. No network; values are never printed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, realpathSync, readFileSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SUPABASE_VARIABLES, checkBackendSupabase, checkBackendSupabaseOnline, loadBackendFacts } from '../checks-backend-supabase.mjs';
import { runDoctor } from '../run.mjs';
import { translator } from '#core/i18n/index.mjs';
import { REPO_ROOT, baseFacts, ids, patchJson, project } from './helpers.mjs';

const cfg = (app) => baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'pages' }, ...(app === undefined ? {} : { app }) })).config;
const facts = (app, backend) => ({ ...baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'pages' }, ...(app === undefined ? {} : { app }) })), backend });
const WEB_AUTH = { profile: 'web-auth' };
const FULL = { dir: true, migrations: true, bothDirs: false, envExample: true };
const V = (n) => `/repos/acme/demo/actions/variables/${n}`;
const PUBLIC = 'sb_publishable_ABCDEFGHIJKLMNOPQRSTUV';
const GOOD = Object.fromEntries(SUPABASE_VARIABLES.map((n) => [V(n), { name: n, value: n === 'SUPABASE_URL' ? 'https://abcdefghijklmnopqrst.supabase.co' : n === 'SUPABASE_PUBLISHABLE_KEY' ? PUBLIC : 'abcdefghijklmnopqrst' }]));
const fake = (routes) => ({
  calls: [],
  async call(method, path) {
    this.calls.push(`${method} ${path}`);
    const r = routes[path];
    if (r instanceof Error) throw r;
    if (r === undefined) throw Object.assign(new Error('Not Found'), { status: 404 });
    return r;
  },
});
const status = (n) => Object.assign(new Error(`HTTP ${n}`), { status: n });

function dirWith(files) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-supabase-')));
  for (const f of files) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), '-- x\n'); }
  return root;
}

describe('backend-supabase offline', () => {
  test('a complete template only warns that the data is not backed up (T41b)', () => {
    const f = checkBackendSupabase(facts(WEB_AUTH, FULL));
    assert.deepEqual(ids(f), ['warn:backend-supabase']);
    assert.match(f[0].message, /not backed up.*docs\/backend\.md/);
  });
  test('every missing piece gives its own finding', () => {
    const none = checkBackendSupabase(facts(WEB_AUTH, { dir: false, migrations: false, envExample: false }));
    assert.deepEqual(ids(none), ['error:backend-supabase', 'error:backend-supabase', 'warn:backend-supabase', 'warn:backend-supabase']);
    assert.match(none[0].message, /backend\//);
    assert.match(none[1].message, /migration/);
    assert.match(none[2].message, /\.env\.example/);
    assert.deepEqual(ids(checkBackendSupabase(facts(WEB_AUTH, { ...FULL, migrations: false }))), ['error:backend-supabase', 'warn:backend-supabase']);
    assert.deepEqual(ids(checkBackendSupabase(facts(WEB_AUTH, { ...FULL, envExample: false }))), ['warn:backend-supabase', 'warn:backend-supabase']);
  });
  test('another profile (or none): the check does not run', () => {
    for (const app of [undefined, {}, { profile: 'expo' }, { profile: 'web-pwa' }]) assert.deepEqual(checkBackendSupabase(facts(app, { dir: false, migrations: false, envExample: false })), [], JSON.stringify(app));
  });
  test('loadBackendFacts reads the disk: web-auth only, both migration folders accepted', () => {
    assert.equal(loadBackendFacts(dirWith([]), cfg({ profile: 'expo' })), null);
    assert.deepEqual(loadBackendFacts(dirWith([]), cfg(WEB_AUTH)), { dir: false, migrations: false, bothDirs: false, envExample: false });
    assert.deepEqual(loadBackendFacts(dirWith(['backend/supabase/migrations/1_a.sql', 'backend/.env.example']), cfg(WEB_AUTH)), FULL);
    assert.equal(loadBackendFacts(dirWith(['supabase/migrations/1_a.sql']), cfg(WEB_AUTH)).migrations, true);
    assert.equal(loadBackendFacts(dirWith(['backend/supabase/migrations/readme.md']), cfg(WEB_AUTH)).migrations, false);
  });
  test('migrations in both folders: a warning in every language, one folder alone is silent', () => {
    const both = loadBackendFacts(dirWith(['backend/supabase/migrations/2_a.sql', 'supabase/migrations/1_b.sql', 'backend/.env.example']), cfg(WEB_AUTH));
    assert.equal(both.bothDirs, true);
    for (const lang of ['cs', 'en', 'de']) {
      const f = checkBackendSupabase({ ...facts(WEB_AUTH, both), tr: translator(lang) });
      assert.deepEqual(ids(f), ['warn:backend-supabase', 'warn:backend-supabase'], lang);
      assert.match(f[0].message, /backend\/supabase\/migrations.*supabase\/migrations.*docs\/backend\.md/, lang);
    }
    assert.equal(loadBackendFacts(dirWith(['supabase/migrations/1_b.sql']), cfg(WEB_AUTH)).bothDirs, false);
  });
  test('a symlinked backend folder does not count (never followed out of the project)', () => {
    const root = dirWith([]);
    const outside = dirWith(['x.sql']);
    symlinkSync(outside, join(root, 'backend'));
    assert.equal(loadBackendFacts(root, cfg(WEB_AUTH)).dir, false);
  });
  test('names agree with the template: .env.example holds the variables the guide names', () => {
    const env = readFileSync(join(REPO_ROOT, 'templates', 'backend-supabase', '.env.example'), 'utf8');
    for (const n of ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY']) assert.ok(SUPABASE_VARIABLES.includes(n) && env.includes(n), n);
    assert.ok(readdirSync(join(REPO_ROOT, 'templates', 'backend-supabase', 'supabase', 'migrations')).some((n) => n.endsWith('.sql')));
  });
  test('runDoctor on a real web-auth project without a backend folder reports it (and runs the check)', async () => {
    const dir = project();
    patchJson(dir, 'teamwain.config.json', (c) => ({ ...c, app: { profile: 'web-auth' } }));
    const r = await runDoctor({ dir, json: false });
    assert.ok(r.findings.some((x) => x.id === 'backend-supabase' && x.level === 'error'), r.lines.join('\n'));
  });
});

describe('backend-supabase online', () => {
  test('all variables set and public: silent; only GET', async () => {
    const gh = fake(GOOD);
    assert.deepEqual(await checkBackendSupabaseOnline(gh, facts(WEB_AUTH, FULL)), []);
    assert.equal(gh.calls.length, SUPABASE_VARIABLES.length);
    assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
  });
  test('other profiles: no call at all', async () => {
    for (const app of [undefined, {}, { profile: 'expo' }]) {
      const gh = fake({});
      assert.deepEqual(await checkBackendSupabaseOnline(gh, facts(app, null)), []);
      assert.deepEqual(gh.calls, []);
    }
  });
  test('each missing variable = one error with the exact settings URL', async () => {
    for (const name of SUPABASE_VARIABLES) {
      const routes = { ...GOOD }; delete routes[V(name)];
      const f = await checkBackendSupabaseOnline(fake(routes), facts(WEB_AUTH, FULL));
      assert.deepEqual(ids(f), ['error:online-backend-supabase'], name);
      assert.ok(f[0].message.includes(name));
      assert.ok(f[0].message.includes('https://github.com/acme/demo/settings/variables/actions'));
    }
  });
  test('an empty variable = error; unreadable = warning (never a pass)', async () => {
    const empty = await checkBackendSupabaseOnline(fake({ ...GOOD, [V('SUPABASE_URL')]: { value: '  ' } }), facts(WEB_AUTH, FULL));
    assert.deepEqual(ids(empty), ['error:online-backend-supabase']);
    const denied = await checkBackendSupabaseOnline(fake({ ...GOOD, [V('SUPABASE_URL')]: status(403) }), facts(WEB_AUTH, FULL));
    assert.deepEqual(ids(denied), ['warn:online-backend-supabase']);
  });
  test('a SECRET key in a variable = error, and the value is never printed', async () => {
    // built from parts: this file itself must pass the secret scan of the repo
    const body = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123';
    const secrets = [['sb', 'secret', body].join('_'), ['sbp', body.toLowerCase()].join('_'), ['ey' + 'JhbGciOiJIUzI1NiJ9', 'payload', 'sig'].join('.')];
    for (const v of secrets) {
      const f = await checkBackendSupabaseOnline(fake({ ...GOOD, [V('SUPABASE_PUBLISHABLE_KEY')]: { value: v } }), facts(WEB_AUTH, FULL));
      assert.deepEqual(ids(f), ['error:online-backend-supabase']);
      assert.ok(!JSON.stringify(f).includes(v), 'value leaked');
    }
  });
  test('the publishable value never appears in any output', async () => {
    const f = await checkBackendSupabaseOnline(fake({ ...GOOD, [V('SUPABASE_URL')]: status(404) }), facts(WEB_AUTH, FULL));
    assert.ok(!JSON.stringify(f).includes(PUBLIC));
    assert.ok(!JSON.stringify(f).includes('abcdefghijklmnopqrst'));
  });
  test('texts exist in cs and de (no key falls through)', async () => {
    const en = await checkBackendSupabaseOnline(fake({}), facts(WEB_AUTH, FULL));
    const off = checkBackendSupabase(facts(WEB_AUTH, { dir: false, migrations: false, envExample: false }));
    for (const lang of ['cs', 'de']) {
      const f = await checkBackendSupabaseOnline(fake({}), { ...facts(WEB_AUTH, FULL), tr: translator(lang) });
      const o = checkBackendSupabase({ ...facts(WEB_AUTH, { dir: false, migrations: false, envExample: false }), tr: translator(lang) });
      for (const [i, x] of f.entries()) { assert.ok(!x.message.startsWith('doctor.'), lang); assert.notEqual(x.message, en[i].message, lang); }
      for (const [i, x] of o.entries()) { assert.ok(!x.message.startsWith('doctor.'), lang); assert.notEqual(x.message, off[i].message, lang); }
    }
  });
  test('mutation: a check that ignores a missing variable would turn this red', async () => {
    const routes = { ...GOOD }; delete routes[V('SUPABASE_PUBLISHABLE_KEY')];
    const f = await checkBackendSupabaseOnline(fake(routes), facts(WEB_AUTH, FULL));
    assert.equal(f.filter((x) => x.level === 'error').length, 1);
  });
});
