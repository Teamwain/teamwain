// T210 (#1421): `teamwain office ask`: may the AI of employees ask an app. OFFLINE: a made-up Cloudflare, invented names only.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '#bin/commands/office.mjs';
import { commandsOf, fieldsOf, mayAgain, requestOf, texts } from '../actions.mjs';
import { SECRET_APPS } from '../app.mjs';
import { ADMIN, DEPLOY, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';
import { APP, ready } from './fake-project.mjs';

const { SECRET: IN_GATE } = await import(new URL('../../../templates/starter-app/web-internal-people/src/people.mjs', import.meta.url).href), { SECRET } = await import(new URL('../../../templates/starter-app/web-internal-people/src/office/shared.mjs', import.meta.url).href); // a URL: core has no import of the template (coupling gate)
const REPO = { 'acme/stock': { id: 7, owner: { id: 9, login: 'acme' }, name: 'stock' }, [`acme/stock/branches/${encodeURIComponent('teamwain/zkouska')}`]: { name: 'x' } };
/** The made-up account does not show one lock by its number; here it does. */
function withLock(cf) {
  const known = cf.fetchImpl;
  cf.fetchImpl = async (href, init = {}) => {
    if (new URL(href).pathname.endsWith('/workers/domains')) { cf.log.push('GET /workers/domains'); return Response.json({ success: true, errors: [], result: cf.domains ?? [] }); }
    const id = /\/access\/apps\/([^/?]+)$/.exec(new URL(href).pathname)?.[1];
    if (!id || (init.method ?? 'GET') !== 'GET') { cf.before?.(init.method, new URL(href).pathname); return known(href, init); }
    const all = await (await known(href.replace(`/${id}`, '?page=1&per_page=50'), init)).json();
    return Response.json({ success: true, errors: [], result: structuredClone(all.result.find((a) => a.id === id)) });
  };
  return cf;
}
const office = async (cf, line, lang = 'en') => {
  const said = [], code = await main([...line.split(' '), '--lang', lang], { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY }, write: (l) => said.push(l), deps: { trials: true, fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {} } }), text = said.join('\n');
  for (const key of [TOKEN, DEPLOY]) assert.ok(!text.includes(key)); assert.doesNotMatch(text, /undefined|null|\{\w+\}|\[object/);
  return { code, text };
};
const ON = 'ask --app stock on', OFF = 'ask --app stock off', SENSITIVE = `app --name stock --title Stock --admin ${ADMIN} --sensitive --yes`;
const db = (cf) => cf.sql(cf.d1.find((d) => d.name === 'people').uuid), list = (cf, sql) => db(cf).prepare(sql).all().map((r) => ({ ...r }));
const lockOf = (cf, name = 'stock') => cf.apps.find((a) => a.destinations[0].worker_id === cf.workers.find((w) => w.name === name).id);
const asking = (cf) => list(cf, 'SELECT a.name FROM asking k JOIN apps a ON a.aud = k.aud').map((r) => r.name);
const noted = (cf) => list(cf, 'SELECT a.name FROM ask_sign_in k JOIN apps a ON a.aud = k.aud').map((r) => r.name);
const state = (cf) => JSON.stringify([cf.workers, cf.apps, cf.policies, list(cf, 'SELECT * FROM asking'), list(cf, 'SELECT * FROM ask_sign_in'), list(cf, 'SELECT * FROM history'), list(cf, 'SELECT * FROM notices')]);
/** A company with one live app; its lock has settings somebody chose by hand. */
async function company() {
  const cf = withLock(fakeCloudflare({ github: REPO }));
  for (const line of [`setup --admin ${ADMIN} --yes`, `app --name stock --title Stock --admin ${ADMIN} --data --project acme/stock --yes`]) assert.equal((await office(cf, line)).code, 0);
  Object.assign(lockOf(cf), { session_duration: '8h', custom_deny_message: 'Ask Eva', skip_interstitial: true, logo_url: null, oauth_configuration: { enabled: false, grant: { session_duration: '336h' } } });
  cf.log.length = 0; return cf;
}

describe('office ask', () => {
  test('on: only the sign-in for AI tools changes in the lock, and the app is in the list; off takes both back', async () => {
    const cf = await company(), before = structuredClone(lockOf(cf)), { code, text } = await office(cf, `${ON} --admin ${ADMIN} --yes`);
    assert.equal(code, 0, text); assert.match(text, /Stock: people who may enter the app can ask it/);
    const { logo_url: empty, ...rest } = before; assert.equal(empty, null);
    const seen = (lock) => ({ ...lock, policies: lock.policies.map((p) => p.id) });
    assert.deepEqual(seen(lockOf(cf)), seen({ ...rest, logo_url: null, oauth_configuration: { enabled: true, grant: { session_duration: '336h' } } }));
    assert.deepEqual(cf.changed().length, 1); assert.deepEqual(asking(cf), ['Stock']);
    assert.equal((await office(cf, `${OFF} --yes`)).code, 0); assert.deepEqual(asking(cf), []); assert.equal(lockOf(cf).oauth_configuration.enabled, false);
    assert.deepEqual(list(cf, "SELECT actor, action, app FROM history WHERE action LIKE 'ask-%' ORDER BY id"), [{ actor: ADMIN, action: 'ask-on', app: 'Stock' }, { actor: 'setup', action: 'ask-off', app: 'Stock' }]);
  });
  test('without --yes only a plan, and it says before the yes who will see the answers', async () => {
    const cf = await company(), before = state(cf);
    for (const [lang, sees] of [['en', /company whose AI the person uses sees the answer[^]*preparing the steps for each AI[^]*only a plan/], ['cs', /uvidí i firma, jejíž AI člověk používá/], ['de', /sieht auch die Firma, deren KI/]]) { const { code, text } = await office(cf, ON, lang); assert.equal(code, 0); assert.match(text, sees); }
    assert.equal((await office(cf, `${ON} --dry --yes`)).code, 0); assert.equal((await office(cf, OFF)).code, 0);
    assert.deepEqual(cf.changed(), []); assert.equal(state(cf), before);
  });
  test('again nothing changes; stopped anywhere it is finished by the same command', async () => {
    for (const line of [ON, OFF]) {
      const cf = await company(); if (line === OFF) await office(cf, `${ON} --yes`);
      cf.refuse = (m, p) => m === 'PUT' && p.startsWith('/access/apps/'); assert.equal((await office(cf, `${line} --yes`)).code, 1);
      assert.deepEqual(asking(cf), [], 'on without the sign-in is not on, and off holds although Cloudflare refused'); cf.refuse = null;
      assert.equal((await office(cf, `${line} --yes`)).code, 0); assert.deepEqual(asking(cf), line === ON ? ['Stock'] : []); assert.equal(lockOf(cf).oauth_configuration.enabled, line === ON);
      const before = state(cf); cf.log.length = 0; const { code, text } = await office(cf, `${line} --yes`); assert.equal(code, 0); assert.match(text, /already/); assert.deepEqual(cf.changed(), []); assert.equal(state(cf), before);
    }
    const cf = await company(); lockOf(cf).oauth_configuration.enabled = true; assert.equal((await office(cf, `${ON} --yes`)).code, 0); assert.deepEqual(asking(cf), ['Stock'], 'stopped after the sign-in'); assert.deepEqual(cf.changed(), []);
  });
  test('sensitive data: its own or borrowed, it cannot be switched on; also when they come during the run', async () => {
    const own = await company(); db(own).exec('UPDATE cards SET sensitive = 1');
    const borrowed = await company(), aud = lockOf(borrowed).aud; db(borrowed).exec(`INSERT INTO sources (id, kind, what, name, place, sensitive, at, actor) VALUES (1, 'google', 'files', 'Wages', '{}', 1, 'x', 'x'); INSERT INTO sets (id, source, name, columns, rows, at) VALUES (1, 1, 'Wages', '[]', '[]', 'x'); INSERT INTO links (aud, set_id, columns, state, at, actor) VALUES ('${aud}', 1, '[]', 'allowed', 'x', 'x')`);
    for (const cf of [own, borrowed]) { const { code, text } = await office(cf, `${ON} --yes`); assert.equal(code, 1); assert.match(text, /sensitive data, so no AI may ask it/); assert.deepEqual([asking(cf), cf.changed()], [[], []]); }
    const late = await company(); late.before = (m, p) => { if (m === 'PUT' && p.includes('/access/apps/')) db(late).exec('UPDATE cards SET sensitive = 1'); };
    assert.equal((await office(late, `${ON} --yes`)).code, 1); assert.deepEqual([asking(late), lockOf(late).oauth_configuration.enabled], [[], false]);
    assert.equal(SECRET_APPS, `${SECRET}SELECT aud FROM secret`, 'the office and the command mean the same by it'); assert.equal(IN_GATE, SECRET, 'and the gate too');
  });
  test('an app marked as sensitive by `office app` later: asking ends and the administrators hear about it, once', async () => {
    const cf = await company(); await office(cf, `${ON} --yes`);
    for (let i = 0; i < 2; i += 1) { assert.equal((await office(cf, SENSITIVE)).code, 0); assert.deepEqual(asking(cf), []); assert.deepEqual(list(cf, 'SELECT kind FROM notices'), [{ kind: 'ask-secret' }]); }
    assert.equal(list(cf, "SELECT id FROM history WHERE action = 'ask-secret'").length, 1); assert.equal(lockOf(cf).oauth_configuration.enabled, false); assert.deepEqual(noted(cf), []);
  });
  test('marked as sensitive, the sign-in for AI tools ends in Cloudflare too, also at an app that reads from it; the plan says it and what failed is finished by the same command', async () => {
    const both = async () => {
      const cf = await company(); assert.equal((await office(cf, `app --name wages --title Wages --admin ${ADMIN} --yes`)).code, 0); await office(cf, `${ON} --yes`);
      db(cf).exec(`INSERT INTO sets (id, aud, name, columns, rows, at) VALUES (1, '${lockOf(cf, 'wages').aud}', 'Wages', '[]', '[]', 'x'); INSERT INTO links (aud, set_id, columns, state, at, actor) VALUES ('${lockOf(cf).aud}', 1, '[]', 'allowed', 'x', 'x')`); cf.log.length = 0; return cf;
    };
    const line = `app --name wages --title Wages --admin ${ADMIN} --sensitive`, cf = await both(), before = state(cf), plan = await office(cf, line); assert.match(plan.text, /Stock: would work with sensitive data/); assert.deepEqual(cf.changed(), []); assert.equal(state(cf), before);
    const { code, text } = await office(cf, `${line} --yes`); assert.equal(code, 0, text); assert.match(text, /Stock: works with sensitive data, the sign-in for AI tools in Cloudflare is off/); assert.deepEqual([asking(cf), noted(cf), lockOf(cf).oauth_configuration.enabled], [[], [], false]); assert.deepEqual(list(cf, 'SELECT kind FROM notices'), [{ kind: 'ask-secret' }]);
    const broken = await both(); broken.refuse = (m, p) => m === 'PUT' && p.startsWith('/access/apps/'); const failed = await office(broken, `${line} --yes`); assert.equal(failed.code, 1); assert.match(failed.text, /Stock: the sign-in for AI tools stayed on[^]*choose off[^]*: stock/); assert.deepEqual([asking(broken), noted(broken)], [[], ['Stock']]);
    broken.refuse = null; assert.equal((await office(broken, `${line} --yes`)).code, 0); assert.deepEqual([noted(broken), lockOf(broken).oauth_configuration.enabled], [[], false]);
  });
  test('an address behind the lock that is not of this app is refused; its own one stands in the plan', async () => {
    for (const more of [{ type: 'public', uri: 'portal.acme.example/x' }, { uri: 'portal.acme.example' }, { type: 'all_workers' }]) { const cf = await company(); lockOf(cf).destinations.push(more); const { code, text } = await office(cf, `${ON} --yes`); assert.equal(code, 1); assert.match(text, more.uri ? /does not belong to this app: portal\.acme\.example\./ : /all_workers/); assert.deepEqual([asking(cf), cf.changed()], [[], []]); }
    const cf = await company(); lockOf(cf).destinations.push({ type: 'public', uri: 'stock.acme.example' }, { type: 'public', uri: 'stock.acme.workers.dev' }); cf.domains = [{ hostname: 'stock.acme.example', service: 'stock' }, { hostname: 'other.acme.example', service: 'web' }];
    const { code, text } = await office(cf, ON); assert.equal(code, 0); assert.match(text, /own address of the app "Stock" too: stock\.acme\.example\n/); assert.equal((await office(cf, `${ON} --yes`)).code, 0); assert.deepEqual(asking(cf), ['Stock']);
    const theirs = await company(); lockOf(theirs).destinations.push({ type: 'public', uri: 'stock.acme.example' }); theirs.domains = [{ hostname: 'stock.acme.example', service: 'web' }]; assert.equal((await office(theirs, `${ON} --yes`)).code, 1);
  });
  test('a lock without its rule is never switched on, also when the sign-in is on already', async () => {
    for (const asks of [false, true]) { const cf = await company(); if (asks) await office(cf, `${ON} --yes`); lockOf(cf).oauth_configuration.enabled = true; lockOf(cf).policies = []; cf.log.length = 0; const { code, text } = await office(cf, `${ON} --yes`); assert.equal(code, 1); assert.match(text, /is missing in the lock/); assert.deepEqual(cf.changed(), []); assert.equal(asking(cf).length, Number(asks)); }
  });
  test('the database fails after the change in Cloudflare: it is said that the sign-in stayed on, and the desk knows', async () => {
    const cf = await company(), known = cf.fetchImpl; cf.fetchImpl = async (href, init) => (/INSERT INTO asking/.test(init?.body ?? '') ? Response.json({ success: false, errors: [{ code: 7500 }] }, { status: 500 }) : known(href, init));
    const { code, text } = await office(cf, `${ON} --yes`); assert.equal(code, 1); assert.match(text, /Stock: the sign-in for AI tools stayed on in Cloudflare[^]*choose off[^]*: stock/); assert.deepEqual([asking(cf), noted(cf), lockOf(cf).oauth_configuration.enabled], [[], ['Stock'], true]);
    cf.fetchImpl = known; assert.equal((await office(cf, `${OFF} --yes`)).code, 0); assert.deepEqual([noted(cf), lockOf(cf).oauth_configuration.enabled], [[], false]);
    db(cf).exec(`INSERT INTO ask_sign_in VALUES ('${lockOf(cf).aud}', 'x')`); assert.equal((await office(cf, OFF)).code, 0); assert.deepEqual(noted(cf), ['Stock'], 'a plan writes nothing'); await office(cf, `${OFF} --yes`); assert.deepEqual(noted(cf), [], 'switched off by hand in Cloudflare');
  });
  test('what cannot be switched on: a trial, the desk, an app from elsewhere, an unknown one, a lock of more programs, an older office', async () => {
    const cf = await company(); assert.equal((await office(cf, 'trial --app stock --yes')).code, 0);
    cf.workers.push({ name: 'web', id: '9'.repeat(32) }); db(cf).exec("INSERT INTO outside_apps (id, name, url, at) VALUES (1, 'web', 'https://web.acme.workers.dev/', 'x')"); cf.log.length = 0; const before = state(cf);
    for (const [name, why] of [['stock-zkouska', /is a trial/], ['company-desk', /does not know the app/], ['web', /does not know the app/], ['nothing', /does not know the app/], ['STOCK', /cannot be a part/]]) { const { code, text } = await office(cf, `ask --app ${name} on --yes`); assert.equal(code, 1, name); assert.match(text, why, name); }
    assert.match((await office(cf, `${ON} --project acme/other --yes`)).text, /does not belong to this project/); assert.deepEqual(cf.changed(), []); assert.equal(state(cf), before);
    const shared = await company(); lockOf(shared).destinations.push({ type: 'worker', worker_id: '8'.repeat(32) }); assert.match((await office(shared, `${ON} --yes`)).text, /several programs/); assert.deepEqual([asking(shared), shared.changed()], [[], []]);
    db(shared).exec(`INSERT INTO asking VALUES ('${lockOf(shared).aud}', 'x')`); const off = await office(shared, `${OFF} --yes`); assert.equal(off.code, 0); assert.match(off.text, /left as it was/); assert.deepEqual([asking(shared), shared.changed()], [[], []]);
    const old = await company(); db(old).exec('DROP TABLE asking'); assert.match((await office(old, `${ON} --yes`)).text, /older and does not know asking/); assert.equal((await office(old, SENSITIVE)).code, 0);
  });
  test('Cloudflare stored something else: it is said and the app stays off', async () => {
    const cf = await company(), known = cf.fetchImpl; cf.fetchImpl = async (href, init) => { const res = await known(href, init); if (init?.method === 'PUT' && href.includes('/access/apps/')) { const said = await res.json(); said.result.policies = []; return Response.json(said); } return res; };
    const { code, text } = await office(cf, `${ON} --yes`); assert.equal(code, 1); assert.match(text, /Check it in Cloudflare Access now/); assert.deepEqual(asking(cf), []);
  });
  test('wrong words are refused before anything is asked', async () => {
    const cf = await company(); for (const line of ['ask', 'ask on', 'ask --app stock', 'ask --app stock maybe', 'ask --app stock on off', 'ask --remove stock on', 'refresh on']) assert.equal((await office(cf, `${line} --yes`)).code, 2, line);
    assert.deepEqual(cf.log, []);
  });
});

test('T251: from the form: a plan first, "yes" switches it on and off; sensitive data and another project: a sentence why and nothing changes', async () => {
  const FORM = { what: 'the AI may ask an app', admin: ADMIN, name: 'stock' }, s = await ready({ cf: withLock(fakeCloudflare()) }); await s.hand(APP); assert.equal((await s.say('yes')).code, 0, s.last());
  for (const [turn, will, done, on] of [['on', /switch on[^]*company whose AI the person uses/, /Stock: people who may enter the app can ask it/, ['Stock']], ['off', /switch off/, /nobody can ask it from their AI any more/, []]]) {
    const before = state(s.cf); s.cf.log.length = 0; assert.equal((await s.hand({ ...FORM, switch: turn })).code, 0, s.last()); assert.match(s.last(), will); assert.match(s.last(), /nothing has changed yet[^]*\*\*yes\*\*/); assert.deepEqual([s.cf.changed(), state(s.cf)], [[], before]);
    assert.equal((await s.say('yes')).code, 0, s.last()); assert.match(s.last(), done); assert.deepEqual(asking(s.cf), on);
  }
  const no = async (why) => { const before = state(s.cf); s.cf.log.length = 0; assert.equal((await s.hand({ ...FORM, switch: 'on' })).code, 1); assert.match(s.last(), why); await s.say('yes'); assert.match(s.last(), why); assert.deepEqual([s.cf.changed(), state(s.cf), asking(s.cf)], [[], before, []]); };
  const { git_repository: git } = s.cf.builds.get(s.cf.workers.find((w) => w.name === 'stock').id); git.repo_name = 'other'; await no(/does not belong to this project/); git.repo_name = 'stock';
  db(s.cf).exec('UPDATE cards SET sensitive = 1'); await no(/works with sensitive data, so no AI may ask it/);
});

test('from a task on GitHub: `what: ask`, only for the app of this very project', () => {
  const { request } = requestOf(fieldsOf(`what: ask\nadmin: ${ADMIN}\nname: stock\nswitch: ON`)); assert.deepEqual(request, { what: 'ask', name: 'stock', switch: 'on', admin: ADMIN, account: '' });
  assert.deepEqual(commandsOf(request, { repo: 'acme/stock', lang: 'cs' }), [['ask', '--app=stock', 'on', `--admin=${ADMIN}`, '--project=acme/stock', '--lang=cs']]);
  for (const turn of ['', 'maybe']) assert.deepEqual(requestOf({ ...request, switch: turn }), { problem: 'badValue' });
  assert.equal(mayAgain([['askSecret', {}]]), false);
  for (const lang of ['cs', 'en', 'de']) { const words = texts({ repo: 'acme/stock', lang }), all = [words.title(request), words.opened(request), words.plan(request, [['wouldAsk', { title: 'Stock' }], ['askKnow', {}]]), words.done([['askOn', { title: 'Stock' }]])].join('\n'); assert.doesNotMatch(all, /office\.\w+\.|teamwain office|undefined|\{\w+\}/, lang); }
});
