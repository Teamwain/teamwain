// T269 (#1617): before asking from an AI is switched on: whatever fails, the command names the app where the sign-in for AI tools may have stayed on, does not end well, and the same command finishes it. OFFLINE: a made-up Cloudflare, invented names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '#bin/commands/office.mjs';
import { say } from '../words.mjs';
import { ADMIN, DEPLOY, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';

const ON = 'ask --app stock on --yes', OFF = 'ask --app stock off', SENSITIVE = `app --name wages --title Wages --admin ${ADMIN} --sensitive`;
const office = async (cf, line) => {
  const said = [], code = await main([...line.split(' '), '--lang', 'en'], { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY }, write: (l) => said.push(l), deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {} } }), text = said.join('\n');
  assert.doesNotMatch(text, /undefined|null|\{\w+\}|\[object/); return { code, text };
};
const db = (cf) => cf.sql(cf.d1.find((d) => d.name === 'people').uuid), names = (cf, table) => db(cf).prepare(`SELECT a.name FROM ${table} k JOIN apps a ON a.aud = k.aud`).all().map((r) => r.name);
const lockOf = (cf, name) => cf.apps.find((a) => a.destinations[0].worker_id === cf.workers.find((w) => w.name === name).id), isOn = (cf, name = 'stock') => lockOf(cf, name).oauth_configuration?.enabled === true;
/** Stock reads from Wages; `asks` = the AI may ask Stock. `cf.broken(method, path)` = 'before' or 'after' the change Cloudflare answers with 503. */
async function company({ asks = true } = {}) {
  const cf = fakeCloudflare(), known = cf.fetchImpl;
  cf.fetchImpl = async (href, init = {}) => {
    const { pathname } = new URL(href), method = init.method ?? 'GET', path = pathname.replace(/^.*\/accounts\/[^/]+(?=\/)/, ''), when = cf.broken?.(method, path), down = () => Response.json({ success: false, errors: [{ code: 1 }] }, { status: cf.status ?? 503 });
    if (when === 'before' || (cf.noSql && cf.noSql.test(init.body ?? ''))) return down();
    if (path === '/workers/domains') return Response.json({ success: true, errors: [], result: cf.domains ?? [] });
    const id = method === 'GET' && /^\/access\/apps\/([^/]+)$/.exec(path)?.[1];
    if (id) return Response.json({ success: true, errors: [], result: structuredClone(cf.apps.find((a) => a.id === id)) });
    const answer = await known(href, init); return when === 'after' ? down() : answer;
  };
  for (const line of [`setup --admin ${ADMIN} --yes`, `app --name stock --title Stock --admin ${ADMIN} --yes`, `app --name wages --title Wages --admin ${ADMIN} --yes`, ...(asks ? [ON] : [])]) assert.equal((await office(cf, line)).code, 0);
  db(cf).exec(`INSERT INTO sets (id, aud, name, columns, rows, at) VALUES (1, '${lockOf(cf, 'wages').aud}', 'Wages', '[]', '[]', 'x'); INSERT INTO links (aud, set_id, columns, state, at, actor) VALUES ('${lockOf(cf, 'stock').aud}', 1, '[]', 'allowed', 'x', 'x')`);
  assert.equal(isOn(cf), asks); return cf;
}
const share = (cf) => lockOf(cf, 'stock').destinations.push({ type: 'worker', worker_id: '8'.repeat(32) });
const isLock = (method) => (m, p) => (m === method && /^\/access\/apps\/./.test(p));

test('1: Cloudflare does not show the locks when an app gets sensitive data: every app where the sign-in may be on is named, the same command finishes it', async () => {
  const marked = (cf) => db(cf).prepare('SELECT 1 FROM cards WHERE sensitive = 1').all().length > 0;
  for (const [what, broken] of [['the locks', (m, p) => m === 'GET' && p === '/access/apps'], ['the programs', (m, p) => m === 'GET' && p === '/workers/workers'], ['one lock', isLock('GET')]]) {
    const cf = await company(); cf.broken = (m, p) => marked(cf) && broken(m, p) && 'before';
    const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 1, what); assert.match(text, /Stock: we do not know whether the sign-in for AI tools is on[^]*choose off[^\n]*: stock(\n|$)/, what);
    if (what !== 'one lock') assert.match(text, /Wages: we do not know[^\n]*: wages(\n|$)/, what);
    assert.deepEqual([names(cf, 'asking'), names(cf, 'ask_sign_in'), isOn(cf)], [[], ['Stock'], true], what);
    cf.broken = null; const again = await office(cf, `${SENSITIVE} --yes`); assert.equal(again.code, 0, again.text); assert.deepEqual([names(cf, 'ask_sign_in'), isOn(cf)], [[], false], what);
  }
});

test('1: the database does not say which apps those are: at least the app itself is named', async () => {
  const cf = await company(), known = cf.fetchImpl; cf.fetchImpl = async (href, init) => (/AS noted/.test(init?.body ?? '') ? Response.json({ success: false, errors: [{ code: 7500 }] }, { status: 500 }) : known(href, init));
  const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 1); assert.match(text, /Wages: we do not know whether[^\n]*: wages(\n|$)/); assert.deepEqual(names(cf, 'asking'), []);
  cf.fetchImpl = known; assert.equal((await office(cf, `${SENSITIVE} --yes`)).code, 0); assert.equal(isOn(cf), false);
});

test('2: switching on, the answer of Cloudflare is lost: it is said what may have happened, the same command finishes it and off takes it back', async () => {
  for (const when of ['before', 'after']) for (const next of [ON, `${OFF} --yes`]) {
    const cf = await company({ asks: false }); db(cf).exec('DELETE FROM links'); cf.broken = (m, p) => isLock('PUT')(m, p) && when;
    const { code, text } = await office(cf, ON); assert.equal(code, 1); assert.match(text, /Stock: we do not know whether the sign-in for AI tools is on[^]*the same way again[^]*choose off[^\n]*: stock\n/);
    assert.deepEqual([names(cf, 'asking'), names(cf, 'ask_sign_in'), isOn(cf)], [[], ['Stock'], when === 'after']);
    cf.broken = null; const again = await office(cf, next); assert.equal(again.code, 0, again.text); assert.deepEqual([names(cf, 'asking'), isOn(cf)], next === ON ? [['Stock'], true] : [[], false]);
  }
});

test('3: a lock of more programs: the plan of `app --sensitive` names the app, the run does not end well while the sign-in is on', async () => {
  const cf = await company(); share(cf); const plan = await office(cf, SENSITIVE);
  assert.equal(plan.code, 0); assert.match(plan.text, /Stock: asking from an AI would end, but the sign-in for AI tools would stay on[^\n]*"Teamwain app: stock"[^\n]*several programs/); assert.deepEqual(names(cf, 'asking'), ['Stock']);
  for (let i = 0; i < 2; i += 1) { const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 1); assert.match(text, /"Teamwain app: stock" in Cloudflare stands in front of several programs/); assert.deepEqual([names(cf, 'asking'), names(cf, 'ask_sign_in'), isOn(cf)], [[], ['Stock'], true]); }
  lockOf(cf, 'stock').oauth_configuration.enabled = false; // by a person in Cloudflare
  assert.equal((await office(cf, `${SENSITIVE} --yes`)).code, 0); assert.deepEqual(names(cf, 'ask_sign_in'), []);
});

test('3: `ask off` at such a lock says the same: the questions end, the command ends well only when the sign-in is off', async () => {
  const cf = await company(); share(cf); const plan = await office(cf, OFF); assert.match(plan.text, /Stock: asking from an AI would end, but/); assert.doesNotMatch(plan.text, /would be switched off/);
  for (let i = 0; i < 2; i += 1) { const { code, text } = await office(cf, `${OFF} --yes`); assert.equal(code, 1); assert.match(text, /nobody can ask it[^]*several programs/); assert.deepEqual([names(cf, 'asking'), names(cf, 'ask_sign_in')], [[], ['Stock']]); }
  lockOf(cf, 'stock').oauth_configuration.enabled = false; assert.equal((await office(cf, `${OFF} --yes`)).code, 0); assert.deepEqual(names(cf, 'ask_sign_in'), []);
});

test('4: an office with migration 0024 and without 0025: sensitive data end the asking and the sign-in there too, also when the first run fails', async () => {
  for (const fails of [false, true]) {
    const cf = await company(); db(cf).exec('DROP TABLE ask_sign_in'); const plan = await office(cf, SENSITIVE); assert.match(plan.text, /Stock: would work with sensitive data/);
    if (fails) { cf.broken = (m, p) => isLock('PUT')(m, p) && 'before'; const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 1); assert.match(text, /Stock: the sign-in for AI tools stayed on/); assert.deepEqual([names(cf, 'asking'), isOn(cf)], [[], true]); cf.broken = null; }
    const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 0, text); assert.match(text, /Stock: works with sensitive data, the sign-in for AI tools in Cloudflare is off/);
    assert.deepEqual([names(cf, 'asking'), isOn(cf)], [[], false]); assert.deepEqual(db(cf).prepare('SELECT kind FROM notices').all().map((r) => r.kind), ['ask-secret']);
  }
});

test('the new sentences are whole in every language', () => {
  for (const lang of ['cs', 'en', 'de']) for (const word of ['askMaybe', 'askStill', 'askShared', 'wouldShare', 'askRuns', 'askShareOn']) { const text = say(lang)(word, { title: 'Stock', app: 'stock', name: 'Lock' }); assert.match(text, /Stock/); assert.doesNotMatch(text, /undefined|\{\w+\}/); }
});

const PUT = isLock('PUT'), put = (cf, status = 503) => { cf.status = status; cf.broken = (m, p) => PUT(m, p) && 'before'; }, calm = (cf) => { cf.broken = null; cf.noSql = null; cf.status = 503; };
const STOCK = `app --name stock --title Stock --admin ${ADMIN}`;

test('R1: an app with the mark removed and added again: the first run fails, the next one without --sensitive does not end well until the sign-in is off', async () => {
  const cf = await company(), { aud } = lockOf(cf, 'stock'); db(cf).exec(`PRAGMA foreign_keys = ON; DELETE FROM apps WHERE aud = '${aud}'; INSERT INTO marked (thing, at) VALUES ('${aud}', 'x')`);
  assert.match((await office(cf, STOCK)).text, /Stock: would work with sensitive data/, 'the plan knows it although the app is not in the list');
  put(cf); const first = await office(cf, `${STOCK} --yes`); assert.equal(first.code, 1); assert.match(first.text, /Stock: the sign-in for AI tools stayed on/); assert.equal(db(cf).prepare('SELECT 1 FROM marked').all().length, 0);
  const second = await office(cf, `${STOCK} --yes`); assert.equal(second.code, 1); assert.doesNotMatch(second.text, /✅/); assert.equal(isOn(cf), true);
  calm(cf); assert.match((await office(cf, STOCK)).text, /Stock: would work with sensitive data/); assert.equal((await office(cf, `${STOCK} --yes`)).code, 0); assert.deepEqual([isOn(cf), names(cf, 'ask_sign_in')], [false, []]);
});

test('R1: an app without sensitive data keeps its sign-in and its questions', async () => {
  const cf = await company(); assert.equal((await office(cf, `${STOCK} --yes`)).code, 0); assert.deepEqual([isOn(cf), names(cf, 'asking')], [true, ['Stock']]);
});

test('R2, R3: the first run without migration 0025 fails, then the office is renewed (and its history tidied): the same command still switches it off', async () => {
  for (const tidy of [false, true]) {
    const cf = await company(); db(cf).exec('DROP TABLE ask_sign_in'); put(cf); assert.equal((await office(cf, `${SENSITIVE} --yes`)).code, 1);
    if (tidy) db(cf).exec("DELETE FROM history WHERE action = 'ask-on'"); else db(cf).exec("DELETE FROM history WHERE action = 'ask-secret'");
    for (const renewed of [false, true]) { if (renewed) db(cf).exec('CREATE TABLE ask_sign_in (aud TEXT PRIMARY KEY, at TEXT NOT NULL); INSERT INTO ask_sign_in (aud, at) SELECT aud, at FROM asking'); const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 1); assert.match(text, /Stock: the sign-in for AI tools stayed on/); }
    calm(cf); assert.equal((await office(cf, `${SENSITIVE} --yes`)).code, 0); assert.equal(isOn(cf), false);
  }
});

test('R4: the database refuses the card or the end of the questions: the apps are named, and with them only those where it is on', async () => {
  for (const noSql of [/INSERT INTO cards/, /DELETE FROM asking/]) {
    const cf = await company(); cf.noSql = noSql; const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 1); assert.match(text, /Stock: the sign-in for AI tools stayed on[^\n]*: stock\n/); assert.doesNotMatch(text, /Wages: (we do not|the sign-in)/); assert.equal(isOn(cf), true);
    calm(cf); assert.equal((await office(cf, `${SENSITIVE} --yes`)).code, 0); assert.equal(isOn(cf), false);
  }
  const off = await company(); lockOf(off, 'stock').oauth_configuration.enabled = false; off.noSql = /INSERT INTO cards/; assert.doesNotMatch((await office(off, `${SENSITIVE} --yes`)).text, /Stock: /, 'switched off by hand already');
  const cf = await company(); cf.noSql = /INSERT INTO cards|AS noted/; assert.match((await office(cf, `${SENSITIVE} --yes`)).text, /Wages: we do not know whether[^\n]*: wages\n/);
  const late = await company(); let asked = 0; late.noSql = { test: (body) => /AS noted/.test(body) && (asked += 1) > 1 }; const { code, text } = await office(late, `${SENSITIVE} --yes`); assert.equal(code, 1); assert.match(text, /Stock: the sign-in for AI tools stayed on/, 'known from before the change'); assert.match(text, /did not work: Cloudflare 503/);
});

test('R5: `ask off` that fails early names the app; the same command finishes it', async () => {
  const locks = (m, p) => m === 'GET' && p === '/access/apps' && 'before', one = (m, p) => isLock('GET')(m, p) && 'before';
  for (const [broken, noSql, said] of [[locks, null, /stock: we do not know whether/], [one, null, /Stock: we do not know whether/], [null, /'ask-off'/, /Stock: the sign-in for AI tools stayed on/]]) {
    const cf = await company(); Object.assign(cf, { broken, noSql }); const { code, text } = await office(cf, `${OFF} --yes`); assert.equal(code, 1); assert.match(text, said); assert.deepEqual([names(cf, 'asking'), isOn(cf)], [['Stock'], true]);
    assert.doesNotMatch((await office(cf, OFF)).text, /we do not know/, 'a plan was not to switch anything off'); calm(cf); assert.equal((await office(cf, `${OFF} --yes`)).code, 0); assert.equal(isOn(cf), false);
  }
  const cf = await company(); lockOf(cf, 'stock').oauth_configuration.enabled = false; cf.noSql = /'ask-off'/; const { code, text } = await office(cf, `${OFF} --yes`); assert.equal(code, 1); assert.match(text, /Stock: the sign-in for AI tools is off in Cloudflare, but we do not know/);
  assert.doesNotMatch((await office(await company(), 'ask --app nothing off --yes')).text, /nothing: we do not know/);
});

test('R6: switching on is refused after a lost answer: it is said that the sign-in is on', async () => {
  const lost = async () => { const cf = await company({ asks: false }); db(cf).exec('DELETE FROM links'); cf.broken = (m, p) => PUT(m, p) && 'after'; assert.equal((await office(cf, ON)).code, 1); calm(cf); assert.equal(isOn(cf), true); return cf; };
  const secret = await lost(); db(secret).exec('UPDATE cards SET sensitive = 1'); const said = await office(secret, ON); assert.equal(said.code, 1); assert.match(said.text, /Stock: the sign-in for AI tools stayed on[^]*sensitive data, so no AI may ask it/);
  secret.broken = (m, p) => isLock('GET')(m, p) && 'before'; assert.match((await office(secret, ON)).text, /Stock: we do not know whether[^]*sensitive data, so no AI may ask it/);
  calm(secret); assert.equal((await office(secret, `${OFF} --yes`)).code, 0); assert.doesNotMatch((await office(secret, ON)).text, /stayed on|do not know/);
  const shared = await lost(); share(shared); assert.match((await office(shared, ON)).text, /Stock: the lock "Teamwain app: stock"[^]*left as it was/);
});

test('R7: a shared lock: the run names the app like the plan; with the sign-in off already it is forgotten and ends well', async () => {
  const cf = await company(); share(cf); assert.match((await office(cf, `${SENSITIVE} --yes`)).text, /Stock: the lock "Teamwain app: stock"/); assert.match((await office(cf, `${OFF} --yes`)).text, /Stock: the lock "Teamwain app: stock"/);
  const off = await company(); share(off); lockOf(off, 'stock').oauth_configuration.enabled = false; assert.deepEqual(names(off, 'ask_sign_in'), ['Stock']);
  const { code, text } = await office(off, `${OFF} --yes`); assert.equal(code, 0); assert.match(text, /Stock: the lock "Teamwain app: stock"/); assert.deepEqual([names(off, 'asking'), names(off, 'ask_sign_in')], [[], []]);
});

test('R8: an app at an address of its own: the advice has the name of the program', async () => {
  const gone = (path) => (m, p) => m === 'GET' && p === path && 'before';
  for (const [broken, domains, app] of [[isLock('GET'), [], 'stock'], [gone('/access/apps'), [{ hostname: 'sklad.acme.example', service: 'stock' }], 'stock'], [gone('/workers/workers'), [], '-']]) {
    const cf = await company(); db(cf).exec("UPDATE cards SET url = 'https://sklad.acme.example/' WHERE url LIKE 'https://stock.%'"); cf.domains = domains;
    const marked = () => db(cf).prepare('SELECT 1 FROM cards WHERE sensitive = 1').all().length > 0; cf.broken = (m, p) => marked() && broken(m, p) && 'before';
    const { text } = await office(cf, `${SENSITIVE} --yes`); assert.match(text, new RegExp(`Stock: we do not know[^\\n]*: ${app}\\n`)); assert.doesNotMatch(text, /: sklad\n/);
  }
});

test('R9: the reason of Cloudflare is said, once: a refused key is not mended by running it again', async () => {
  for (const [status, said] of [[403, /refused the key \(Cloudflare 403/g], [503, /did not work: Cloudflare 503/g]]) for (const broken of [PUT, isLock('GET'), (m, p) => m === 'GET' && p === '/access/apps']) {
    const cf = await company(); cf.status = status; const marked = () => db(cf).prepare('SELECT 1 FROM cards WHERE sensitive = 1').all().length > 0; cf.broken = (m, p) => marked() && broken(m, p) && 'before';
    const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 1); assert.equal(text.match(said)?.length, 1, text);
  }
});

test('Cloudflare stored something else when the sign-in was to end: that very reason is said', async () => {
  const cf = await company(), known = cf.fetchImpl; cf.fetchImpl = async (href, init) => { const res = await known(href, init); if (init?.method !== 'PUT' || !href.includes('/access/apps/')) return res; const said = await res.json(); said.result.policies = []; return Response.json(said); };
  const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 1); assert.match(text, /something else for the lock "Teamwain app: stock"[^]*Check it in Cloudflare Access now/);
});

test('the plan of `app --sensitive`: Cloudflare does not say = no plan; where the sign-in is off nothing is promised', async () => {
  const cf = await company(); cf.broken = (m, p) => isLock('GET')(m, p) && 'before'; assert.equal((await office(cf, SENSITIVE)).code, 1);
  calm(cf); lockOf(cf, 'stock').oauth_configuration.enabled = false; const { code, text } = await office(cf, SENSITIVE); assert.equal(code, 0); assert.doesNotMatch(text, /Stock: /);
});

test('S1: an app that only borrows sensitive data: run by itself it does not end well either until the sign-in is off, and its plan says so', async () => {
  const cf = await company(); put(cf); const first = await office(cf, `${SENSITIVE} --yes`); assert.equal(first.code, 1); assert.match(first.text, /Stock: the sign-in for AI tools stayed on/);
  assert.equal(first.text.match(/Stock: the sign-in/g).length, 1, 'said once');
  const second = await office(cf, `${STOCK} --yes`); assert.equal(second.code, 1); assert.match(second.text, /Stock: the sign-in for AI tools stayed on/); assert.doesNotMatch(second.text, /✅/); assert.equal(isOn(cf), true);
  calm(cf); assert.match((await office(cf, STOCK)).text, /Stock: would work with sensitive data/); assert.equal((await office(cf, `${STOCK} --yes`)).code, 0); assert.deepEqual([isOn(cf), names(cf, 'ask_sign_in')], [false, []]);
});

test('S2: the lock of the app itself cannot be used: the plan and the run say that the asking and the sign-in go on', async () => {
  const mine = `${STOCK} --sensitive`, runs = /Stock: asking from an AI is still switched on/, stays = /Stock: the sign-in for AI tools is still on in Cloudflare[^\n]*"Teamwain app: stock"/, maybe = /Stock: we do not know whether/;
  for (const line of [mine, `${mine} --yes`]) {
    const cf = await company(); share(cf); const { code, text } = await office(cf, line); assert.equal(code, 1); assert.match(text, runs); assert.match(text, stays); assert.match(text, /Nothing was changed/); assert.deepEqual([names(cf, 'asking'), isOn(cf)], [['Stock'], true]);
    cf.broken = (m, p) => isLock('GET')(m, p) && 'before'; const lost = (await office(cf, line)).text; assert.match(lost, runs); assert.match(lost, maybe); calm(cf);
    cf.noSql = /AS noted/; const dumb = await office(cf, line); assert.equal(dumb.code, 1); assert.match(dumb.text, maybe); assert.match(dumb.text, /Nothing was changed/); calm(cf);
    lockOf(cf, 'stock').oauth_configuration.enabled = false; const half = (await office(cf, line)).text; assert.match(half, runs); assert.doesNotMatch(half, stays);
    db(cf).exec('DELETE FROM asking'); const none = await office(cf, line); assert.equal(none.code, 1); assert.doesNotMatch(none.text, /Stock: /);
    const plain = await company(); share(plain); assert.doesNotMatch((await office(plain, line.replace(' --sensitive', ''))).text, /Stock: /, 'without sensitive data nothing was to end');
    const rules = await company(); lockOf(rules, 'stock').policies.pop(); lockOf(rules, 'stock').policies.pop(); const other = await office(rules, line); assert.equal(other.code, 1); assert.match(other.text, runs); assert.match(other.text, /Stock: the sign-in for AI tools stayed on/);
  }
});

test('S3: the borrowing ended between the failure and the next run: the app is named, although its data are not sensitive any more', async () => {
  const cf = await company(); put(cf); assert.equal((await office(cf, `${SENSITIVE} --yes`)).code, 1); db(cf).exec('DELETE FROM links'); calm(cf);
  const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 0); assert.match(text, /Stock: the sign-in for AI tools stayed on[^\n]*: stock(\n|$)/); assert.deepEqual([isOn(cf), names(cf, 'ask_sign_in')], [true, ['Stock']]);
  assert.equal((await office(cf, `${OFF} --yes`)).code, 0); assert.doesNotMatch((await office(cf, `${SENSITIVE} --yes`)).text, /Stock: /);
  const dumb = await company(); dumb.noSql = /1 AS noted/; const lost = await office(dumb, `${SENSITIVE} --yes`); assert.equal(lost.code, 1, 'nobody knows whether one was left'); assert.match(lost.text, /did not work: Cloudflare 503/); calm(dumb); assert.equal((await office(dumb, `${SENSITIVE} --yes`)).code, 0);
  const fine = await company(); db(fine).exec('DELETE FROM links'); assert.doesNotMatch((await office(fine, `${SENSITIVE} --yes`)).text, /Stock: /, 'an app that may be asked is no leftover'); assert.equal(isOn(fine), true);
});

test('S4: without migration 0025, an app renamed since: it is named in the plan and when the end of the questions fails', async () => {
  const cf = await company(); db(cf).exec("DROP TABLE ask_sign_in; UPDATE apps SET name = 'Store' WHERE name = 'Stock'"); assert.match((await office(cf, SENSITIVE)).text, /Store: would work with sensitive data/);
  cf.noSql = /DELETE FROM asking/; const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 1); assert.match(text, /Store: the sign-in for AI tools stayed on/);
  calm(cf); assert.equal((await office(cf, `${SENSITIVE} --yes`)).code, 0); assert.equal(isOn(cf), false);
});

test('S5: the answer was lost when it was switched on, only `ask_sign_in` knows it: sensitive data end the sign-in there too', async () => {
  const cf = await company({ asks: false }); cf.broken = (m, p) => PUT(m, p) && 'after'; assert.equal((await office(cf, ON)).code, 1); calm(cf);
  assert.deepEqual([names(cf, 'asking'), names(cf, 'ask_sign_in'), isOn(cf)], [[], ['Stock'], true]); assert.equal(db(cf).prepare("SELECT 1 FROM history WHERE action LIKE 'ask-%'").all().length, 0);
  const { code, text } = await office(cf, `${SENSITIVE} --yes`); assert.equal(code, 0, text); assert.match(text, /Stock: works with sensitive data, the sign-in for AI tools in Cloudflare is off/); assert.deepEqual([isOn(cf), names(cf, 'ask_sign_in')], [false, []]);
});
