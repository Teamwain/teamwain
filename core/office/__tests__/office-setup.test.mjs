// T103j (#1203): the office of a company in one go. OFFLINE: a made-up Cloudflare, invented names only. What wrangler makes of the four settings files is tried by hand with `wrangler deploy --dry-run`.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { helperEnv, main, runProgram } from '#bin/commands/office.mjs';
import { ALL_WORDS, LANGS, say } from '../words.mjs';
import { LINE_MAX, putOutBy } from '../app.mjs';
import { configs } from '../setup.mjs';
import { ACCOUNT, ADMIN, COMMIT, DEPLOY, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;
const dir = mkdtempSync(join(tmpdir(), 'office-')); after(() => rmSync(dir, { recursive: true, force: true }));
const office = async (cf, line, { io, local, lang = 'en', env = { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY } } = {}) => {
  const said = [], argv = line.match(/"[^"]*"|\S+/g).map((w) => w.replaceAll('"', '')), code = await main([...argv, '--lang', lang], { env, write: (l) => said.push(l), deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {}, dir, io, local } }), text = said.join('\n');
  for (const key of [TOKEN, DEPLOY]) assert.ok(!text.includes(key), 'a key is never shown'); assert.doesNotMatch(text, /undefined|null|\{\w+\}|\[object/);
  return { code, text };
};
const SETUP = `setup --admin ${ADMIN}`, app = (cf, name) => cf.apps.find((a) => a.name.includes(name)), rule = (cf, id) => cf.policies.find((p) => p.id === id);
const ready = async (options) => { const cf = fakeCloudflare(options); assert.equal((await office(cf, `${SETUP} --yes`)).code, 0); cf.log.length = 0; return cf; };

describe('office setup', () => {
  test('--help and an unknown word say how it is used, without asking for a key', async () => {
    const io = { askHidden: async () => { throw new Error('asked for the key'); }, close: () => {} }, cf = fakeCloudflare();
    for (const [line, code, said] of [['setup --help', 0, /^usage: teamwain office setup/], ['--help', 0, /^usage: /], [`${SETUP} --help`, 0, /^usage: /], [`${SETUP} --nonsense`, 2, /nonsense[^]*\nusage: /], ['setup', 2, /^usage: /]]) { const r = await office(cf, line, { io, env: {} }); assert.equal(r.code, code, line); assert.match(r.text, said, line); }
    assert.deepEqual(cf.log, []);
  });
  test('without --yes it only says what it would do', async () => {
    const cf = fakeCloudflare(), { code, text } = await office(cf, SETUP);
    assert.equal(code, 0); assert.deepEqual(cf.changed(), []); assert.match(text, /D1 people: would be made/); assert.match(text, /This is only a plan/);
  });
  test('an empty account: every lock is there before the code behind it, each key can do one thing, and it ends with the two addresses', async () => {
    const cf = fakeCloudflare(), { code, text } = await office(cf, `${SETUP} --yes`); assert.equal(code, 0, text);
    assert.match(text, /https:\/\/people-admin\.acme\.workers\.dev[^]*https:\/\/company-desk\.acme\.workers\.dev[^]*only when you let them into at least one app/);
    const at = (what) => { const i = cf.log.findIndex((l) => l.includes(what)); assert.ok(i >= 0, what); return i; };
    assert.ok(cf.log.lastIndexOf('POST /access/apps') < at('wrangler'), 'locks first'); assert.ok(at('migrations apply') < at('deploy -c wrangler.gate'));
    assert.deepEqual(cf.deployed, ['people-gate', 'company-core', 'people-admin', 'company-desk']);
    const [desk, admin] = [app(cf, 'desk'), app(cf, 'administration')], idp = (type) => cf.idps.find((p) => p.type === type);
    assert.deepEqual(desk.policies.map((p) => rule(cf, p.id).include), [[{ external_evaluation: { evaluate_url: 'https://people-gate.acme.workers.dev/evaluate', keys_url: 'https://people-gate.acme.workers.dev/keys' } }]]);
    assert.deepEqual(admin.policies.map((p) => rule(cf, p.id).include), [[{ cloudflare_account_member: { account_id: ACCOUNT } }]]);
    assert.deepEqual([desk.allowed_idps, admin.allowed_idps], [[idp('onetimepin').id], [idp('cloudflare').id]], 'an account at Cloudflare proves nothing about a colleague');
    assert.equal(idp('cloudflare').config.restrict_to_account_members, true);
    for (const a of cf.apps) assert.equal(a.destinations[0].worker_id, cf.workers.find((w) => w.name === (a === desk ? 'company-desk' : 'people-admin')).id);
    assert.deepEqual([...cf.secrets.get('company-core').keys()].sort(), ['CF_APPS', 'CF_DATA', 'OFFICE_SEAL', 'WATCH_SECRET']); assert.deepEqual([...cf.secrets.get('people-admin').keys()], ['OFFICE_SEAL']);
    assert.equal(cf.secrets.get('company-core').get('OFFICE_SEAL'), cf.secrets.get('people-admin').get('OFFICE_SEAL')); assert.equal(Buffer.from(cf.secrets.get('people-admin').get('OFFICE_SEAL'), 'base64').length, 32);
    assert.deepEqual(cf.tokens.map((t) => t.rights), [['Workers Scripts Write'], ['D1 Write']]);
    assert.deepEqual(cf.sql(cf.d1[0].uuid).prepare('SELECT key, value FROM settings ORDER BY key').all().map((r) => ({ ...r })), [{ key: 'copies_days', value: '90' }, { key: 'desk_aud', value: JSON.stringify(desk.aud) }, { key: 'lang', value: '"en"' }, { key: 'watch_token', value: JSON.stringify(cf.machines[0].id) }]);
    for (const secret of [...cf.secrets.values()].flatMap((m) => [...m.values()])) assert.ok(!text.includes(secret));
  });
  test('again: nothing is made twice, the language and the keys stay; --renew makes new keys and removes the old ones', async () => {
    const cf = await ready(), before = JSON.stringify([cf.apps, cf.policies, cf.workers, cf.d1, cf.machines]), keys = new Map(cf.secrets.get('company-core'));
    assert.equal((await office(cf, `${SETUP} --yes`, { lang: 'de' })).code, 0);
    assert.deepEqual(cf.changed().filter((l) => !l.startsWith('wrangler')), []); assert.equal(JSON.stringify([cf.apps, cf.policies, cf.workers, cf.d1, cf.machines]), before); assert.deepEqual(cf.secrets.get('company-core'), keys);
    assert.equal(cf.sql(cf.d1[0].uuid).prepare("SELECT value FROM settings WHERE key = 'lang'").get().value, '"en"');
    assert.equal((await office(cf, `${SETUP} --renew --yes`)).code, 0); assert.equal(cf.tokens.length, 2);
    for (const k of ['CF_APPS', 'CF_DATA', 'WATCH_SECRET']) assert.notEqual(cf.secrets.get('company-core').get(k), keys.get(k), k); assert.equal(cf.secrets.get('company-core').get('OFFICE_SEAL'), keys.get('OFFICE_SEAL'), 'or the key of the AI would be lost');
  });
  test('the server of the company may come later: its sign-in is added to the lock and its values go only into a file for one person', async () => {
    const cf = await ready(), aud = app(cf, 'administration').aud, { code, text } = await office(cf, `${SETUP} --server --yes`); assert.equal(code, 0, text);
    const file = readFileSync(join(dir, 'company-server.env'), 'utf8'), secret = /OFFICE_SECRET=(\w{64})\n/.exec(file)[1]; assert.equal(statSync(join(dir, 'company-server.env')).mode & 0o777, 0o600); assert.ok(!text.includes(secret));
    assert.deepEqual(app(cf, 'administration').policies.map((p) => rule(cf, p.id).decision), ['allow', 'non_identity']); assert.equal(app(cf, 'administration').aud, aud);
    assert.equal((await office(cf, `${SETUP} --yes`)).code, 0, 'and it stays there without the switch');
  });
  test('T144: --renew --server that stopped before the key of the server was changed: the old one is still valid, so it is not said to end', async () => {
    const cf = await ready(); assert.equal((await office(cf, `${SETUP} --server --yes`)).code, 0); const box = cf.machines.at(-1).id, rotated = () => cf.log.filter((l) => l === `POST /access/service_tokens/${box}/rotate`).length;
    for (const refuse of [(m, p) => p.includes(`${box}/rotate`), (m, p) => p.endsWith('/query') && cf.log.filter((l) => l.startsWith('DELETE /tokens/')).length === 2]) { cf.log.length = 0; cf.refuse = refuse; const { code, text } = await office(cf, `${SETUP} --server --renew --yes`); assert.equal(code, 1); assert.match(text, /old ones may still be valid[^]*again with --renew/); assert.doesNotMatch(text, /new keys are in use/); }
    cf.refuse = null; cf.log.length = 0; assert.equal((await office(cf, `${SETUP} --server --renew --yes`)).code, 0); assert.equal(rotated(), 1); assert.equal(cf.tokens.length, 2);
  });
  test('storage that nobody switched on: everything else is set up and it is said', async () => {
    const cf = fakeCloudflare({ storage: false }), { code, text } = await office(cf, `${SETUP} --yes`); assert.equal(code, 0, text); assert.match(text, /No copies of data for now/);
  });
  test('a company that locks everything: the gate stays reachable for Cloudflare', async () => {
    const cf = fakeCloudflare(); cf.apps.push({ id: 'x', name: 'All', aud: 'a'.repeat(64), destinations: [{ type: 'all_workers' }], policies: [] });
    assert.equal((await office(cf, `${SETUP} --yes`)).code, 0); assert.deepEqual(app(cf, 'gate').policies.map((p) => rule(cf, p.id).decision), ['bypass']);
    assert.equal(app(await ready(), 'gate'), undefined);
  });
  test('the first address of the company is made from the name of its sign-in page', async () => { const cf = fakeCloudflare({ sub: '' }); assert.equal((await office(cf, `${SETUP} --yes`)).code, 0); assert.equal(cf.sub, 'acme'); });
  test('not confirmed from outside = said, and no "done"', async () => {
    const cf = fakeCloudflare(); cf.outside = (part) => (part === 'company-desk' ? new Response('hello') : null);
    const { code, text } = await office(cf, `${SETUP} --yes`); assert.equal(code, 1); assert.match(text, /Not confirmed from outside: desk\./); assert.doesNotMatch(text, /Done/);
    for (const [part, answer] of [['people-admin', new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } })], ['people-gate', new Response('no', { status: 200 })]]) { cf.outside = (p) => (p === part ? answer.clone() : null); assert.equal((await office(cf, `${SETUP} --yes`)).code, 1, part); }
  });
  test('what stops it, in words an administrator understands; nothing is put out', async () => {
    const twoRules = await ready(); app(twoRules, 'desk').policies.push({ id: 'everyone', precedence: 2 }); twoRules.deployed.length = 0;
    const foreign = await ready(); app(foreign, 'desk').destinations = [{ type: 'worker', worker_id: 'other' }]; foreign.deployed.length = 0;
    for (const [cf, expected] of [[fakeCloudflare({ team: '' }), /one\.dash\.cloudflare\.com/], [fakeCloudflare({ accounts: [{ id: ACCOUNT, name: 'A' }, { id: 'd'.repeat(32), name: 'B' }] }), /--account[^]*dddd[^]*B/], [fakeCloudflare({ accounts: [] }), /--account/], [fakeCloudflare({ refuse: (m, p) => p === '/access/policies' }), /refused the key \(Cloudflare 403 \(9109\): \/access\/policies\)/], [twoRules, /other rules/], [foreign, /belongs to another program/]]) {
      const { code, text } = await office(cf, `${SETUP} --yes`); assert.ok(code > 0); assert.match(text, expected); assert.deepEqual(cf.deployed, []);
    }
    const broken = fakeCloudflare(); broken.breaks = (step) => step.includes('wrangler.core'); const { code, text } = await office(broken, `${SETUP} --yes`);
    assert.equal(code, 1); assert.match(text, /stopped at "deploy -c wrangler\.core\.toml"[^]*bad things\n…\nthe end/); assert.ok(!broken.deployed.includes('people-admin'));
  });
  test('bad input is refused before anything is asked; the key can be pasted unseen', async () => {
    const cf = fakeCloudflare(); for (const bad of ['setup', 'setup --admin nobody', 'setup --admin a@b.example --mail-from x', 'dance', `${SETUP} --commit main`, `${SETUP} --github a/b`, `${SETUP} extra`]) assert.equal((await office(cf, bad)).code, 2, bad);
    assert.equal((await main(['setup', '--admin', ADMIN, '--lang', 'xx'], { env: {}, write: () => {} })).valueOf(), 2); assert.deepEqual(cf.log, []);
    let asked = '', closed = false; const io = { askHidden: async (q) => { asked = q; return `${TOKEN} `; }, close: () => { closed = true; } };
    const { code, text } = await office(cf, `${SETUP} --yes`, { io, env: {} }); assert.equal(code, 0); assert.ok(closed); assert.match(text, /Now delete the key/);
    const keys = JSON.parse(new URL(/https:\S+/.exec(asked)[0]).searchParams.get('permissionGroupKeys')); assert.ok(keys.some((k) => k.key === 'd1' && k.type === 'edit'));
    assert.equal((await office(cf, SETUP, { io: { askHidden: async () => 'short', close: () => {} }, env: {} })).code, 2);
  });
  test('the settings files: every SET_ is filled, a strange value stops, e-mails and storage only when they are there', () => {
    const values = Object.fromEntries(['TEAM_DOMAIN', 'PEOPLE_DATABASE_ID', 'DESK_AUD', 'ADMIN_AUD', 'FIRST_ADMIN_EMAIL', 'ACCOUNT_ID', 'WATCH_ID', 'SERVER_ID', 'MAIL_FROM', 'ADMIN_URL', 'GATE_URL', 'DESK_URL', 'GITHUB_MEMBERS_URL'].map((k) => [`SET_${k}`, 'x']));
    const plain = configs(values); for (const t of Object.values(plain)) assert.doesNotMatch(t, /"SET_/); assert.match(plain.core, /BACKUPS/); assert.match(plain.core, /^compatibility_flags = \["global_fetch_strictly_public"\]/m, 'the watcher reaches the apps'); assert.doesNotMatch(plain.core, /send_email/);
    const other = configs(values, { mail: 'a@b.example', copies: false }); assert.match(other.core, /\[\[send_email\]\]\nname = "MAIL"/); assert.doesNotMatch(other.admin, /r2_buckets|BACKUPS"/); assert.match(other.admin, /ForAdmin/); assert.match(other.core, /\[\[d1_databases\]\]/);
    for (const bad of [undefined, 'a"\nmain = "x', 'a\nb']) assert.throws(() => configs({ ...values, SET_ADMIN_URL: bad }), { word: 'notFilled' });
  });
});

describe('office app', () => {
  const APP = `app --name stock --title "Stock" --admin ${ADMIN}`;
  test('its own lock, database and line in the list; the project is connected, without previews and without a memory between builds; nobody gets in yet', async () => {
    const cf = await ready(), { code, text } = await office(cf, `${APP} --about "What is where" --project acme/stock --data --sensitive --yes`); assert.equal(code, 0, text);
    const lock = app(cf, 'app: stock'), db = cf.sql(cf.d1[0].uuid), own = cf.d1.find((d) => d.name === 'stock'), watch = cf.machines[0].client_id, built = cf.builds.get(cf.workers.find((w) => w.name === 'stock').id);
    assert.deepEqual(lock.policies.map((p) => rule(cf, p.id).name), ['Teamwain: people of the company', 'Teamwain: watcher']);
    assert.deepEqual({ ...db.prepare('SELECT a.name, a.aud, c.about, c.url, c.owner, c.repo, c.sensitive, d.id FROM apps a JOIN cards c ON c.aud = a.aud JOIN databases d ON d.aud = a.aud').get() }, { name: 'Stock', aud: lock.aud, about: 'What is where', url: 'https://stock.acme.workers.dev', owner: ADMIN, repo: 'acme/stock', sensitive: 1, id: own.uuid });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM grants').get().n, 0); assert.equal(db.prepare("SELECT app FROM history WHERE action = 'add-app'").get().app, 'Stock');
    assert.deepEqual([built.previews_enabled, built.previews_base_config.deploy_command, built.production_settings.build_caching_enabled, built.production_settings.environment_variables.SKIP_DEPENDENCY_INSTALL.value, built.git_repository.branch, built.git_repository.repo_id], [false, 'exit 1', false, '1', 'main', '7']);
    const { deploy_command: line, environment_variables: { TEAMWAIN_CARD: card } } = built.production_settings; assert.match(line, new RegExp(`^V=${COMMIT} && .* --app "\\$APP" --out ready && cd ready && npx .* deploy$`)); assert.ok(line.length <= 512); assert.deepEqual(card, { value: `--name stock --team acme.cloudflareaccess.com --aud ${lock.aud} --watch ${watch} --d1 ${own.uuid}`, is_secret: false });
    assert.ok(!cf.tokens.some((t) => /apps$/.test(t.name)), 'no key of the account for it, Cloudflare would not take it'); assert.deepEqual(cf.started, ['stock']); assert.match(text, /Until then nobody gets there/); assert.match(text, new RegExp(`database_id = "${own.uuid}"`));
    assert.equal((await office(cf, `${APP} --project acme/stock --data --yes`)).code, 0, 'again'); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM apps').get().n, 1); assert.equal(cf.buildTokens.length, 1);
  });
  test('T106: --sensitive marks also an app that has its card already; a run without it takes no mark off', async () => {
    const cf = await ready(), db = cf.sql(cf.d1[0].uuid), card = () => ({ ...db.prepare('SELECT about, url, sensitive FROM cards').get() }), run = async (more) => assert.equal((await office(cf, `${APP} ${more} --yes`)).code, 0); await run('--about "What is where"'); assert.equal(card().sensitive, 0);
    db.exec("UPDATE cards SET about = 'By hand', url = 'https://stock.acme.example'"); await run('--sensitive'); assert.deepEqual(card(), { about: 'By hand', url: 'https://stock.acme.example', sensitive: 1 }, 'the rest stays as the administrator has it'); await run(''); assert.equal(card().sensitive, 1);
    db.exec("UPDATE cards SET url = '', sensitive = 0"); await run('--sensitive'); assert.deepEqual(card(), { about: 'By hand', url: 'https://stock.acme.workers.dev', sensitive: 1 }, 'a card without an address too'); db.exec("UPDATE cards SET url = ''"); await run(''); assert.equal(card().sensitive, 1);
  });
  test('T144: an app that was never put out gets its mark back when it is added again; an office without that table works too', async () => {
    const cf = await ready(), db = cf.sql(cf.d1[0].uuid), run = async (more = '') => assert.equal((await office(cf, `${APP} ${more} --yes`)).code, 0), sensitive = () => db.prepare('SELECT sensitive FROM cards').get()?.sensitive, marked = () => db.prepare('SELECT COUNT(*) AS n FROM marked').get().n;
    const remove = () => db.exec("INSERT INTO marked (thing, at) SELECT aud, 'x' FROM cards WHERE sensitive = 1; DELETE FROM cards; DELETE FROM databases; DELETE FROM apps"); // what the page People does
    await run('--sensitive'); remove(); assert.equal(marked(), 1); assert.equal((await office(cf, APP)).code, 0); assert.equal(marked(), 1, 'a plan changes nothing'); await run(); assert.deepEqual([sensitive(), marked()], [1, 0]);
    db.exec('UPDATE cards SET sensitive = 0'); await run(); assert.equal(sensitive(), 0, 'what an administrator took off stays off'); remove(); db.exec(`INSERT INTO marked (thing, at) VALUES ('${'9'.repeat(64)}', 'x')`); await run(); assert.deepEqual([sensitive(), marked()], [0, 1], 'the mark of another app');
    remove(); db.exec('DROP TABLE marked'); await run(); assert.equal(sensitive(), 0);
  });
  test('T192: a new app with sensitive data waits to be started, one that is in the list keeps its state; the app and its card are one change', async () => {
    const cf = await ready(), real = cf.sql, db = real(cf.d1[0].uuid), run = async (more = '', code = 0) => assert.equal((await office(cf, `${APP} ${more} --yes`)).code, code), state = () => db.prepare('SELECT state FROM cards').get()?.state, clean = () => db.exec('DELETE FROM cards; DELETE FROM apps; DELETE FROM marked'); let once = null;
    cf.sql = (id) => ({ prepare: (sql) => { if (once?.test(sql)) { once = null; throw new Error('the connection is gone'); } return real(id).prepare(sql); } });
    once = /INTO cards/; await run('--sensitive', 1); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM apps').get().n, 0, 'no app without its card'); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM history').get().n, 0);
    await run('--sensitive'); assert.equal(state(), 'waiting'); await run('--sensitive'); assert.equal(state(), 'waiting');
    for (const kept of ['running', 'stopped']) { db.exec(`UPDATE cards SET state = '${kept}'`); await run('--sensitive'); assert.equal(state(), kept); }
    clean(); await run(); assert.equal(state(), 'running', 'no sensitive data = as before'); await run('--sensitive'); assert.equal(state(), 'running', 'a running one is not stopped'); db.exec('DELETE FROM cards'); await run('--sensitive'); assert.equal(state(), 'running', 'nor one from the older guide, without a card');
    for (const texts of [false, true]) { cf.texts = texts; clean(); db.exec(`INSERT INTO marked (thing, at) VALUES ('${app(cf, 'app: stock').aud}', 'x')`); await run(); assert.equal(state(), 'waiting', 'the mark came back with it'); clean(); await run(); assert.equal(state(), 'running'); clean(); await run('--sensitive'); assert.equal(state(), 'waiting'); }
  });
  test('T144: a mark put on an app that is there is in the record, once', async () => {
    const cf = await ready(), db = cf.sql(cf.d1[0].uuid), run = async (more = '') => assert.equal((await office(cf, `${APP} ${more} --yes`)).code, 0), lines = () => db.prepare('SELECT actor, action, app FROM history ORDER BY id').all().map((r) => Object.values(r).join(' ')), ADDED = `${ADMIN} add-app Stock`, MARK = `${ADMIN} card Stock`;
    await run(); assert.deepEqual(lines(), [ADDED]); assert.equal((await office(cf, `${APP} --sensitive`)).code, 0); assert.deepEqual(lines(), [ADDED], 'a plan'); await run('--sensitive'); await run('--sensitive'); await run(); assert.deepEqual(lines(), [ADDED, MARK]);
    db.exec('DELETE FROM cards'); await run(); assert.deepEqual(lines(), [ADDED, MARK], 'no mark, no line'); db.exec('DELETE FROM cards'); await run('--sensitive'); assert.deepEqual(lines(), [ADDED, MARK, MARK], 'an app without a card');
    const fresh = await ready(); assert.equal((await office(fresh, `${APP} --sensitive --yes`)).code, 0); assert.deepEqual(fresh.sql(fresh.d1[0].uuid).prepare('SELECT action FROM history').all().map((r) => r.action), ['add-app'], 'a new one has its line already');
  });
  test('T144: an app removed again, or a run that stops, at the worst moment: no mark is lost and the record says what happened', async () => {
    const cf = await ready(), real = cf.sql, db = real(cf.d1[0].uuid), run = async (more = '', code = 0) => assert.equal((await office(cf, `${APP} ${more} --yes`)).code, code); let once = null;
    cf.sql = (id) => ({ prepare: (sql) => { if (once?.[0].test(sql)) { const [, work] = once; once = null; work(); } return real(id).prepare(sql); } });
    const state = () => [db.prepare('SELECT sensitive FROM cards').get()?.sensitive, db.prepare('SELECT COUNT(*) AS n FROM marked').get().n], lines = () => db.prepare('SELECT action FROM history ORDER BY id').all().map((r) => r.action), breaks = () => { throw new Error('the connection is gone'); };
    const remove = () => db.exec("INSERT OR IGNORE INTO marked (thing, at) SELECT aud, 'x' FROM cards WHERE sensitive = 1; DELETE FROM cards; DELETE FROM apps");
    await run('--sensitive'); remove(); once = [/^DELETE FROM marked/, remove]; await run(); assert.deepEqual(state(), [undefined, 1], 'removed a moment before the old mark is deleted'); db.exec('DELETE FROM history'); await run(); assert.deepEqual(state(), [1, 0]);
    assert.deepEqual(lines(), ['add-app', 'card'], 'a mark that came back with the app is in the record');
    db.exec('UPDATE cards SET sensitive = 0; DELETE FROM history'); once = [/INTO cards/, breaks]; await run('--sensitive', 1); assert.deepEqual([state(), lines()], [[0, 0], []], 'no card, no line'); await run('--sensitive'); await run('--sensitive'); assert.deepEqual([state(), lines()], [[1, 0], ['card']]);
    db.exec('UPDATE cards SET sensitive = 0; DELETE FROM history'); once = [/INTO history/, breaks]; await run('--sensitive', 1); assert.deepEqual([state(), lines()], [[0, 0], []], 'no line, no card'); await run('--sensitive'); assert.deepEqual([state(), lines()], [[1, 0], ['card']], 'the next run writes both');
  });
  test('T144: a mark comes back also when D1 takes every parameter as a text', async () => {
    const cf = await ready(), db = cf.sql(cf.d1[0].uuid), run = async (more = '') => { assert.equal((await office(cf, `${APP} ${more} --yes`)).code, 0); return [db.prepare('SELECT sensitive FROM cards').get().sensitive, db.prepare('SELECT COUNT(*) AS n FROM marked').get().n]; }; cf.texts = true;
    assert.deepEqual(await run(), [0, 0]); assert.deepEqual(await run('--sensitive'), [1, 0]); db.exec("INSERT INTO marked (thing, at) SELECT aud, 'x' FROM cards; DELETE FROM cards; DELETE FROM apps"); assert.deepEqual(await run(), [1, 0]);
  });
  test('T144: the e-mail of the administrator is in a new card only until somebody says who is responsible', async () => {
    const cf = await ready(), db = cf.sql(cf.d1[0].uuid), run = async () => { assert.equal((await office(cf, `${APP} --yes`)).code, 0); return db.prepare('SELECT owner FROM cards').get().owner; };
    assert.equal(await run(), ADMIN); db.exec('DELETE FROM cards; INSERT INTO owners (aud) SELECT aud FROM apps'); assert.equal(await run(), ''); db.exec('DELETE FROM cards; DROP TABLE owners'); assert.equal(await run(), ADMIN, 'an older office');
  });
  test('a project that cannot be connected yet: the rest is done and the line to copy is shown', async () => {
    const cf = await ready(); cf.refuse = (m, p) => m === 'POST' && p === '/builds/workers'; const { code, text } = await office(cf, `${APP} --project acme/stock --yes`);
    assert.equal(code, 0); assert.match(text, /one-time permission is missing/); assert.match(text, /V=f{40} && /); assert.match(text, /TEAMWAIN_CARD with the value:\n--name stock --team acme\.cloudflareaccess\.com --aud [0-9a-f]{64} --watch [0-9a-f]{32}\.access$/m); assert.equal(cf.builds.size, 0);
    const apart = await ready(); apart.apart = true; assert.match((await office(apart, `${APP} --project acme/stock --yes`)).text, /one-time permission is missing/);
    const ours = await ready(), go = ours.fetchImpl; ours.fetchImpl = (href, init) => (init?.method === 'POST' && String(href).endsWith('/builds/workers') ? Response.json({ success: false, errors: [{ code: 12002, message: TOKEN }] }, { status: 400 }) : go(href, init)); const said = (await office(ours, `${APP} --project acme/stock --yes`)).text; assert.match(said, /did not take our request \(Cloudflare 400 \(12002\): \/builds\/workers\)/); assert.doesNotMatch(said, /one-time permission/, 'no advice that cannot help'); assert.ok(!said.includes(TOKEN));
  });
  test('a fault of Cloudflare asks for no permission; a project that is connected and only did not start is not called unconnected', async () => {
    const failing = async (path, status) => { const cf = await ready(), go = cf.fetchImpl; cf.fetchImpl = (href, init) => (init?.method === 'POST' && path.test(String(href)) ? (status ? Response.json({ success: false, errors: [{ code: 1, message: TOKEN }] }, { status }) : Promise.reject(new TypeError('fetch failed'))) : go(href, init)); return { cf, ...await office(cf, `${APP} --project acme/stock --yes`), heal: () => { cf.fetchImpl = go; } }; };
    for (const status of [500, 503, 429, 0]) { const { code, text, cf } = await failing(/\/builds\/workers$/, status); assert.equal(code, 0); assert.match(text, /did not answer as it should \(.+\)\. Run the same command again/, `${status}`); assert.doesNotMatch(text, /permission|let us know/); assert.equal(cf.builds.size, 0); }
    for (const status of [500, 404]) { const { cf, text, heal } = await failing(/\/builds\/workers\/[^/]+\/builds$/, status); assert.match(text, /acme\/stock is connected, only the deploy did not start/); assert.doesNotMatch(text, /permission|TEAMWAIN_CARD with the value|was not connected/, 'nothing to copy'); assert.equal(cf.builds.size, 1); heal(); assert.match((await office(cf, `${APP} --project acme/stock --yes`)).text, /connected, the first deploy is running/); assert.deepEqual(cf.started, ['stock']); }
  });
  test('a version that cannot read the card is refused before the first change, by whichever way it was found; when GitHub does not say, it goes on', async () => {
    const at = (content) => (path) => (path.includes('/contents/') ? Response.json({ content: Buffer.from(content).toString('base64') }) : path.includes('/commits/') ? Response.json({ sha: COMMIT }) : Response.json({ id: 7, owner: { id: 9, login: 'acme' }, name: 'stock' }));
    const cf = await ready(); cf.github = at("export const CARD = 'TEAMWAIN_CARD';"); assert.equal((await office(cf, `${APP} --project acme/stock --yes`)).code, 0); const before = JSON.stringify([...cf.builds]); cf.log.length = 0;
    cf.github = at('// an older guard'); for (const line of [`refresh --commit ${COMMIT} --yes`, `refresh --commit ${COMMIT}`, 'refresh --yes', `${APP} --project acme/stock --yes`]) { const { code, text } = await office(cf, line); assert.equal(code, 1, line); assert.match(text, /version fffffff of Teamwain is older than this program[^]*Nothing was changed/, line); }
    assert.deepEqual(cf.changed(), []); assert.equal(JSON.stringify([...cf.builds]), before);
  });
  test('git and gh of the computer: no key to Cloudflare, no key that was tried already, no question and an end', async () => {
    assert.deepEqual(helperEnv({ PATH: '/bin', HOME: '/h', CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY, GH_TOKEN: 'a', GITHUB_TOKEN: 'b', gh_token: 'c' }), { PATH: '/bin', HOME: '/h', GIT_TERMINAL_PROMPT: '0' });
    const slow = await runProgram(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { env: process.env, limit: 300 }); assert.notEqual(slow.code, 0); assert.deepEqual(await runProgram(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', 'v1.2.3^{}'], { env: process.env }), { code: 0, log: 'v1.2.3^{}' });
  });
  test('the longest names, more databases and storages: the command stays as short as Cloudflare wants it', () => {
    const { line, card } = putOutBy({ commit: COMMIT, name: 'a'.repeat(48), team: `${'b'.repeat(60)}.cloudflareaccess.com`, aud: 'c'.repeat(64), watch: `${'d'.repeat(32)}.access`, d1: Array.from({ length: 5 }, () => '11111111-1111-4111-8111-111111111111'), r2: ['eu/files', 'x-files'], branch: 'release/next' }); assert.ok(line.length <= LINE_MAX, `${line.length}`); assert.ok(card.length <= 5000); assert.match(card, / --r2 eu\/files --r2 x-files --branch release\/next$/);
  });
  test('a project nobody sees stops it before the first change, a private one is seen by whoever is signed in; the plan says what would happen', async () => {
    const cf = await ready(), PRIVATE = 'gho_0123456789abcdefghijABCDEFGHIJ', asked = []; cf.github = (path, headers) => { asked.push(headers.Authorization ?? ''); return path.endsWith('/teamwain/commits/v' + VERSION) ? Response.json({ sha: COMMIT }) : headers.Authorization === `Bearer ${PRIVATE}` ? Response.json({ id: 7, owner: { id: 9, login: 'acme' }, name: 'stock' }) : new Response('{}', { status: 404 }); };
    for (const yes of ['', ' --yes']) { const { code, text } = await office(cf, `${APP} --project acme/stock --data${yes}`); assert.equal(code, 1); assert.match(text, /cannot be seen[^]*gh auth login[^]*Nothing was made/); assert.deepEqual(cf.changed(), []); }
    const local = async (cmd, args) => { assert.deepEqual([cmd, args.slice(0, 2)], ['gh', ['auth', 'token']]); return { code: 0, log: `${PRIVATE}\n` }; }, plan = await office(cf, `${APP} --project acme/stock`, { local }); assert.equal(plan.code, 0); assert.match(plan.text, /acme\/stock: would be connected and put out for the first time at once\. When there is no key/); assert.deepEqual(cf.changed(), []); assert.ok(!plan.text.includes(PRIVATE));
    asked.length = 0; assert.equal((await office(cf, `${APP} --project acme/stock --yes`, { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY, GH_TOKEN: PRIVATE } })).code, 0); assert.ok(asked.every((a) => a === `Bearer ${PRIVATE}`)); assert.match((await office(cf, `${APP} --project acme/stock`)).text, /already connected, would be put out again/);
  });
  test('the number of the version: a key that ended does not matter, and git helps when GitHub does not answer', async () => {
    const TAG = `refs/tags/v${VERSION}`, line = (cf) => [...cf.builds.values()][0].production_settings.deploy_command, repo = { id: 7, owner: { id: 9, login: 'acme' }, name: 'stock' };
    const old = await ready(); old.github = (path, headers) => (headers.Authorization ? new Response('{}', { status: 401 }) : Response.json(path.includes('/commits/') ? { sha: COMMIT } : repo)); assert.equal((await office(old, `${APP} --project acme/stock --yes`, { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY, GITHUB_TOKEN: 'ended' } })).code, 0);
    for (const [log, expected] of [[`${'1'.repeat(40)}\t${TAG}\n${'2'.repeat(40)}\t${TAG}^{}\n`, '2'], [`${'3'.repeat(40)}\t${TAG}\n`, '3']]) { const cf = await ready(); cf.github = (path) => (path.includes('/commits/') ? new Response('{}', { status: 403 }) : Response.json(repo)); assert.match((await office(cf, `${APP} --project acme/stock --yes`)).text, /published version/); assert.equal((await office(cf, `${APP} --project acme/stock --yes`, { local: async (cmd) => (cmd === 'git' ? { code: 0, log } : { code: 1, log: '' }) })).code, 0); assert.ok(line(cf).startsWith(`V=${expected.repeat(40)} `)); }
  });
  test('what somebody added beside our variables stays when the app is put out again; an app of the older way moves to the card', async () => {
    const cf = await ready(); await office(cf, `${APP} --project acme/stock --data --yes`); const s = [...cf.builds.values()][0].production_settings, { value } = s.environment_variables.TEAMWAIN_CARD; Object.assign(s.environment_variables, { TZ: { value: 'Europe/Prague', is_secret: false, created_on: 'x' }, HIDDEN: { value: 'theirs', is_secret: true } }); let sent; const go = cf.fetchImpl; cf.fetchImpl = (href, init) => { if (init?.method === 'PATCH') sent = JSON.parse(init.body).production_settings; return go(href, init); };
    assert.equal((await office(cf, `${APP} --project acme/stock --yes`)).code, 0); assert.deepEqual(sent.environment_variables, { TZ: { value: 'Europe/Prague', is_secret: false }, SKIP_DEPENDENCY_INSTALL: { value: '1', is_secret: false }, TEAMWAIN_CARD: { value, is_secret: false } }, 'a secret one is not overwritten by nothing'); assert.equal(s.environment_variables.HIDDEN.value, 'theirs', 'and stays');
    s.deploy_command = s.deploy_command.replace(' && cd ready', ` ${value.replace(/ --watch \S+/, '')} && cd ready`); delete s.environment_variables; assert.equal((await office(cf, `${APP} --project acme/stock --yes`)).code, 0); assert.equal(s.environment_variables.TEAMWAIN_CARD.value, value); assert.ok(!s.deploy_command.includes('--name'));
  });
  test('refused: names of the office, strange names, a title that is taken, an unknown project, another project, no office', async () => {
    const cf = await ready(); assert.equal((await office(cf, `${APP} --yes`)).code, 0);
    for (const [line, expected] of [[`app --name people-gate --title X --admin ${ADMIN} --yes`, /part of an address/], [`app --name A_b --title X --admin ${ADMIN} --yes`, /part of an address/], [`app --name other --title STOCK --admin ${ADMIN} --yes`, /in the list already/], [`app --name other --title "" --admin ${ADMIN} --yes`, /title of the app is missing/], [`app --name other --title X --admin ${ADMIN} --project acme/nothing --yes`, /cannot be seen/]]) { const { code, text } = await office(cf, line); assert.equal(code, 1, line); assert.match(text, expected); }
    cf.builds.set(cf.workers.find((w) => w.name === 'stock').id, { git_repository: { provider_account_name: 'x', repo_name: 'y' }, production_settings: {} }); assert.match((await office(cf, `${APP} --project acme/stock --yes`)).text, /connected to another project \(x\/y\)/);
    assert.match((await office(fakeCloudflare(), `${APP} --yes`)).text, /not set up yet/);
  });
  test('without --yes nothing changes; after a new version every connected app is put out again with it', async () => {
    const cf = await ready(); assert.equal((await office(cf, `${APP} --data`)).code, 0); assert.deepEqual(cf.changed(), []);
    await office(cf, `${APP} --project acme/stock --yes`); await office(cf, `app --name hand --title Hand --admin ${ADMIN} --yes`); cf.started.length = 0; const line = () => [...cf.builds.values()][0].production_settings.deploy_command, before = line(), next = 'e'.repeat(40);
    assert.equal((await office(cf, 'refresh')).code, 0); assert.equal(line(), before);
    [...cf.builds.values()][0].git_repository.branch = 'work'; cf.branches.length = 0;
    const { code, text } = await office(cf, `refresh --commit ${next} --yes`); assert.equal(code, 0); assert.equal(line(), before.replace(COMMIT, next)); assert.deepEqual([cf.started, cf.branches], [['stock'], ['work']]); assert.match(text, /not connected to a project[^]*Hand/);
  });
});

test('every sentence exists in all three languages with the same blanks', () => {
  for (const [word, all] of Object.entries(ALL_WORDS)) { assert.equal(all.length, LANGS.length, word); const blanks = all.map((x) => [...x.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join()); assert.equal(new Set(blanks).size, 1, word); }
  assert.equal(say('cs')('badTitle'), ALL_WORDS.badTitle[0]);
});
