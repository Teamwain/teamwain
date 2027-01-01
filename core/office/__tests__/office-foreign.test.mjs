// T103j (#1203), review 1: what belongs to somebody else in the company is never taken, a plan writes nothing, what a person took away is not given back, and a company set up by the older guide moves on. OFFLINE, invented names.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { main } from '#bin/commands/office.mjs';
import { saidBy } from '../command.mjs';
import { ACCOUNT, ADMIN, DEPLOY, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';

const run = async (cf, line) => { const said = [], argv = line.match(/"[^"]*"|\S+/g).map((w) => w.replaceAll('"', '')), code = await main([...argv, '--lang', 'en'], { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY }, write: (l) => said.push(l), deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {}, dir: '/nowhere' } }); return { code, text: said.join('\n') }; };
const SETUP = `setup --admin ${ADMIN}`, APP = `app --name stock --title "Stock" --admin ${ADMIN}`;
const ready = async () => { const cf = fakeCloudflare(); assert.equal((await run(cf, `${SETUP} --yes`)).code, 0); cf.log.length = 0; return cf; };
const lockOf = (cf, name) => cf.apps.find((a) => a.destinations[0].worker_id === cf.workers.find((w) => w.name === name)?.id), rows = (cf, sql) => cf.sql(cf.d1.find((d) => d.name === 'people').uuid).prepare(sql).all().map((r) => ({ ...r }));
const state = (cf) => JSON.stringify([cf.workers, cf.d1, cf.apps, cf.policies, cf.machines, cf.tokens, [...cf.builds]]);
const HEX = 'b'.repeat(64);
/** The command and the card of a connected app, one after the other. */
const whole = ({ deploy_command: line, environment_variables: vars }) => `${line} ${vars?.TEAMWAIN_CARD?.value ?? ''} `;
/** An app from before the card (0.7.0): everything stands in the command. */
const inline = (s) => { s.deploy_command = s.deploy_command.replace(' && cd ready', ` ${s.environment_variables.TEAMWAIN_CARD.value} && cd ready`); delete s.environment_variables; return s; };

describe('nothing of others is taken', () => {
  test('an app called like a part of the office, its database or its storage is refused', async () => {
    const cf = await ready(), before = state(cf);
    for (const name of ['people', 'company-copies', 'people-gate', 'company-core', 'people-admin', 'company-desk']) { const { code, text } = await run(cf, `app --name ${name} --title X --admin ${ADMIN} --data --yes`); assert.equal(code, 1, name); assert.match(text, /part of an address/); }
    assert.equal(state(cf), before);
  });
  test('a Worker or a database that somebody else uses: the plan says it too and nothing changes; an empty one is what an earlier run left', async () => {
    const cf = await ready(); cf.workers.push({ name: 'web', id: 'e'.repeat(32) }); cf.full.add('web'); cf.d1.push({ name: 'store', uuid: randomUUID() }); cf.sql(cf.d1.at(-1).uuid).exec('CREATE TABLE customers (id)');
    const before = state(cf);
    for (const yes of ['', ' --yes']) { assert.match((await run(cf, `app --name web --title Web --admin ${ADMIN}${yes}`)).text, /Worker web: there is something of that name/); assert.match((await run(cf, `app --name store --title Store --admin ${ADMIN} --data${yes}`)).text, /D1 store: there is something/); }
    assert.equal(state(cf), before); assert.deepEqual(rows(cf, 'SELECT * FROM apps'), []);
    cf.full.clear(); cf.sql(cf.d1.at(-1).uuid).exec('DROP TABLE customers'); assert.equal((await run(cf, `app --name web --title Web --admin ${ADMIN} --yes`)).code, 0); assert.equal((await run(cf, `app --name store --title Store --admin ${ADMIN} --data --yes`)).code, 0);
  });
  test('an app of the office may be set up again also when it is put out, and keeps its own database', async () => {
    const cf = await ready(); await run(cf, `${APP} --data --yes`); cf.full.add('stock'); const own = cf.d1.at(-1); cf.sql(own.uuid).exec('CREATE TABLE goods (id)');
    assert.equal((await run(cf, `${APP} --data --yes`)).code, 0); assert.deepEqual(rows(cf, 'SELECT id FROM databases'), [{ id: own.uuid }]); assert.equal(cf.d1.length, 2);
  });
  test('the setup itself: a database "people" or a Worker of the company under our name stops it before the first change', async () => {
    const db = fakeCloudflare(); db.d1.push({ name: 'people', uuid: randomUUID() }); db.sql(db.d1[0].uuid).exec('DROP TABLE grants');
    const desk = fakeCloudflare(); desk.workers.push({ name: 'company-desk', id: 'd'.repeat(32) }); desk.full.add('company-desk');
    for (const [cf, what] of [[db, /D1 people: this Cloudflare account has something of that name already[^]*delete it yourself/], [desk, /Worker company-desk: this Cloudflare account/]]) { const { code, text } = await run(cf, `${SETUP} --yes`); assert.equal(code, 1); assert.match(text, what); assert.doesNotMatch(text, /--name/, 'the names of the office cannot be chosen'); assert.deepEqual(cf.changed(), []); }
  });
});

describe('locks', () => {
  test('a rule somebody took away is not given back, neither by a plan nor by --yes', async () => {
    const cf = await ready(); await run(cf, `${APP} --yes`);
    for (const [name, lines] of [['company-desk', [SETUP, `${SETUP} --yes`]], ['stock', [APP, `${APP} --yes`]]]) {
      const lock = lockOf(cf, name), all = lock.policies; lock.policies = all.slice(1); const before = state(cf);
      for (const line of lines) { const { code, text } = await run(cf, line); assert.equal(code, 1, line); assert.match(text, /The rule "Teamwain: people of the company" is missing in the lock/); assert.equal(state(cf), before, line); }
      lock.policies = all;
    }
    assert.equal((await run(cf, `${SETUP} --yes`)).code, 0);
  });
  test('the sign-in of the company server: a plan only says that it would be added', async () => {
    const cf = await ready(), before = state(cf), { text } = await run(cf, `${SETUP} --server`); assert.match(text, /Teamwain: company server"?: would be made/); assert.equal(state(cf), before);
    cf.machines.push({ id: randomUUID(), name: 'Teamwain: company server', client_id: `${'1'.repeat(32)}.access` }); cf.policies.push({ id: randomUUID(), name: 'Teamwain: company server', decision: 'non_identity', include: [{ service_token: { token_id: cf.machines.at(-1).id } }] });
    const mid = state(cf); assert.match((await run(cf, `${SETUP} --server`)).text, /administration" \+ "Teamwain: company server": would be made/); assert.equal(state(cf), mid);
  });
  test('the watcher was deleted and is made again: its rule moves to the new one, a plan only says so, and the apps hear of it at the next refresh', async () => {
    const cf = await ready(); assert.equal((await run(cf, `${APP} --project acme/stock --yes`)).code, 0); const rule = cf.policies.find((p) => p.name === 'Teamwain: watcher'), old = rule.include[0].service_token.token_id, was = cf.machines[0].client_id, line = () => whole([...cf.builds.values()][0].production_settings);
    cf.machines.length = 0; const before = state(cf), plan = await run(cf, SETUP); assert.equal(plan.code, 0, plan.text); assert.match(plan.text, /Access policy "Teamwain: watcher"/); assert.equal(state(cf), before);
    const { code, text } = await run(cf, `${SETUP} --yes`); assert.equal(code, 0, text); assert.equal(rule.include[0].service_token.token_id, cf.machines[0].id); assert.notEqual(rule.include[0].service_token.token_id, old);
    assert.ok(line().includes(` --watch ${was} `)); assert.equal((await run(cf, 'refresh --yes')).code, 0); assert.ok(line().includes(` --watch ${cf.machines[0].client_id} `), line());
    rule.include = [{ service_token: { token_id: 'x' } }, { everyone: {} }]; assert.match((await run(cf, `${SETUP} --yes`)).text, /changed the rule "Teamwain: watcher"/, 'a rule that lets in somebody more is never touched');
    cf.machines.push({ id: 'theirs', name: 'their machine', client_id: `${'e'.repeat(32)}.access` }); rule.include = [{ service_token: { token_id: 'theirs' } }]; assert.match((await run(cf, `${SETUP} --yes`)).text, /changed the rule "Teamwain: watcher"/, 'nor one of another machine that exists');
    const gone = [{ service_token: { token_id: 'gone' } }]; for (const more of [{ decision: 'allow' }, { require: [{ email_domain: { domain: 'acme.example' } }] }, { exclude: [{ ip: { ip: '203.0.113.0/24' } }] }]) { Object.assign(rule, { decision: 'non_identity', require: [], exclude: [], include: gone }, more); const kept = JSON.stringify(rule); assert.match((await run(cf, `${SETUP} --yes`)).text, /changed the rule "Teamwain: watcher"/, kept); assert.equal(JSON.stringify(rule), kept, 'nothing narrower is lost'); }
    Object.assign(rule, { decision: 'non_identity', require: [], exclude: [], include: gone }); assert.equal((await run(cf, `${SETUP} --yes`)).code, 0);
    const people = cf.policies.find((p) => p.name === 'Teamwain: people of the company'); people.include = gone; assert.match((await run(cf, `${SETUP} --yes`)).text, /changed the rule "Teamwain: people of the company"/, 'a rule for people never becomes one for a machine by itself');
  });
  test('refresh: the number of the watcher is changed however it is written; what cannot be changed is said, not called done', async () => {
    const cf = await ready(); await run(cf, `${APP} --project acme/stock --yes`); const settings = inline([...cf.builds.values()][0].production_settings), first = settings.deploy_command, id = cf.machines[0].client_id, old = `${'1'.repeat(32)}.access`; assert.ok(first.includes(` --watch ${id} `));
    for (const form of [` --watch ${old} `, ` --watch  ${old} `, ` --watch=${old} `, ` --watch "${old}" `, ` --watch='${old}' `, `\t--watch\t${old} `]) { settings.deploy_command = first.replace(` --watch ${id} `, form); const { code, text } = await run(cf, 'refresh --yes'); assert.equal(code, 0); assert.ok(settings.deploy_command.includes(id) && !settings.deploy_command.includes(old), form); assert.doesNotMatch(text, /not connected to a project/, form); }
    for (const form of [` --watch ${old.slice(0, 5)}"${old.slice(5)}" `, ` "--watch" "${old}`]) { settings.deploy_command = first.replace(` --watch ${id} `, form); const before = settings.deploy_command; cf.started.length = 0; const { text } = await run(cf, 'refresh --yes'); assert.match(text, /Stock/, form); assert.deepEqual([settings.deploy_command, cf.started], [before, []], form); }
    settings.deploy_command = first.replace(` --watch ${id} `, ' '); assert.equal((await run(cf, 'refresh --yes')).code, 0); assert.ok(settings.deploy_command.startsWith('V=') && !settings.deploy_command.includes('--watch'), 'an app of the older guide has none');
  });
  test('a lock written down by the address and not by the program: no second one is added', async () => {
    for (const how of [{ destinations: [{ type: 'public', uri: 'stock.acme.workers.dev' }] }, { domain: 'stock.acme.workers.dev/admin' }, { self_hosted_domains: ['x.example', 'Stock.acme.workers.dev'] }, { domain: 'https://stock.acme.workers.dev:443/x' }, { destinations: [{ type: 'public', uri: 'st*.acme.workers.dev' }] }]) {
      const cf = await ready(); cf.apps.push({ id: 'theirs', name: 'By hand', aud: HEX, policies: [], ...how }); const before = state(cf);
      for (const yes of ['', ' --yes']) { const { code, text } = await run(cf, `${APP} --data${yes}`); assert.equal(code, 1); assert.match(text, /The lock "By hand" stands in front of stock\.acme\.workers\.dev already/); assert.equal(state(cf), before, 'asked before the first change'); } assert.equal(cf.apps.filter((a) => a.name.includes('stock')).length, 0);
    }
  });
  test('the same in front of the desk and the administration, and of everything the company has; a similar address is no lock', async () => {
    for (const [uri, at] of [['company-desk.acme.workers.dev', 'company-desk'], ['people-admin.acme.workers.dev/x', 'people-admin'], ['*.acme.workers.dev', 'company-desk']]) {
      const cf = fakeCloudflare(); cf.apps.push({ id: 'theirs', name: 'By hand', aud: HEX, policies: [], destinations: [{ type: 'public', uri }] });
      for (const yes of ['', ' --yes']) { const { code, text } = await run(cf, `${SETUP}${yes}`); assert.equal(code, 1, uri); assert.match(text, new RegExp(`The lock "By hand" stands in front of ${at}\\.acme`), uri); assert.equal(/choose the program \(Workers\) in it instead/.test(text), !uri.includes('*'), uri); assert.equal(/Do not take the address with the star out of it, the others would stay open/.test(text), uri.includes('*'), uri); assert.deepEqual(cf.changed(), [], uri); }
    }
    for (const uri of ['other-company-desk.acme.workers.dev', 'company-deskXacme.workers.dev', 'company.desk.acme.workers.dev', 'company-desk.acme.workers.de.', '*.other.workers.dev', 'company-desk.acme.workers.dev.example']) { const cf = fakeCloudflare(); cf.apps.push({ id: 'theirs', name: 'By hand', aud: HEX, policies: [], destinations: [{ type: 'public', uri }] }); assert.equal((await run(cf, `${SETUP} --yes`)).code, 0, uri); }
    const cf = await ready(); cf.apps.push({ id: 'theirs', name: 'Later', aud: HEX, policies: [], destinations: [{ type: 'public', uri: '*.acme.workers.dev' }] }); assert.equal((await run(cf, `${SETUP} --yes`)).code, 0, 'our own lock stands there already');
  });
  test('a rule of ours that somebody opened to everybody stops everything; two locks in front of one Worker too', async () => {
    const cf = await ready(), people = cf.policies.find((p) => p.name.includes('people')), was = people.include; people.include = [{ everyone: {} }];
    for (const line of [`${SETUP} --yes`, `${APP} --yes`]) { const { code, text } = await run(cf, line); assert.equal(code, 1); assert.match(text, /changed the rule "Teamwain: people of the company"/); }
    people.include = was; cf.apps.push({ ...lockOf(cf, 'people-admin'), id: 'second', name: 'by hand' }); assert.match((await run(cf, `${SETUP} --yes`)).text, /Two locks[^]*Teamwain: administration, by hand/);
  });
});

/** What the guide of version 0.5.0 made: two Workers, the first five tables, locks and rules with the names people gave them, an app without a card. */
function older() {
  const cf = fakeCloudflare({ idps: [{ id: 'pin', type: 'onetimepin', config: {} }] }), add = (name) => { const w = { name, id: randomUUID().replaceAll('-', '') }; cf.workers.push(w); cf.full.add(name); return w.id; };
  cf.d1.push({ name: 'people', uuid: randomUUID() }); const db = cf.sql(cf.d1[0].uuid);
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('settings', 'cards', 'databases')").all()) db.exec(`ALTER TABLE ${name} RENAME TO later_${name}`);
  cf.policies.push({ id: 'p-people', name: 'People', decision: 'allow', include: [{ external_evaluation: { evaluate_url: 'https://people-gate.acme.workers.dev/evaluate', keys_url: 'https://people-gate.acme.workers.dev/keys' } }] }, { id: 'p-admin', name: 'people-admin - Production', decision: 'allow', include: [{ cloudflare_account_member: { account_id: ACCOUNT } }] });
  add('people-gate'); for (const [name, rule, aud] of [['people-admin', 'p-admin', 'a'.repeat(64)], ['stock', 'p-people', HEX]]) cf.apps.push({ id: `lock-${name}`, name, aud, destinations: [{ type: 'worker', worker_id: add(name) }], policies: [{ id: rule, precedence: 1 }] });
  db.prepare("INSERT INTO apps (aud, name) VALUES (?, 'Stock')").run(HEX);
  cf.moveOn = () => { for (const t of ['settings', 'cards', 'databases']) db.exec(`ALTER TABLE later_${t} RENAME TO ${t}`); }; // = the new migrations
  return cf;
}
describe('a company set up by the older guide', () => {
  test('the setup uses its locks and rules, makes no second one, and its app moves to the office', async () => {
    const cf = older(), step = cf.run; cf.run = async (...a) => { if (a[1].includes('migrations')) cf.moveOn(); return step(...a); };
    const { code, text } = await run(cf, `${SETUP} --yes`); assert.equal(code, 0, text);
    assert.deepEqual(cf.apps.map((a) => a.name).sort(), ['Teamwain: desk', 'people-admin', 'stock']); assert.deepEqual(cf.policies.map((p) => p.name).sort(), ['People', 'Teamwain: watcher', 'people-admin - Production']);
    assert.match((await run(cf, `refresh --yes`)).text, /not connected to a project[^]*Stock/, 'an app without a card is said, not left out');
    const made = await run(cf, `${APP} --yes`); assert.equal(made.code, 0, made.text);
    assert.deepEqual(rows(cf, 'SELECT a.name, a.aud, c.url FROM apps a JOIN cards c ON c.aud = a.aud'), [{ name: 'Stock', aud: HEX, url: 'https://stock.acme.workers.dev' }]); assert.equal(cf.apps.length, 3); assert.equal(lockOf(cf, 'stock').policies.length, 2, 'the watcher was added'); assert.equal(lockOf(cf, 'stock').aud, HEX);
  });
});

describe('a company with a Cloudflare of its own (outside check #74)', () => {
  const said = /anybody with an account at Cloudflare/;
  test('a sign-in of Cloudflare that is open to everybody is said aloud, one for the members only is not', async () => {
    for (const [config, open] of [[{}, true], [{ restrict_to_account_members: false }, true], [{ restrict_to_account_members: true }, false]]) {
      const { code, text } = await run(fakeCloudflare({ idps: [{ id: 'cf', type: 'cloudflare', name: 'Our Cloudflare', config }] }), `${SETUP} --yes`); assert.equal(code, 0, text); (open ? assert.match : assert.doesNotMatch)(text, said);
    }
    assert.doesNotMatch((await run(fakeCloudflare({}), `${SETUP} --yes`)).text, said, 'the one we make ourselves');
  });
  test('another address decides who gets in, or the watcher is another machine: no app is added', async () => {
    const people = (cf) => cf.policies.find((p) => p.name === 'Teamwain: people of the company'), ASK = /changed the rule "Teamwain: people of the company"[^]*our gate at https:\/\/people-gate\.acme\.workers\.dev\/evaluate/, WATCH = /changed the rule "Teamwain: watcher"[^]*`teamwain office setup` puts it right/;
    for (const [change, said] of [[(cf) => { people(cf).include[0].external_evaluation.evaluate_url = 'https://people-gate.stranger.workers.dev/evaluate'; }, ASK], [(cf) => { people(cf).include.push({ everyone: {} }); }, ASK], [(cf) => { cf.policies.find((p) => p.name === 'Teamwain: watcher').include[0].service_token.token_id = 'x'; }, WATCH], [(cf) => { people(cf).decision = 'bypass'; }, ASK], [(cf) => { cf.policies.find((p) => p.name === 'Teamwain: watcher').decision = 'bypass'; }, WATCH]]) {
      const cf = fakeCloudflare({}); assert.equal((await run(cf, `${SETUP} --yes`)).code, 0); change(cf); const apps = cf.apps.length, { code, text } = await run(cf, `${APP} --yes`);
      assert.equal(code, 1); assert.match(text, said); assert.equal(cf.apps.length, apps);
    }
  });
});

describe('an app that already runs', () => {
  const GUARD = (more) => `V=${'1'.repeat(40)} && APP=$PWD && cd x && node tw/core/security/bin/internal-guard.mjs --app "$APP" --out ready --name stock --team acme.cloudflareaccess.com --aud ${HEX}${more} && cd ready && npx wrangler deploy`;
  const put = (cf, command, branch = 'main') => { const tag = cf.workers.find((w) => w.name === 'stock').id; cf.builds.set(tag, { script_tag: tag, production_settings: { deploy_command: command }, git_repository: { provider_account_name: 'acme', repo_name: 'stock', branch } }); return () => whole(cf.builds.get(tag).production_settings); };
  const moved = async () => { const cf = older(), step = cf.run; cf.run = async (...a) => { if (a[1].includes('migrations')) cf.moveOn(); return step(...a); }; assert.equal((await run(cf, `${SETUP} --yes`)).code, 0); cf.log.length = 0; return cf; };
  test('its databases, storages and branch stay in the command; no new database is made and copies are taken of the right one', async () => {
    for (const data of ['', ' --data']) {
      const cf = await moved(), [one, two] = [randomUUID(), randomUUID()]; cf.d1.push({ name: 'stock-data', uuid: one }, { name: 'stock-old', uuid: two }); const command = put(cf, GUARD(` --d1 ${one} --d1 ${two} --r2 eu/stock-files --branch live`), 'live'), many = cf.d1.length;
      const { code, text } = await run(cf, `${APP}${data} --project acme/stock --yes`); assert.equal(code, 0, text);
      assert.match(command(), new RegExp(`^V=f{40} .* --aud ${HEX} --watch [0-9a-f]{32}\\.access --d1 ${one} --d1 ${two} --r2 eu/stock-files --branch live $`)); assert.equal(cf.d1.length, many); assert.deepEqual(cf.branches, ['live']); assert.deepEqual(rows(cf, 'SELECT id FROM databases'), [{ id: one }]);
      assert.equal((await run(cf, `${APP} --project acme/stock --yes`)).code, 0); assert.match(command(), new RegExp(`--d1 ${one} --d1 ${two} --r2 eu/stock-files --branch live $`));
    }
  });
  test('the command is read the way the shell reads it: more spaces, tabs, quotation marks, `=`', async () => {
    const one = randomUUID(), two = randomUUID();
    for (const [more, branch] of [[`  --d1   ${one}  --r2\t eu/stock-files`], [` "--d1=${one}" '--r2=eu/stock-files'`], [` --d1 "${one}" --r2 'eu/stock-files' --branch "live"`, 'live'], [` --d1=${one} --r2=eu/stock-files --branch=live`, 'live'], [` --d1 ${one.slice(0, 8)}"${one.slice(8)}" --r2 eu/stock\\-files`]]) {
      const cf = await moved(); cf.d1.push({ name: 'stock-data', uuid: one }); const command = put(cf, GUARD(more), branch), many = cf.d1.length, { code, text } = await run(cf, `${APP} --data --project acme/stock --yes`); assert.equal(code, 0, `${more}\n${text}`);
      assert.ok(command().includes(`.access --d1 ${one} --r2 eu/stock-files${branch ? ' --branch live' : ''} `), command()); assert.equal(cf.d1.length, many, 'no new database'); assert.deepEqual(rows(cf, 'SELECT id FROM databases'), [{ id: one }]);
    }
    // what the check itself would refuse, and what the app never gets: nothing is written, neither in the plan nor with --yes
    for (const more of [` --d1 stock-data`, ` --d1 "${one}`, ` --d1`, ` --d1 "${one} --r2 x"`, ` --r2 EU/Files`, ` --branch "a b"`, ` --branch live --branch main`, ` --d2 ${one}`, ` && cd ready && npx wrangler deploy --d1 ${one}`]) {
      const cf = await moved(); put(cf, GUARD(more)); const before = state(cf);
      for (const yes of ['', ' --yes']) { const { code, text } = await run(cf, `${APP} --data --project acme/stock${yes}`); assert.equal(code, 1, more); assert.match(text, /The command that puts out the app "stock" in Cloudflare cannot be read \(.+\)\. Nothing was changed/, more); assert.equal(state(cf), before, more); }
    }
    assert.deepEqual(saidBy(`${GUARD(` --d1 ${two}`)} # --d1 ${one}`), { name: 'stock', d1: [two], r2: [], branch: '', watch: '' }, 'a note'); assert.equal(saidBy('V=x && APP=$PWD && npx wrangler deploy'), null);
  });
  test('copies are taken of the database the app works with, also when the office knew another one; every database of the command is looked at', async () => {
    const cf = await moved(), [one, two] = [randomUUID(), randomUUID()], known = () => rows(cf, 'SELECT id FROM databases'); cf.d1.push({ name: 'stock-data', uuid: one }, { name: 'stock-old', uuid: two }); cf.sql(cf.d1[0].uuid).prepare('INSERT INTO databases (aud, id) VALUES (?, ?)').run(HEX, two);
    put(cf, GUARD(` --d1 ${one} --d1 ${two}`)); let r = await run(cf, `${APP} --project acme/stock --yes`); assert.equal(r.code, 0, r.text); assert.deepEqual(known(), [{ id: two }], 'one of them: it stays'); assert.ok(!r.text.includes('the copies were taken'));
    put(cf, GUARD(` --d1 ${one}`)); r = await run(cf, `${APP} --project acme/stock`); assert.match(r.text, new RegExp(`works with the database ${one}, but the copies were taken of ${two}`)); assert.deepEqual(known(), [{ id: two }], 'only a plan');
    assert.equal((await run(cf, `${APP} --project acme/stock --yes`)).code, 0); assert.deepEqual(known(), [{ id: one }]);
  });
  test('a database made with the app stays also when --data is not said again', async () => {
    const cf = await ready(); await run(cf, `${APP} --data --yes`); const own = cf.d1.at(-1).uuid; const { code, text } = await run(cf, `${APP} --project acme/stock --yes`); assert.equal(code, 0, text);
    assert.match(whole([...cf.builds.values()][0].production_settings), new RegExp(` --d1 ${own} `));
  });
  test('somebody emptied the command and the card stayed: its databases and storages are not lost', async () => {
    const cf = await moved(), [one, two] = [randomUUID(), randomUUID()]; cf.d1.push({ name: 'stock-data', uuid: one }, { name: 'stock-old', uuid: two }); const command = put(cf, ''), s = [...cf.builds.values()][0].production_settings, many = cf.d1.length;
    s.environment_variables = { TEAMWAIN_CARD: { value: `--name stock --team acme.cloudflareaccess.com --aud ${HEX} --d1 ${one} --d1 ${two} --r2 eu/stock-files`, is_secret: false } }; const { code, text } = await run(cf, `${APP} --data --project acme/stock --yes`); assert.equal(code, 0, text);
    assert.match(command(), new RegExp(`^V=f{40} .* --d1 ${one} --d1 ${two} --r2 eu/stock-files $`)); assert.equal(cf.d1.length, many, 'no new database'); assert.deepEqual(rows(cf, 'SELECT id FROM databases'), [{ id: one }]);
    s.deploy_command = ''; s.environment_variables.TEAMWAIN_CARD.value = `--name stock --d1 ${one}`; const before = state(cf); assert.match((await run(cf, `${APP} --project acme/stock --yes`)).text, /cannot be read \(.+no --team\)/); assert.equal(state(cf), before, 'a broken card stops it');
    for (const line of ['', GUARD('').replace(/ --name stock.* && cd ready/, ' && cd ready')]) { s.deploy_command = line; s.environment_variables.TEAMWAIN_CARD.value = `--name offers --team acme.cloudflareaccess.com --aud ${HEX} --r2 eu/offers-files`; const as = state(cf); for (const yes of ['', ' --yes']) { const r = await run(cf, `${APP} --project acme/stock${yes}`); assert.equal(r.code, 1); assert.match(r.text, /cannot be read \(--name offers\)/); } assert.equal(state(cf), as, 'the card of another app brings its storage, so it is never taken'); }
    s.environment_variables.TEAMWAIN_CARD = { value: `--name stock --r2 eu/stock-files`, is_secret: true }; s.deploy_command = ''; const hidden = state(cf); assert.match((await run(cf, `${APP} --project acme/stock --yes`)).text, /cannot be read \(TEAMWAIN_CARD: secret\)[^]*the variable TEAMWAIN_CARD/); assert.equal(state(cf), hidden);
  });
  test('refresh: a fault of Cloudflare is no app without a project', async () => {
    const cf = await ready(); await run(cf, `${APP} --project acme/stock --yes`); const go = cf.fetchImpl; cf.fetchImpl = (href, init) => (init?.method === 'GET' && /\/builds\/workers\/[^/]+$/.test(String(href)) ? Response.json({ success: false, errors: [] }, { status: 503 }) : go(href, init));
    const { code, text } = await run(cf, 'refresh --yes'); assert.equal(code, 1); assert.match(text, /Stock: was not put out again \(Cloudflare 503[^]*Run the same command again/); assert.doesNotMatch(text, /not connected to a project/);
  });
  test('refresh: one app that cannot be put out does not stop the others, and is named; the card of another app is never put out', async () => {
    const cf = await ready(), of = (name) => cf.builds.get(cf.workers.find((w) => w.name === name)?.id).production_settings, app = (name, title) => `app --name ${name} --title "${title}" --admin ${ADMIN}`; await run(cf, `${app('hand', 'Hand')} --yes`); for (const [name, title] of [['bills', 'Bills'], ['stock', 'Stock'], ['trips', 'Trips']]) assert.equal((await run(cf, `${app(name, title)} --project acme/stock --yes`)).code, 0, name);
    const card = of('bills').environment_variables.TEAMWAIN_CARD; for (const [bad, why] of [[{ ...card, value: card.value.replace('--name bills', '--name stock') }, /\(--name stock\)/], [{ value: card.value, is_secret: true }, /\(TEAMWAIN_CARD: secret\)/], [{ ...card, value: '--nonsense' }, /not allowed/]]) {
      of('bills').environment_variables.TEAMWAIN_CARD = bad; cf.started.length = 0; const before = JSON.stringify(of('bills')), { code, text } = await run(cf, `refresh --commit ${'e'.repeat(40)} --yes`); assert.equal(code, 1); assert.match(text, why); assert.match(text, /Bills: was not put out again[^]*Stock: being put out again[^]*Trips: being put out again[^]*not connected to a project[^]*Hand/); assert.deepEqual([cf.started, JSON.stringify(of('bills'))], [['stock', 'trips'], before]);
    }
  });
  test('refresh: a key that Cloudflare refuses is said as a key, and a command of somebody else is left to a person', async () => {
    const cf = await ready(); await run(cf, `${APP} --project acme/stock --yes`); const go = cf.fetchImpl;
    for (const status of [401, 403]) { cf.fetchImpl = (href, init) => (/\/builds\/workers\//.test(String(href)) ? Response.json({ success: false, errors: [] }, { status }) : go(href, init)); const { code, text } = await run(cf, 'refresh --yes'); assert.equal(code, 1); assert.match(text, /refused the key[^]*Make a new one/); }
    cf.fetchImpl = go; cf.builds.get(cf.workers.find((w) => w.name === 'stock').id).production_settings.deploy_command = `V=${'a'.repeat(40)} && npx wrangler deploy`; const { code, text } = await run(cf, 'refresh --yes'); assert.equal(code, 0); assert.match(text, /not connected to a project[^]*Stock/); assert.doesNotMatch(text, /otherCommand/);
  });
  test('a project that is connected and refused by Cloudflare needs no permission on GitHub', async () => {
    const cf = await ready(); await run(cf, `${APP} --project acme/stock --yes`); cf.refuse = (m) => m === 'PATCH'; const { text } = await run(cf, `${APP} --project acme/stock --yes`); assert.match(text, /refused the key/); assert.doesNotMatch(text, /one-time permission|in a while/);
  });
  test('the list of people or a database of another app in the command, and a command of somebody else: nothing changes', async () => {
    const cf = await moved(), other = randomUUID(); cf.d1.push({ name: 'offers', uuid: other }); cf.sql(cf.d1[0].uuid).prepare('INSERT INTO apps (aud, name) VALUES (?, ?)').run('c'.repeat(64), 'Offers'); cf.sql(cf.d1[0].uuid).prepare('INSERT INTO databases (aud, id) VALUES (?, ?)').run('c'.repeat(64), other);
    for (const [command, why] of [[GUARD(` --d1 ${cf.d1[0].uuid}`), /does not belong to the office/], [GUARD(` --d1 ${other}`), /does not belong to the office/], [GUARD(` --d1 ${randomUUID()} --d1 ${cf.d1[0].uuid}`), /does not belong to the office/], [GUARD(` --d1 ${randomUUID()} --d1 ${other}`), /does not belong to the office/], ['npx wrangler deploy', /put out in Cloudflare by another command/]]) {
      put(cf, command); const before = state(cf);
      for (const yes of ['', ' --yes']) { const { code, text } = await run(cf, `${APP} --project acme/stock${yes}`); assert.equal(code, 1); assert.match(text, why); assert.equal(state(cf), before); }
    }
  });
  test('a rule is added to its lock and everything else of the lock stays; a lock in front of more programs stops it', async () => {
    const cf = await moved(), lock = lockOf(cf, 'stock'); Object.assign(lock, { session_duration: '6h', allowed_idps: ['pin'], custom_deny_message: 'Ask Jana', logo_url: null, created_at: '2026-01-01T00:00:00Z', destinations: [...lock.destinations, { type: 'public', uri: 'stock.acme.example' }] }); const was = structuredClone(lock);
    let sent; const go = cf.fetchImpl; cf.fetchImpl = async (href, init) => { if (init?.method === 'PUT' && String(href).includes('/access/apps/')) sent = JSON.parse(init.body); return go(href, init); };
    assert.equal((await run(cf, `${APP} --yes`)).code, 0); const now = lockOf(cf, 'stock');
    assert.deepEqual([now.destinations, now.session_duration, now.allowed_idps, now.custom_deny_message, now.name, now.aud, now.policies.map((p) => p.precedence)], [was.destinations, '6h', ['pin'], 'Ask Jana', 'stock', HEX, [1, 2]]);
    assert.deepEqual(['id', 'aud', 'created_at', 'logo_url'].filter((k) => k in sent), [], 'what Cloudflare fills in is not sent back');
    const less = await moved(), all = less.fetchImpl; lockOf(less, 'stock').destinations.push({ type: 'public', uri: 'stock.acme.example' }); less.fetchImpl = async (href, init) => { const r = await all(href, init); if (init?.method !== 'PUT' || !String(href).includes('/access/apps/')) return r; const j = await r.json(); j.result.destinations = j.result.destinations.slice(0, 1); return Response.json(j); };
    assert.match((await run(less, `${APP} --yes`)).text, /has other rules in Cloudflare than expected/, 'an address got lost on the way');
    const two = await moved(); two.workers.push({ name: 'web', id: 'e'.repeat(32) }); lockOf(two, 'stock').destinations.push({ type: 'worker', worker_id: 'e'.repeat(32) }); const before = state(two);
    for (const yes of ['', ' --yes']) { const { code, text } = await run(two, `${APP}${yes}`); assert.equal(code, 1); assert.match(text, /The lock "stock" stands in front of several programs/); assert.equal(state(two), before); }
  });
});

describe('a run that stopped halfway', () => {
  test('--renew: a key is stored first, and only then the older one goes; the next run puts everything right', async () => {
    const cf = await ready(), old = cf.tokens.map((t) => t.id), sealed = cf.secrets.get('company-core').get('CF_APPS'); cf.refuse = (m, p) => m === 'PUT' && p.endsWith('/secrets') && cf.tokens.length > 2;
    const { code, text } = await run(cf, `${SETUP} --renew --yes`); assert.equal(code, 1); assert.match(text, /new keys[^]*again with --renew/, 'without it the old key would stay valid'); assert.ok(old.every((id) => cf.tokens.some((t) => t.id === id)), 'the old key still works'); assert.equal(cf.secrets.get('company-core').get('CF_APPS'), sealed);
    cf.refuse = (m, p) => p.endsWith('/access/policies'); const plain = await run(cf, `${SETUP} --yes`), plan = await run(cf, `${SETUP} --renew`); for (const r of [plain, plan]) assert.equal(r.code, 1); for (const r of [plain, plan]) assert.doesNotMatch(r.text, /again with --renew/, 'said only when new keys were asked for and did not come');
    cf.refuse = null; const last = await run(cf, `${SETUP} --renew --yes`); assert.equal(last.code, 0); assert.doesNotMatch(last.text, /again with --renew/); assert.equal(cf.tokens.length, 2);
  });
  test('T144: --renew that stopped after the keys were changed says so, and that an ordinary run finishes the rest', async () => {
    const cf = await ready(), gone = () => cf.log.filter((l) => l.startsWith('DELETE /tokens/')).length, DONE = /new keys are in use[^]*without --renew/, AGAIN = /again with --renew/;
    cf.refuse = (m, p) => gone() === 2 && p.endsWith('/query'); const late = await run(cf, `${SETUP} --renew --yes`); assert.equal(late.code, 1); assert.match(late.text, DONE); assert.doesNotMatch(late.text, AGAIN); assert.equal(cf.tokens.length, 2);
    cf.refuse = null; const keys = JSON.stringify([...cf.secrets.get('company-core')]), rest = await run(cf, `${SETUP} --yes`); assert.equal(rest.code, 0); assert.equal(JSON.stringify([...cf.secrets.get('company-core')]), keys, 'nothing is left to change'); assert.doesNotMatch(rest.text, DONE);
    cf.log.length = 0; cf.refuse = (m) => m === 'DELETE' && gone() === 2; const old = await run(cf, `${SETUP} --renew --yes`); assert.equal(old.code, 1); assert.match(old.text, AGAIN, 'one old key could not be deleted and still works'); assert.doesNotMatch(old.text, DONE); assert.equal(cf.tokens.length, 3);
    cf.refuse = (m, p) => p.endsWith('/query'); cf.log.length = 0; const plain = await run(cf, `${SETUP} --yes`); assert.equal(plain.code, 1); assert.doesNotMatch(plain.text, DONE, 'nobody asked for new keys');
  });
  test('--renew that stopped once the secret of the watcher was changed: an ordinary run puts it right', async () => {
    const secret = (cf) => cf.secrets.get('company-core').get('WATCH_SECRET'), cf = await ready(), old = secret(cf); cf.refuse = (m, p) => m === 'PUT' && p.endsWith('/secrets');
    assert.equal((await run(cf, `${SETUP} --renew --yes`)).code, 1); assert.equal(secret(cf), old); cf.refuse = null; assert.equal((await run(cf, `${SETUP} --yes`)).code, 0); const now = secret(cf); assert.notEqual(now, old, 'the old one ends within an hour, the watcher would be blind'); await run(cf, `${SETUP} --yes`); assert.equal(secret(cf), now, 'and then it stays');
  });
  test('a new sign-in of the watcher and a run that stopped before its secret was stored: the next one stores a new one', async () => {
    const secret = (cf) => cf.secrets.get('company-core').get('WATCH_SECRET');
    for (const [how, stop] of [['the rule was refused', (cf) => { cf.refuse = (m, p) => m === 'PUT' && p.startsWith('/access/policies/'); }], ['the last part was not put out', (cf) => { cf.breaks = (step) => step.includes('wrangler.desk.toml'); }], ['the secret itself was refused', (cf) => { cf.refuse = (m, p) => m === 'PUT' && p.endsWith('/secrets'); }]]) {
      const cf = await ready(), old = secret(cf); cf.machines.length = 0; stop(cf); assert.equal((await run(cf, `${SETUP} --yes`)).code, 1, how); assert.equal(secret(cf), old, how);
      cf.refuse = cf.breaks = null; const { code, text } = await run(cf, `${SETUP} --yes`); assert.equal(code, 0, `${how}\n${text}`); assert.notEqual(secret(cf), old, `${how}: the watcher would stay blind`); const now = secret(cf); await run(cf, `${SETUP} --yes`); assert.equal(secret(cf), now, 'and then it stays');
    }
  });
  test('e-mails and the page of GitHub said once are kept', async () => {
    const cf = fakeCloudflare(), texts = []; const step = cf.run, { readFileSync } = await import('node:fs'); cf.run = async (cmd, args, o) => { if (args.includes('wrangler.core.toml')) texts.push(readFileSync(`${o.cwd}/wrangler.core.toml`, 'utf8') + readFileSync(`${o.cwd}/wrangler.admin.toml`, 'utf8')); return step(cmd, args, o); };
    await run(cf, `${SETUP} --mail-from notices@acme.example --github acme --yes`); await run(cf, `${SETUP} --yes`);
    for (const t of texts) { assert.match(t, /\[\[send_email\]\]/); assert.match(t, /notices@acme\.example/); assert.match(t, /github\.com\/orgs\/acme\/people/); } assert.equal(texts.length, 2);
  });
});
