// T103j (#1203): the office of a company in one go. OFFLINE: a made-up Cloudflare, invented names only. What wrangler makes of the four settings files is tried by hand with `wrangler deploy --dry-run`.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '#bin/commands/office.mjs';
import { ALL_WORDS, LANGS, say } from '../words.mjs';
import { configs } from '../setup.mjs';
import { ACCOUNT, ADMIN, COMMIT, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';

const dir = mkdtempSync(join(tmpdir(), 'office-')); after(() => rmSync(dir, { recursive: true, force: true }));
const office = async (cf, line, { io, lang = 'en', env = { CLOUDFLARE_API_TOKEN: TOKEN } } = {}) => {
  const said = [], argv = line.match(/"[^"]*"|\S+/g).map((w) => w.replaceAll('"', '')), code = await main([...argv, '--lang', lang], { env, write: (l) => said.push(l), deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {}, dir, io } }), text = said.join('\n');
  assert.ok(!text.includes(TOKEN), 'the key is never shown'); assert.doesNotMatch(text, /undefined|null|\{\w+\}|\[object/);
  return { code, text };
};
const SETUP = `setup --admin ${ADMIN}`, app = (cf, name) => cf.apps.find((a) => a.name.includes(name)), rule = (cf, id) => cf.policies.find((p) => p.id === id);
const ready = async (options) => { const cf = fakeCloudflare(options); assert.equal((await office(cf, `${SETUP} --yes`)).code, 0); cf.log.length = 0; return cf; };

describe('office setup', () => {
  test('without --yes it only says what it would do', async () => {
    const cf = fakeCloudflare(), { code, text } = await office(cf, SETUP);
    assert.equal(code, 0); assert.deepEqual(cf.changed(), []); assert.match(text, /D1 people: would be made/); assert.match(text, /This is only a plan/);
  });
  test('an empty account: every lock is there before the code behind it, each key can do one thing, and it ends with the two addresses', async () => {
    const cf = fakeCloudflare(), { code, text } = await office(cf, `${SETUP} --yes`); assert.equal(code, 0, text);
    assert.match(text, /https:\/\/people-admin\.acme\.workers\.dev[^]*https:\/\/company-desk\.acme\.workers\.dev/);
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
    assert.deepEqual(cf.sql(cf.d1[0].uuid).prepare('SELECT key, value FROM settings ORDER BY key').all().map((r) => ({ ...r })), [{ key: 'desk_aud', value: JSON.stringify(desk.aud) }, { key: 'lang', value: '"en"' }, { key: 'watch_token', value: JSON.stringify(cf.machines[0].id) }]);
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
    const plain = configs(values); for (const t of Object.values(plain)) assert.doesNotMatch(t, /"SET_/); assert.match(plain.core, /BACKUPS/); assert.doesNotMatch(plain.core, /send_email/);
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
    assert.match(built.production_settings.deploy_command, new RegExp(`^V=${COMMIT} && .* --name stock --team acme\\.cloudflareaccess\\.com --aud ${lock.aud} --watch ${watch} --d1 ${own.uuid} && cd ready && npx .* deploy$`)); assert.doesNotMatch(built.production_settings.deploy_command, /SET_/);
    assert.deepEqual(cf.tokens.at(-1).rights, ['Workers Scripts Write', 'Account Settings Read']); assert.deepEqual(cf.started, ['stock']); assert.match(text, /Until then nobody gets there/); assert.match(text, new RegExp(`database_id = "${own.uuid}"`));
    assert.equal((await office(cf, `${APP} --project acme/stock --data --yes`)).code, 0, 'again'); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM apps').get().n, 1); assert.equal(cf.buildTokens.length, 1);
  });
  test('a project that cannot be connected yet: the rest is done and the line to copy is shown', async () => {
    const cf = await ready(); cf.refuse = (m, p) => m === 'POST' && p === '/builds/workers'; const { code, text } = await office(cf, `${APP} --project acme/stock --yes`);
    assert.equal(code, 0); assert.match(text, /one-time permission is missing/); assert.match(text, /V=f{40} && /); assert.equal(cf.builds.size, 0);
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
    const { code, text } = await office(cf, `refresh --commit ${next} --yes`); assert.equal(code, 0); assert.equal(line(), before.replace(COMMIT, next)); assert.deepEqual(cf.started, ['stock']); assert.match(text, /not connected to a project[^]*Hand/);
  });
});

test('every sentence exists in all three languages with the same blanks', () => {
  for (const [word, all] of Object.entries(ALL_WORDS)) { assert.equal(all.length, LANGS.length, word); const blanks = all.map((x) => [...x.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join()); assert.equal(new Set(blanks).size, 1, word); }
  assert.equal(say('cs')('badTitle'), ALL_WORDS.badTitle[0]);
});
