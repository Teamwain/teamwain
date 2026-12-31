// T146 (#1325): `teamwain office files` in a project as the setup wizard leaves it, and what the project says until it was used. OFFLINE, invented names only.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main } from '#bin/commands/office.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { minimalLockfile, minimalPackageJson } from '#core/init/node-project.mjs';
import { guardApp } from '#core/security/internal-guard.mjs';
import { APP_IDEA_MARK } from '#core/setup/office-idea.mjs';
import { ADDRESS_FILE, STARTER_INTERNAL_DIR, starterWebFiles } from '#core/template/starter-web.mjs';
import { databaseBlock } from '../record.mjs';
import { ADMIN } from './fake-cloudflare.mjs';
import { APP, project, ready } from './fake-project.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'office-files-')); after(() => rmSync(tmp, { recursive: true, force: true })); let count = 0;
const put = (dir, path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
const all = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort().map((f) => [f.slice(dir.length + 1), readFileSync(f, 'latin1')]));
const LOCK = ['access-jwt', 'ask', 'body', 'index', 'locked'].map((n) => `src/${n}.mjs`), REPO = 'acme/stock';
/** A project of the wizard: the web starter and the settings. */
function made({ profile = 'web-pwa', appName = 'Sklad & "díly"', app = true } = {}) {
  const dir = join(tmp, `p-${count += 1}`); mkdirSync(dir);
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...starterConfig({ repo: REPO, language: 'cs' }), app: { profile } }));
  if (app) for (const [path, { data }] of starterWebFiles({ appName, profile, lang: 'cs', repo: REPO })) put(dir, path, data);
  return dir;
}
const files = async (dir, ...more) => { const said = [], code = await main(['files', '--dir', dir, '--lang', 'en', ...more], { env: {}, write: (l) => said.push(l) }); return { code, text: said.join('\n') }; };
/** What the AI does after it: the screens are moved, the old code and its build are gone. */
function convert(dir) {
  for (const path of ['src/core', 'src/ui', 'src/main.tsx', 'src/vite-env.d.ts', 'index.html', 'vite.config.ts', 'tsconfig.json']) rmSync(join(dir, path), { recursive: true });
  put(dir, 'package.json', minimalPackageJson(REPO)); put(dir, 'package-lock.json', minimalLockfile(REPO));
}

describe('teamwain office files', () => {
  test('in a project of the wizard: the base goes in, nothing is written over, what is in the way is named; run again nothing changes', async () => {
    const dir = made(), before = all(dir), one = await files(dir), now = all(dir); assert.equal(one.code, 1);
    assert.ok(ADDRESS_FILE in before && !(ADDRESS_FILE in now)); assert.match(one.text, /Deleted[^\n]*wrangler\.jsonc/); // CH43: the untouched settings of a personal address make way for those of the company
    for (const [path, text] of Object.entries(before)) if (path !== ADDRESS_FILE) assert.equal(now[path], text, path);
    assert.deepEqual(Object.keys(now).filter((p) => !(p in before)).sort(), ['public/index.html', 'src/app.mjs', 'wrangler.toml', ...LOCK].sort());
    for (const path of [...LOCK, 'wrangler.toml']) assert.deepEqual(readFileSync(join(dir, path)), readFileSync(join(STARTER_INTERNAL_DIR, path)), path);
    assert.match(readFileSync(join(dir, 'public/index.html'), 'utf8'), /<html lang="cs">[^]*<title>Sklad &amp; &quot;díly&quot;<\/title>/);
    assert.match(one.text, /package\.json: "(?:dev)?[dD]ependencies" is not allowed/); assert.ok(one.text.includes(minimalPackageJson(REPO)) && one.text.includes(minimalLockfile(REPO))); const guide = /gets from the company: (.+)$/m.exec(one.text)[1]; assert.ok(existsSync(guide), guide);
    const two = await files(dir); assert.equal(two.code, 1); assert.deepEqual(all(dir), now); assert.doesNotMatch(two.text, /Written/);
  });
  test('CH43: the settings an older version wrote (another date, other notes) go away too, and the person hears about their own account', async () => {
    const dir = made(), old = readFileSync(join(dir, ADDRESS_FILE), 'utf8').replace(/"compatibility_date": "[\d-]+"/, '"compatibility_date": "2026-01-02"').replace(/^\/\/ The permanent address .*$/m, '// The permanent address of an older version.');
    put(dir, ADDRESS_FILE, old); const r = await files(dir);
    assert.equal(existsSync(join(dir, ADDRESS_FILE)), false); assert.match(r.text, /wrangler\.jsonc.*(?:osobním účtu|personal Cloudflare account)/);
  });
  test('CH43: settings of the address somebody changed are not deleted, the guard names them', async () => {
    const dir = made(), mine = `${readFileSync(join(dir, ADDRESS_FILE), 'utf8')}// mine\n`; put(dir, ADDRESS_FILE, mine); const r = await files(dir); assert.equal(r.code, 1); assert.equal(readFileSync(join(dir, ADDRESS_FILE), 'utf8'), mine); assert.doesNotMatch(r.text, /Deleted/);
  });
  test('each thing in the way alone is still said; without them the command ends well and so does the guard of the real deploy, also with the database', async () => {
    const dir = made(); await files(dir); convert(dir); const done = await files(dir); assert.equal(done.code, 0, done.text);
    const own = join(tmp, 'broken'), broken = async (fn) => { rmSync(own, { recursive: true, force: true }); cpSync(dir, own, { recursive: true }); fn(); return files(own); };
    for (const [path, text, why] of [['src/old.ts', 'x', /src\/old\.ts/], ['.npmrc', 'x', /\.npmrc/], ['wrangler.toml', 'name = "x"\n', /main is missing/], ['wrangler.json', '{}', /only settings file/]]) { const r = await broken(() => put(own, path, text)); assert.equal(r.code, 1, path); assert.match(r.text, why); assert.doesNotMatch(r.text, /check before the deploy passes/); }
    const id = '11111111-1111-4111-8111-111111111111', toml = readFileSync(join(dir, 'wrangler.toml'), 'utf8'); put(dir, 'wrangler.toml', `${toml}\n${databaseBlock({ name: 'other-name', id })}\n`); assert.equal((await files(dir)).code, 0, 'with the number of the database it still ends well');
    const card = { app: dir, out: join(tmp, 'ready'), branch: 'main', name: 'other-name', team: 'acme-test.cloudflareaccess.com', aud: 'a'.repeat(64), d1: [id], r2: [] }; assert.equal(guardApp(card, { SKIP_DEPENDENCY_INSTALL: '1', WORKERS_CI_BRANCH: 'main' }).name, 'other-name', 'whatever name the app gets in the address');
  });
  test('a lock file with other content: nothing at all is written; the code and the page of the app are left alone', async () => {
    const dir = made(); put(dir, 'src/index.mjs', 'mine'); const before = all(dir), r = await files(dir); assert.equal(r.code, 1); assert.match(r.text, /Nothing was written[^]*src\/index\.mjs/); assert.deepEqual(all(dir), before);
    const own = made({ app: false }); put(own, 'src/app.mjs', 'export const handleApp = 1;'); put(own, 'public/index.html', 'mine'); const kept = await files(own); assert.equal(kept.code, 0, kept.text); assert.match(kept.text, /left alone: public\/index\.html, src\/app\.mjs/); assert.equal(readFileSync(join(own, 'public/index.html'), 'utf8'), 'mine');
  });
  test('T245: an older app without `ask.mjs` gets the new lock the way the guide says, and its own code stays', async () => {
    const dir = made({ app: false }); await files(dir); rmSync(join(dir, 'src/ask.mjs')); put(dir, 'src/index.mjs', 'the lock of an older version'); put(dir, 'src/app.mjs', 'export const handleApp = 1;');
    const one = await files(dir); assert.equal(one.code, 1); assert.match(one.text, /something else there: src\/index\.mjs\./); assert.ok(!existsSync(join(dir, 'src/ask.mjs')));
    rmSync(join(dir, 'src/index.mjs')); const two = await files(dir); assert.equal(two.code, 0, two.text); assert.match(two.text, /Written: src\/ask\.mjs, src\/index\.mjs/); assert.equal(readFileSync(join(dir, 'src/app.mjs'), 'utf8'), 'export const handleApp = 1;');
  });
  test('a link out of the project is not followed', async () => {
    const dir = made({ app: false }), out = join(tmp, 'outside'); mkdirSync(out); symlinkSync(out, join(dir, 'src')); const r = await files(dir); assert.equal(r.code, 1); assert.deepEqual(readdirSync(out), []); assert.ok(!existsSync(join(dir, 'wrangler.toml')));
  });
  test('an app with its own sign-in, or not for the web: one sentence, nothing is written', async () => {
    for (const profile of ['web-auth', 'expo']) { const dir = made({ profile, app: false }), before = all(dir), r = await files(dir); assert.equal(r.code, 1); assert.match(r.text, /^We cannot get an app of this kind[^\n]*$/); assert.deepEqual(all(dir), before); }
  });
  test('the kind is not in the settings, or the files say another one: why, and nothing is written', async () => {
    const none = made({ app: false }); put(none, 'manage.py', 'x'); writeFileSync(join(none, 'teamwain.config.json'), JSON.stringify(starterConfig({ repo: REPO, language: 'cs' }))); const was = all(none), said = await files(none); assert.equal(said.code, 1); assert.match(said.text, /^The settings of the project do not say what kind[^\n]*app\.profile[^\n]*$/); assert.deepEqual(all(none), was);
    const expo = JSON.stringify({ dependencies: { expo: '1.0.0' } }), auth = JSON.stringify({ dependencies: { '@supabase/supabase-js': '1.0.0' } });
    for (const [path, text, why] of [['manage.py', 'x', 'manage\\.py'], ['app.py', 'x', 'app\\.py'], ['index.php', 'x', 'index\\.php'], ['index.PHP', 'x', 'index\\.PHP'], ['pubspec.yaml', 'x', 'pubspec\\.yaml'], ['go.mod', 'x', 'go\\.mod'], ['Shop.csproj', 'x', 'Shop\\.csproj'], ['package.json', expo, 'package\\.json'], ['package.json', auth, 'package\\.json, @supabase/\\*']]) { const dir = made({ app: false }); put(dir, path, text); const before = all(dir), r = await files(dir); assert.equal(r.code, 1, path); assert.match(r.text, new RegExp(`^By ${why} this is not a web app[^\\n]*$`)); assert.deepEqual(all(dir), before, path); }
    const deep = made({ app: false }); put(deep, 'tools/requirements.txt', 'x'); assert.equal((await files(deep)).code, 0, 'a helper in a folder is no other app');
  });
  test('filled in wrong, the deploy would refuse it: said here already; not filled in yet is all right', async () => {
    const dir = made({ app: false }); assert.equal((await files(dir)).code, 0, 'nothing is filled in'); const file = join(dir, 'wrangler.toml'), toml = readFileSync(file, 'utf8'), id = '11111111-1111-4111-8111-111111111111', d1 = (value) => `${toml}\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "stock"\ndatabase_id = "${value}"\n`, r2 = (value) => `${toml}\n[[r2_buckets]]\nbinding = "FILES"\nbucket_name = "${value}"\n`;
    const set = (from, to) => { assert.ok(toml.includes(`"${from}"`)); return toml.replace(`"${from}"`, `"${to}"`); };
    for (const [text, why] of [[set('SET_APP_SLUG', 'Bad Name!'), 'name = "Bad Name!"'], [set('SET_APP_SLUG', 'company-desk'), 'name = "company-desk"'], [set('SET_APP_SLUG', ''), 'name = ""'], [set('SET_TEAM_DOMAIN', 'acme'), 'TEAM_DOMAIN = "acme"'], [set('SET_ACCESS_AUD', 'x'), 'ACCESS_AUD = "x"'], [d1('not-a-number'), 'database_id = "not-a-number"'], [r2('No'), 'bucket_name = "No"']]) { writeFileSync(file, text); const r = await files(dir); assert.equal(r.code, 1, why); assert.ok(r.text.includes(`wrangler.toml: ${why}`), r.text); assert.doesNotMatch(r.text, /check before the deploy passes/); }
    for (const text of [set('SET_APP_SLUG', 'stock'), set('SET_TEAM_DOMAIN', 'acme-test.cloudflareaccess.com'), set('SET_ACCESS_AUD', 'a'.repeat(64)), d1(id), d1('SET_DATABASE_ID'), r2('stock-files')]) { writeFileSync(file, text); const r = await files(dir); assert.equal(r.code, 0, r.text); }
  });
  test('the sign $ in the name of the app stays as it was typed', async () => {
    for (const [name, html] of [['Rock $& Roll', 'Rock $&amp; Roll'], ['A$$AP', 'A$$AP'], ["$1 $` $'", '$1 $` $&#39;']]) { const dir = made({ app: false }); assert.equal((await files(dir, '--title', name)).code, 0, name); assert.ok(readFileSync(join(dir, 'public/index.html'), 'utf8').includes(`<title>${html}</title>`), name); assert.equal(JSON.parse(starterWebFiles({ appName: name }).get('public/manifest.webmanifest').data).name, name); }
  });
  test('the name: asked for, of the app, of the project; the language of the project; too long = the usage', async () => {
    const title = (dir) => /<title>(.*)<\/title>/.exec(readFileSync(join(dir, 'public/index.html'), 'utf8'))[1], a = made(), b = made({ app: false }); await files(a, '--title', 'Jiná'); assert.equal(title(a), 'Jiná'); await files(b); assert.equal(title(b), 'stock');
    const said = []; assert.equal(await main(['files', '--dir', b], { env: {}, write: (l) => said.push(l) }), 0); assert.match(said.join(), /kontrola před nasazením projde/); assert.equal((await files(b, '--title', 'x'.repeat(81))).code, 2);
  });
});

describe('what the project says about the app', () => {
  const state = (text) => JSON.parse(Buffer.from(/^<!-- teamwain-office v1 (\S+) -->/.exec(text)[1], 'base64url'));
  test('the app works and is not ready for the colleagues: the prepared idea instead of "no first version"; nothing is made, and once the file is there, the plan comes', async () => {
    const s = await ready(); delete s.files.main['wrangler.toml']; s.versions = 2; await s.hand(APP); assert.equal(state(s.last()).convert, true); assert.doesNotMatch(s.last(), /first version/); assert.match(s.last(), /do not move by themselves/);
    const url = new URL(/\[the prepared idea\]\((\S+)\)/.exec(s.last())[1]); assert.equal(url.origin + url.pathname, 'https://github.com/acme/stock/issues/new'); assert.equal(url.searchParams.get('labels'), 'teamwain:idea'); assert.ok(url.searchParams.get('body').startsWith(`${APP_IDEA_MARK}\n\n`)); assert.match(url.searchParams.get('body'), /`teamwain office files`/);
    await s.say('yes'); assert.equal(state(s.last()).convert, true); assert.deepEqual(s.cf.log, [], 'Cloudflare is not even asked'); s.files.main['wrangler.toml'] = 'name = "stock"\n'; await s.say('yes'); assert.match(s.last(), /The plan/);
    const early = await ready(); delete early.files.main['wrangler.toml']; await early.hand(APP); assert.match(early.last(), /does not have its first version yet/); assert.equal(state(early.last()).early, true);
  });
  test('an app with its code beside `src/` has its first version too; without a kind in the settings the project says what is missing', async () => {
    const s = await ready(); delete s.files.main['wrangler.toml']; s.elsewhere.app = 1; await s.hand(APP); assert.equal(state(s.last()).convert, true);
    const none = await ready({ config: { app: undefined } }); delete none.files.main['wrangler.toml']; none.versions = 2; none.cf.log.length = 0; await none.hand(APP); assert.equal(state(none.last()).cannot, true); assert.match(none.last(), /do not say what kind of app[^]*`app\.profile`/); assert.deepEqual(none.cf.log, []);
  });
  test('an app with its own sign-in: said already before the desk that was wanted for it, nothing is made; the desk alone goes on', async () => {
    const config = { app: { profile: 'web-auth' } }, s = project({ config, keys: {} }); await s.label(s.issue(`what: setup\nnext: app\nadmin: ${ADMIN}`)); assert.equal(state(s.last()).cannot, true); assert.match(s.last(), /We cannot get an app of this kind/);
    await s.say('yes'); assert.equal(state(s.last()).cannot, true); assert.deepEqual(s.cf.log, []); await s.hand(APP); assert.equal(state(s.last()).cannot, true); assert.deepEqual(s.cf.log, []);
    const desk = project({ config }); await desk.label(desk.issue(`what: setup\nadmin: ${ADMIN}`)); assert.match(desk.last(), /The plan/);
    const done = await ready({ config }); await done.hand(APP); assert.match(done.last(), /The plan/, 'somebody has made it ready by hand');
  });
});
