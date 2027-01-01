// T14g6 (#384): the starter of the profile `web-auth` (web starter + sign-in overlay + Supabase backend template): structure, no secret key, bootstrap, hostile name, mutations.
// OFFLINE: the lockfile maker is a fake; no network, no Docker. The app's own tests (src/core) run in a rendered copy.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stagedInit } from '#core/setup/ci.mjs';
import { scanText } from '#core/security/secrets.mjs';
import { t } from '#core/i18n/index.mjs';
import { rlsProblems } from '#core/backend/rls-check.mjs';
import { STARTER_AUTH_DIR, STARTER_LOCK, STARTER_PACKAGE, STARTER_WEB_DIR, SUPABASE_JS, planStarterWrites, starterWebFiles, withSupabase } from '../starter-web.mjs';
import { starterLines } from '../advisor.mjs';

const runner = await import(new URL('../../../templates/backend-supabase/tests/run-rls.mjs', import.meta.url).href); // loaded by URL: core must not import a relative path that leaves core/
const { createCluster, findPostgresBin, migrationSql, runRlsTests } = runner;

const { checkDir } = await import(pathToFileURL(join(STARTER_WEB_DIR, 'scripts', 'check-starter.mjs')).href);
const BASE = { repo: 'acme/demo', ref: 'v1.2.3', sessions: 'claude-routines', packageJson: 'create', deploy: 'pages' };
const fakeLock = (text) => `{"lockfileVersion":3,"fake":${JSON.stringify(JSON.parse(text).name)}}\n`;
const dirs = [];
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 't14g6-')); dirs.push(d); return d; };
const read = (d, rel) => readFileSync(join(d, rel), 'utf8');
const run = (dir, extra = {}) => stagedInit({ ...BASE, dir, lockfile: fakeLock, app: { profile: 'web-auth' }, appName: 'Nákupy', ...extra });
const childEnv = () => { const { NODE_TEST_CONTEXT, ...rest } = process.env; return { ...rest, NODE_NO_WARNINGS: '1' }; };
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const renderTo = (dir, opts) => { for (const [rel, f] of starterWebFiles(opts)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), f.data); } return dir; };
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe('the web-auth starter as shipped', () => {
  test('it is the web starter plus the overlay plus backend/: the shared files are not duplicated, the overlay files replace the starter\'s', () => {
    const base = starterWebFiles({ appName: 'X' });
    const auth = starterWebFiles({ appName: 'X', profile: 'web-auth' });
    for (const rel of ['public/sw.js', 'src/ui/ErrorGate.tsx', 'src/core/payments.ts', 'src/core/items.ts', 'scripts/check-starter.mjs']) assert.ok(Buffer.from(auth.get(rel).data).equals(Buffer.from(base.get(rel).data)), `${rel} is shared, byte for byte`);
    const overlay = walk(STARTER_AUTH_DIR).map((p) => p.slice(STARTER_AUTH_DIR.length + 1));
    for (const rel of overlay) assert.ok(auth.has(rel), rel);
    for (const rel of ['src/ui/App.tsx', 'README.en.md']) assert.notEqual(auth.get(rel).data.toString(), base.get(rel).data.toString(), `${rel} is replaced by the overlay`);
    for (const rel of ['src/core/auth.ts', 'src/core/lists.ts', 'src/ui/backend.ts', 'src/ui/SignIn.tsx', 'src/ui/Lists.tsx', 'src/ui/DemoMode.tsx', 'src/core/members.ts', 'src/ui/Sharing.tsx', 'src/ui/SharePanel.tsx', '.env.example', 'backend/supabase/seed.sql', 'backend/tests/rls.sql', 'backend/tests/run-rls.mjs', 'backend/.env.example']) assert.ok(auth.has(rel), rel);
    assert.ok([...auth.keys()].some((k) => /^backend\/supabase\/migrations\/.+\.sql$/.test(k)));
    for (const rel of base.keys()) assert.ok(auth.has(rel), `${rel} is kept`);
  });

  test('package.json: the Supabase client is pinned to an exact version, nothing else is added', () => {
    const pkg = JSON.parse(starterWebFiles({ appName: 'X', profile: 'web-auth' }).get(STARTER_PACKAGE).data);
    assert.equal(pkg.dependencies[SUPABASE_JS.name], SUPABASE_JS.version);
    assert.match(SUPABASE_JS.version, /^\d+\.\d+\.\d+$/, 'exact version, no range');
    assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@supabase/supabase-js', 'preact']);
    assert.ok(!('@supabase/supabase-js' in JSON.parse(starterWebFiles({ appName: 'X' }).get(STARTER_PACKAGE).data).dependencies), 'web-pwa is unchanged');
    assert.equal(JSON.parse(withSupabase('{"dependencies":{"@supabase/supabase-js":"2.0.0"}}')).dependencies['@supabase/supabase-js'], '2.0.0', 'an existing entry is kept');
  });

  test('a rendered web-auth starter passes the starter checks (manifest, service worker, src/core free of the UI)', () => {
    const dir = renderTo(fresh(), { appName: 'Nákupy', profile: 'web-auth' });
    assert.deepEqual(checkDir(dir), []);
  });

  test('src/core of the app has its own green tests (auth, lists, and the starter\'s)', () => {
    const dir = renderTo(fresh(), { appName: 'Nákupy', profile: 'web-auth' });
    const out = execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/auth.test.ts', 'src/core/lists.test.ts', 'src/core/members.test.ts', 'src/core/items.test.ts'], { cwd: dir, encoding: 'utf8', env: childEnv() });
    assert.match(out, /# fail 0/);
    assert.match(out, /# tests 1\d|# tests [2-9]\d/);
  });

  test('texts exist in en, cs and de with the same keys, and none is empty', () => {
    const script = "import('./src/ui/auth-texts.ts').then((m) => console.log(JSON.stringify(Object.fromEntries(Object.entries(m.AUTH_TEXTS).map(([k, v]) => [k, v])))))";
    const dir = renderTo(fresh(), { profile: 'web-auth' });
    const all = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '-e', script], { cwd: dir, encoding: 'utf8', env: childEnv() }));
    assert.deepEqual(Object.keys(all).sort(), ['cs', 'de', 'en']);
    assert.deepEqual(Object.keys(all.cs).sort(), Object.keys(all.en).sort());
    assert.deepEqual(Object.keys(all.de).sort(), Object.keys(all.en).sort());
    for (const lang of Object.keys(all)) for (const [k, v] of Object.entries(all[lang])) assert.ok(String(v).trim().length > 2, `${lang}.${k}`);
    // every key the UI reads exists (texts of ./texts.ts or of ./auth-texts.ts)
    const ui = ['SignIn.tsx', 'Lists.tsx', 'DemoMode.tsx', 'App.tsx', 'Sharing.tsx', 'SharePanel.tsx'].map((f) => read(dir, `src/ui/${f}`)).join('\n');
    const known = new Set([...Object.keys(all.en), 'title', 'placeholder', 'add', 'remove', 'open', 'empty', 'saveFailed', 'pay', 'thanks', 'thanksHint', 'dismiss']);
    for (const m of ui.matchAll(/\bt\.([A-Za-z]+)\b/g)) assert.ok(known.has(m[1]), `text key ${m[1]} is used by the UI but not defined`);
  });

  test('no secret in the starter: the secret scan finds nothing in the sources, no key is written in, the app reads only VITE_ public values', () => {
    for (const [rel, f] of starterWebFiles({ appName: 'X', profile: 'web-auth' })) {
      if (!/\.(json|md|tsx?|css|html|mjs|js|sql|example)$/.test(rel) && !rel.endsWith('.env.example')) continue;
      assert.deepEqual(scanText(String(f.data)).map((x) => x.type ?? x.rule ?? 'finding'), [], rel);
    }
    const ui = [...starterWebFiles({ profile: 'web-auth' })].filter(([rel]) => /^src\/ui\/(?!.*\.test\.).*\.tsx?$/.test(rel)).map(([, f]) => String(f.data)).join('\n');
    assert.match(ui, /VITE_SUPABASE_URL/); assert.match(ui, /VITE_SUPABASE_PUBLISHABLE_KEY/);
    assert.doesNotMatch(ui, /service_role|sb_secret_[A-Za-z0-9]|SERVICE_ROLE|process\.env/);
    const env = String(starterWebFiles({ profile: 'web-auth' }).get('.env.example').data);
    assert.match(env, /^VITE_SUPABASE_URL=$/m); assert.match(env, /^VITE_SUPABASE_PUBLISHABLE_KEY=$/m);
    assert.ok(String(starterWebFiles({ profile: 'web-auth' }).get('.gitignore').data).split('\n').includes('.env'), 'the real .env is git-ignored');
  });

  test('the backend part is the template: migrations keep RLS on every table; the README paths point into the project', () => {
    const files = starterWebFiles({ profile: 'web-auth' });
    const sql = [...files].filter(([rel]) => /^backend\/supabase\/migrations\/.+\.sql$/.test(rel)).map(([, f]) => String(f.data)).join('\n');
    assert.deepEqual(rlsProblems(sql), []);
    const readme = String(files.get('backend/README.en.md').data);
    assert.ok(!readme.includes('templates/backend-supabase/'), 'no path of the factory repository in the project');
    assert.match(readme, /node backend\/tests\/run-rls\.mjs/);
  });

  test('the app builds without any env: demo mode is chosen by a value, not by a crash (the client is made lazily, only with a valid config)', () => {
    const backend = String(starterWebFiles({ profile: 'web-auth' }).get('src/ui/backend.ts').data);
    assert.match(backend, /if \(!CONFIG\.ok\) return null/);
    const app = String(starterWebFiles({ profile: 'web-auth' }).get('src/ui/App.tsx').data);
    assert.match(app, /CONFIG\.ok \? <Account \/> : <DemoMode/);
  });
});

describe('web-auth in the bootstrap', () => {
  test('the starter and backend/ are written, with the package + lockfile, and the comment names the web-auth sentence', () => {
    const d = fresh();
    const r = run(d);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(r.starter.status, 'written');
    for (const rel of ['index.html', 'src/ui/SignIn.tsx', 'src/core/auth.ts', 'backend/supabase/seed.sql', 'backend/tests/rls.sql', 'backend/.env.example', '.env.example']) assert.ok(existsSync(join(d, rel)), rel);
    const pkg = JSON.parse(read(d, STARTER_PACKAGE));
    assert.equal(pkg.dependencies[SUPABASE_JS.name], SUPABASE_JS.version);
    assert.ok(pkg.scripts.check && pkg.scripts['check:full']);
    assert.match(read(d, STARTER_LOCK), /"fake":"nakupy"/);
    assert.equal(JSON.parse(read(d, 'public/manifest.webmanifest')).name, 'Nákupy');
    assert.ok(r.files.includes('backend/supabase/seed.sql') && r.files.includes(STARTER_PACKAGE));
    for (const lang of ['en', 'cs', 'de']) {
      const text = starterLines(r.starter, lang).join('\n');
      assert.ok(text.includes('backend/'), lang);
      assert.notEqual(text, starterLines({ ...r.starter, profile: 'web-pwa' }, lang).join('\n'), `${lang}: its own sentence`);
    }
    assert.match(t('setup.ci.starterWrittenAuth', { count: 3 }, 'en'), /3 files/);
  });

  test('a second run changes nothing; a file that is there is never overwritten (named when it differs); no workflow is written', () => {
    const d = fresh();
    assert.equal(run(d).code, 0);
    const plan = planStarterWrites({ root: d, profile: 'web-auth', appName: 'Nákupy', repo: BASE.repo, lockfile: () => { throw new Error('must not be asked'); } });
    assert.equal(plan.status, 'nothing'); assert.deepEqual(plan.skipped, []);
    const d2 = fresh();
    mkdirSync(join(d2, 'backend/supabase'), { recursive: true });
    writeFileSync(join(d2, 'backend/supabase/seed.sql'), '-- mine');
    mkdirSync(join(d2, 'src/ui'), { recursive: true });
    writeFileSync(join(d2, 'src/ui/App.tsx'), 'mine');
    const p2 = planStarterWrites({ root: d2, profile: 'web-auth', lockfile: fakeLock });
    assert.ok(p2.skipped.includes('backend/supabase/seed.sql') && p2.skipped.includes('src/ui/App.tsx'));
    assert.ok(!p2.files.has('backend/supabase/seed.sql') && !p2.files.has('src/ui/App.tsx'));
    assert.ok(p2.files.has('backend/tests/rls.sql'), 'the rest is still written');
    assert.ok([...starterWebFiles({ profile: 'web-auth' }).keys()].every((k) => !k.startsWith('.github/workflows/')));
  });

  test('no lockfile can be made -> nothing of the starter and of backend/ is written, the comment says so', () => {
    const d = fresh();
    const r = run(d, { lockfile: () => { throw new Error('npm offline'); } });
    assert.equal(r.code, 0);
    assert.equal(r.starter.status, 'failed');
    assert.ok(!existsSync(join(d, 'backend')) && !existsSync(join(d, 'src/ui/SignIn.tsx')));
  });

  test('web-pwa gets neither the overlay nor backend/ (the profiles stay apart)', () => {
    const d = fresh();
    assert.equal(run(d, { app: { profile: 'web-pwa' } }).code, 0);
    assert.ok(!existsSync(join(d, 'backend')) && !existsSync(join(d, 'src/ui/SignIn.tsx')) && !existsSync(join(d, '.env.example')));
    assert.ok(!('@supabase/supabase-js' in JSON.parse(read(d, STARTER_PACKAGE)).dependencies));
  });

  test('a hostile app name stays text: it reaches no path, no command and no unescaped HTML / JSON', () => {
    const name = `"><script>alert(1)</script> \${x} ' \\ ../../etc`;
    const files = starterWebFiles({ appName: name, profile: 'web-auth' });
    assert.ok(!String(files.get('index.html').data).includes('<script>alert'));
    for (const rel of ['public/manifest.webmanifest', STARTER_PACKAGE]) assert.doesNotThrow(() => JSON.parse(files.get(rel).data), rel);
    assert.match(JSON.parse(files.get(STARTER_PACKAGE).data).name, /^[a-z0-9-]+$/);
    for (const rel of files.keys()) assert.ok(!rel.includes('..') && !rel.startsWith('/'), rel);
    assert.ok(String(files.get('README.en.md').data).startsWith('# "><script>'), 'in a README the name is plain text');
  });
});

describe('mutations: switching a protection off makes a test fail', () => {
  const auth = async () => import(pathToFileURL(join(STARTER_AUTH_DIR, 'src/core/auth.ts')).href);
  test('the app refuses a secret key; a copy of the check without that refusal accepts it', async () => {
    const { readSupabaseConfig } = await auth();
    const env = { url: 'https://abcdefgh.supabase.co', key: 'sb_secret_abc123' };
    assert.equal(readSupabaseConfig(env).ok, false);
    const src = readFileSync(join(STARTER_AUTH_DIR, 'src/core/auth.ts'), 'utf8');
    const mutated = src.replace("if (/^sb_secret_/.test(key) || /^sbp_/.test(key) || jwtRole(key) === 'service_role') return { ok: false, reason: 'secret-key' };", '');
    assert.notEqual(mutated, src, 'the refusal line exists (the mutation applies)');
    const dir = fresh();
    writeFileSync(join(dir, 'auth.ts'), mutated);
    const out = execFileSync(process.execPath, ['--experimental-strip-types', '-e', `import('./auth.ts').then((m) => console.log(JSON.stringify(m.readSupabaseConfig(${JSON.stringify(env)}))))`], { cwd: dir, encoding: 'utf8', env: childEnv() });
    assert.equal(JSON.parse(out).reason, 'bad-key', 'without the refusal the secret key is no longer reported as such (the test of the template would fail)');
  });

  test('the secret scan catches a secret key put into the app source (mutation of the shipped file)', () => {
    const src = String(starterWebFiles({ profile: 'web-auth' }).get('src/ui/backend.ts').data);
    const planted = `${src}\nconst key = 'sb_secret_${'a1b2c3d4e5f6'.repeat(3)}';\n`;
    assert.ok(scanText(planted).length > 0, 'the gate would stop it');
    assert.equal(scanText(src).length, 0);
  });

  test('a missing RLS in the shipped migration is reported (the backend gate is the same one)', () => {
    const sql = [...starterWebFiles({ profile: 'web-auth' })].filter(([rel]) => /migrations\/.+\.sql$/.test(rel)).map(([, f]) => String(f.data)).join('\n');
    assert.deepEqual(rlsProblems(sql), []);
    assert.notDeepEqual(rlsProblems(sql.replace(/alter table public\.items enable row level security;/, '')), []);
  });
});

describe('sharing a list (T14g8, #443)', () => {
  const files = starterWebFiles({ profile: 'web-auth' });
  const src = (rel) => String(files.get(rel).data);
  const memberSrc = () => readFileSync(join(STARTER_AUTH_DIR, 'src/core/members.ts'), 'utf8');

  test('the UI invites and removes through the one connection point; demo mode has the same panel and talks to no database', () => {
    assert.match(src('src/ui/Sharing.tsx'), /list_invites/);
    assert.match(src('src/ui/Sharing.tsx'), /list_member_emails/);
    assert.match(src('src/ui/Lists.tsx'), /accept_list_invites/);
    assert.match(src('src/ui/Lists.tsx'), /<Sharing /);
    assert.match(src('src/ui/DemoMode.tsx'), /<SharePanel/);
    assert.doesNotMatch(src('src/ui/DemoMode.tsx'), /client|supabase/i);
    assert.doesNotMatch(src('src/ui/SharePanel.tsx'), /supabase|\.from\(|\.rpc\(/i, 'the panel only shows; it never talks to the database');
  });

  test('no colour is written into the new UI (tokens only) and no key or secret is read there', () => {
    for (const rel of ['src/ui/Sharing.tsx', 'src/ui/SharePanel.tsx']) {
      assert.doesNotMatch(src(rel), /#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(|service_role|sb_secret_/, rel);
    }
  });

  test('mutation: a canRemoveMember that skips the owner check lets a member remove people, and the app\'s own test notices', () => {
    const mutated = memberSrc().replace("if (!isOwner(members, actorId)) return false;", '');
    assert.notEqual(mutated, memberSrc(), 'the check exists (the mutation applies)');
    const dir = fresh();
    for (const rel of ['src/core/members.ts', 'src/core/members.test.ts', 'src/core/auth.ts']) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), rel === 'src/core/members.ts' ? mutated : src(rel)); }
    let failed = false;
    try { execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/members.test.ts'], { cwd: dir, encoding: 'utf8', env: childEnv(), stdio: 'pipe' }); } catch { failed = true; }
    assert.ok(failed, 'without the owner check the tests fail');
  });

  test('mutation: a canRemoveMember that lets the last owner go is caught', () => {
    const mutated = memberSrc().replace("return target.role !== 'owner' || members.some((m) => m.role === 'owner' && m.id !== targetId);", 'return true;');
    assert.notEqual(mutated, memberSrc());
    const dir = fresh();
    for (const rel of ['src/core/members.ts', 'src/core/members.test.ts', 'src/core/auth.ts']) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), rel === 'src/core/members.ts' ? mutated : src(rel)); }
    assert.throws(() => execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/members.test.ts'], { cwd: dir, encoding: 'utf8', env: childEnv(), stdio: 'pipe' }));
  });

  const bin = findPostgresBin();
  const SKIP = bin ? false : 'no local Postgres server (initdb, pg_ctl, psql) found: database mutation tests skipped.';
  describe('the database protections, each switched off in turn (real Postgres)', { skip: SKIP }, () => {
    let cluster;
    const MIGRATION = migrationSql();
    before(() => { cluster = createCluster(bin); });
    after(() => cluster?.stop());
    const mutate = (label, from, to) => test(`mutation: ${label}`, () => {
      const m = MIGRATION.replace(from, to);
      assert.notEqual(m, MIGRATION, 'the protection exists in the migration (the mutation applies)');
      const res = runRlsTests(cluster, cluster.newDb(`t_inv_${label.replace(/\W+/g, '_').slice(0, 30)}`, { migration: m }));
      assert.equal(res.ok, false, `${label}: the RLS tests must fail`);
    });
    test('the shipped migrations pass all invitation scenarios', () => {
      const res = runRlsTests(cluster, cluster.newDb('t_inv_ok'));
      assert.ok(res.ok, res.output.slice(-600));
      assert.match(res.output, /ok - B joins the list by accepting the invitation/);
    });
    mutate('an unconfirmed e-mail may join', ' and u.email_confirmed_at is not null', '');
    mutate('anybody may invite, not only the owner', 'with check (public.is_list_owner(list_id) and invited_by = auth.uid())', 'with check (invited_by = auth.uid())');
    mutate('the last owner may be removed', 'using (role <> \'owner\' or public.has_other_owner(list_id, user_id))', 'using (true)');
    mutate('invitations are readable by every signed-in user', 'using (public.is_list_owner(list_id));\n\ncreate policy list_invites_insert', 'using (true);\n\ncreate policy list_invites_insert');
    mutate('member e-mails are shown to non-members', ' and public.is_list_member(target_list)', '');
  });
});
