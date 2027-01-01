// T139 (#1295): who is responsible for an app, requests to be let in and the record. Every rule is asked by the database at the moment of the change. OFFLINE, invented people.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP, APP2, DESK_APP, JANA, OWNER, SIGNERS, connection, createDb } from './internal-helpers.mjs';
import { main } from '#bin/commands/office.mjs';
import { DEPLOY, TOKEN, fakeCloudflare } from '../../office/__tests__/fake-cloudflare.mjs';
import { PETR, change, page, withDesk } from './office-base.mjs';

const EVA = 'eva@acme.example', IVO = 'ivo@acme.example', app2 = `/app?id=${APP2}`, DAY = 86_400_000;
const load = (w, file) => import(`file://${join(w.starters, 'web-internal-people/src', file)}`);
/** What the page of the app says along with the choice: how it was when somebody opened it. */
const shown = async (w, aud = APP2) => /value="owners">.*?name="was" value="([^"]*)"/.exec((await page(w, `/app?id=${aud}`)).text)?.[1].replaceAll('&quot;', '"') ?? '';
const own = async (w, fields = {}, options) => change(w, app2, { action: 'owners', aud: APP2, owner: PETR, deputy: EVA, offered: 'yes', was: await shown(w, fields.aud), ...fields }, options);
/** Petr is responsible for Sklad, Eva is his deputy, colleagues may ask for it; Ivo and Jana are in the list. */
const start = async (w) => {
  await withDesk(w);
  for (const email of [PETR, EVA, IVO]) await w.admin({ action: 'add', email, role: 'user' });
  assert.equal((await own(w)).status, 303);
  return w;
};
const desk = async (w, email, lang = 'en') => (await w.desk('/', undefined, { email, lang })).text();
const press = async (w, email, fields, options) => (await w.desk('/', fields, { email, ...options })).status;
const ask = (w, email = JANA, aud = APP2) => press(w, email, { action: 'ask', aud });
const requests = (w) => w.db.rows('SELECT id, email, state FROM requests ORDER BY id');
const last = (w) => requests(w).at(-1)?.id;
const yes = (w, email, id = last(w)) => press(w, email, { action: 'let-in', id });
const grants = (w, aud = APP2) => w.db.rows('SELECT email FROM grants WHERE aud = ? ORDER BY email', aud).map((r) => r.email);
/** Both doors: the gate of Cloudflare and the lock of the app. */
const enters = async (w, email = JANA, aud = APP2) => { w.appEnv.ACCESS_AUD = aud; const { token } = await (await w.ask(w.question({ aud, identity: { email } }))).json(); return [JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).success, (await w.openApp(await SIGNERS.ours.sign(w.appClaims({ email, aud: [aud] })))).status]; };
const history = (w, n) => w.db.rows('SELECT actor, action, person, app FROM history ORDER BY id DESC LIMIT ?', n).reverse().map((h) => Object.values(h).join(' '));

/** The real `teamwain office` over the database of this office, in a made-up Cloudflare. `before(re, work)` = what happens once, just before the first statement like that. */
export function commandsOf(w) {
  const cf = fakeCloudflare(), other = cf.sql; let once = null;
  cf.sql = (id) => (cf.d1.find((d) => d.uuid === id)?.name !== 'people' ? other(id) : { prepare: (sql) => { if (once?.[0].test(sql)) { const [, work] = once; once = null; work(); } return w.db.sqlite.prepare(sql); } });
  const run = async (line, code = 0) => assert.equal(await main([...line.split(' '), '--admin', OWNER, '--yes'], { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY }, write: () => {}, deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {} } }), code);
  return { run, app: (more = '', code = 0) => run(`app --name stock --title Stock${more}`, code), before: (re, work) => { once = [re, work]; } };
}

export const OWNER_SCENARIOS = {
  'owners: only a person from the list, only by an administrator, and nobody gets in by it': async (w) => {
    await withDesk(w); await w.admin({ action: 'add', email: PETR, role: 'user' });
    const rows = () => w.db.rows('SELECT owner, deputy, offered FROM owners');
    for (const bad of [{ owner: 'nobody@else.example' }, { owner: 'Petr from sales' }, { owner: PETR, deputy: PETR }, { aud: 'x' }]) assert.equal((await own(w, { deputy: '', ...bad })).status, 400, JSON.stringify(bad));
    assert.equal((await own(w, { deputy: '' }, { email: PETR })).status, 403);
    const { saveOwners } = await load(w, 'office/decide.mjs'); await w.during(() => saveOwners(w.db, PETR, APP2, { owner: PETR, deputy: null, offered: true, was: '' }));
    assert.deepEqual(rows(), [], 'asked again inside the change');
    const before = grants(w);
    await own(w, { deputy: JANA }); await own(w, { deputy: JANA });
    assert.deepEqual([rows(), grants(w)], [[{ owner: PETR, deputy: JANA, offered: 1 }], before]);
    assert.deepEqual(await enters(w, PETR), [false, 403]);
    assert.deepEqual(history(w, 3), [`${OWNER} owner ${PETR} Sklad`, `${OWNER} deputy ${JANA} Sklad`, `${OWNER} offer  Sklad`], 'saved twice = written once');
    assert.match((await page(w)).text, />Sklad<\/a><\/th><td data-label="Who is responsible"><span>petr@acme\.example<\/span><span>deputy jana@/);
  },
  'owners: the text from before stays and an administrator confirms it': async (w) => {
    await withDesk(w); await w.admin({ action: 'add', email: PETR, role: 'user' });
    w.db.sqlite.prepare("INSERT INTO cards (aud, owner, updated_at) VALUES (?, 'Petr@acme.example', 'x')").run(APP2);
    let { text } = await page(w, app2);
    assert.match(text, /Needs an owner[^]*Written here so far: Petr@acme\.example[^]*<option value="petr@acme\.example" selected>/);
    assert.equal(w.db.rows('SELECT * FROM owners').length, 0, 'offered, not confirmed');
    await change(w, app2, { action: 'card', aud: APP2, about: 'Stock', url: '', repo: '' });
    assert.equal(w.db.rows('SELECT owner FROM cards WHERE aud = ?', APP2)[0].owner, 'Petr@acme.example');
    await own(w, { deputy: '', offered: '' }); ({ text } = await page(w, app2));
    assert.doesNotMatch(text, /Needs an owner|so far/);
    const chosen = async () => { ({ text } = await page(w, app2)); assert.match(text, /Needs an owner/); assert.doesNotMatch(text, /so far|petr@acme\.example" selected/i); };
    await own(w, { owner: '', deputy: '', offered: '' }); await chosen();
    await own(w, { owner: '', deputy: '' }); await chosen(); assert.deepEqual(w.db.rows('SELECT owner, offered FROM owners'), [{ owner: null, offered: 1 }], 'only the offer was ticked, nobody became an owner');
    await own(w, { deputy: '' }); await w.admin({ action: 'remove', email: PETR }); await chosen(); assert.equal(w.db.rows('SELECT owner FROM cards WHERE aud = ?', APP2)[0].owner, '', 'the e-mail is not kept anywhere');
  },
  'owners: of two administrators the slower one is told and overwrites nothing': async (w) => {
    await withDesk(w); for (const email of [PETR, EVA]) await w.admin({ action: 'add', email, role: 'user' });
    w.db.sqlite.prepare("INSERT INTO cards (aud, owner, updated_at) VALUES (?, 'Petr, sales', 'x')").run(APP2);
    const rows = () => w.db.rows('SELECT owner, deputy, offered FROM owners'), opened = await shown(w), lines = () => w.db.rows('SELECT * FROM history').length;
    for (const was of ['[null,null,0]', 'null']) assert.equal((await own(w, { was })).status, 400, was); assert.deepEqual(rows(), []); assert.match((await page(w, app2)).text, /so far: Petr, sales/, 'nor is the old text gone');
    await own(w, { deputy: '', offered: '' }); const n = lines(), late = await own(w, { owner: '', deputy: '', was: opened });
    assert.deepEqual([late.status, rows(), lines()], [400, [{ owner: PETR, deputy: null, offered: 0 }], n]);
    assert.match(late.text, /Nothing was saved, somebody else changed it/); assert.match(late.text, /<option value="petr@acme\.example" selected>/, 'the page shows what holds now'); assert.doesNotMatch(late.text, /name="offered" value="yes" checked/);
    const before = await shown(w); assert.equal((await own(w, { deputy: PETR, was: before })).status, 400, 'the same person twice'); await w.admin({ action: 'remove', email: PETR });
    assert.equal((await own(w, { owner: EVA, deputy: '', was: before })).status, 400, 'the owner left in the meantime'); assert.equal((await own(w, { owner: EVA, deputy: '' })).status, 303);
    for (const lang of ['cs', 'de']) assert.doesNotMatch((await own(w, { was: 'x' }, { headers: { 'Accept-Language': lang } })).text, /undefined|Nothing was saved/, lang);
  },
  'owners: the record says when an app loses its owner or deputy with a person': async (w) => {
    await start(w); await own(w, { aud: APP, owner: EVA, deputy: PETR }); const lost = (n) => history(w, n).filter((l) => / no-/.test(l));
    await w.admin({ action: 'remove', email: PETR }, { email: JANA }); assert.deepEqual(lost(9), []);
    await w.admin({ action: 'remove', email: PETR }); assert.deepEqual(lost(9), [`${OWNER} no-owner ${PETR} Sklad`, `${OWNER} no-deputy ${PETR} Faktury`]);
    assert.match((await page(w, '/record')).text, /the app has no owner · petr@acme\.example · Sklad/);
    await w.admin({ action: 'restore', email: PETR }); await w.admin({ action: 'remove', email: PETR }); assert.equal(lost(99).length, 2, 'who comes back was no owner any more');
    const { removePerson } = await load(w, 'people.mjs'); await w.during(() => removePerson(w.db, JANA, EVA)); assert.equal(lost(99).length, 2, 'asked inside the change');
  },
  'requests: when the offer ends or the app stops, only an administrator answers; who asked still sees it': async (w) => {
    await start(w); await change(w, app2, { action: 'card', aud: APP2, about: 'What is in stock', url: '', repo: '' }); await ask(w); const state = (to) => change(w, app2, { action: 'state', aud: APP2, state: to });
    for (const [why, close, open] of [['the offer', () => own(w, { offered: '' }), () => own(w)], ['the run', () => state('stopped'), () => state('running')]]) {
      await close(); for (const email of [PETR, EVA]) { assert.doesNotMatch(await desk(w, email), /wants to enter/, why); for (const action of ['let-in', 'refuse']) assert.equal(await press(w, email, { action, id: last(w) }), 400, why); }
      const mine = await desk(w, JANA); assert.match(mine, /Sklad<\/strong><span>Waits for a decision<[^]*Take the request back/, why); assert.doesNotMatch(await desk(w, IVO), /Sklad/);
      const all = (await page(w)).text; assert.match(all, /jana@ucetni\.example wants to enter Sklad/); assert.doesNotMatch(all, /The owner of the app may decide too/);
      assert.equal(await press(w, JANA, { action: 'unask', aud: APP2 }), 303, why); assert.doesNotMatch(await desk(w, JANA), /Sklad/); assert.equal(await ask(w), 400);
      await open(); assert.equal(await ask(w), 303); assert.match(await desk(w, PETR), /wants to enter/); assert.match((await page(w)).text, /The owner of the app may decide too/);
    }
    assert.deepEqual(grants(w), []); await own(w, { offered: '' }); await state('stopped'); assert.equal((await change(w, '/', { action: 'let-in', id: last(w) })).status, 303, 'an administrator always may'); assert.deepEqual(grants(w), [JANA]);
  },
  'requests: ten a day from one person, those taken back count too, so nobody floods the record': async (w) => {
    await start(w); let asks = 0; for (let i = 0; i < 40; i += 1) { if (await ask(w) === 303) asks += 1; await press(w, JANA, { action: 'unask', aud: APP2 }); }
    const lines = () => w.db.rows("SELECT action FROM history WHERE action IN ('ask-access', 'unask-access')").length;
    assert.deepEqual([asks, lines(), requests(w).length], [10, 20, 0]); assert.match((await page(w, '/people')).text, /owner of the app set/, 'what an administrator did is still there');
    await own(w, { aud: APP }); assert.equal(await ask(w, IVO, APP), 303, 'everybody has their own'); w.clock += DAY - 1000; assert.equal(await ask(w), 400); w.clock += 2000; assert.equal(await ask(w), 303);
    assert.deepEqual(history(w, 1), [`${JANA} ask-access  Sklad`]);
  },
  'owners: when the owner leaves, the deputy decides, then an administrator, and the app says it needs one': async (w) => {
    await start(w);
    assert.match((await page(w)).text, /Apps that need an owner: 1<\/strong>[^]*Faktury/);
    await ask(w); await w.admin({ action: 'remove', email: PETR });
    assert.match((await page(w)).text, /Apps that need an owner: 2<\/strong>/);
    assert.equal(await yes(w, PETR), 403);
    assert.match(await desk(w, EVA), /jana@ucetni\.example wants to enter Sklad/);
    await w.admin({ action: 'restore', email: PETR });
    assert.equal(await yes(w, PETR), 400, 'who comes back is not an owner by that');
    assert.equal(await yes(w, EVA), 303);
    await ask(w, IVO); await w.admin({ action: 'remove', email: EVA });
    assert.deepEqual(w.db.rows('SELECT owner, deputy, offered FROM owners'), [{ owner: null, deputy: null, offered: 1 }]);
    assert.match((await page(w)).text, /ivo@acme\.example wants to enter Sklad/);
    assert.equal((await change(w, '/', { action: 'let-in', id: last(w) })).status, 303);
    assert.deepEqual(grants(w), [IVO, JANA]);
  },
  'requests: an app is seen only when it is offered, by its name and what it is for': async (w) => {
    await start(w); await change(w, app2, { action: 'card', aud: APP2, about: 'What is in stock', url: 'https://sklad.example/', repo: '' });
    const text = await desk(w, JANA);
    assert.match(text, /More apps in the company[^]*Sklad<\/strong><span>What is in stock<\/span>/);
    assert.ok(![PETR, EVA, 'sklad.example', 'Desk<'].some((x) => text.includes(x)), 'nothing more');
    const refused = await (await w.desk('/', { action: 'ask', aud: '9'.repeat(64) })).text();
    await own(w, { offered: '' });
    assert.doesNotMatch(await desk(w, JANA), /Sklad|More apps/);
    const hidden = await w.desk('/', { action: 'ask', aud: APP2 }), said = await hidden.text();
    assert.deepEqual([hidden.status, requests(w).length], [400, 0]);
    assert.equal(said, refused.replace(/<section><h2>More apps[^]*?<\/section>/, ''), 'the same answer as for an app that is not there');
    await own(w);
    for (const [state, status] of [['stopped', 400], ['running', 303]]) { await change(w, app2, { action: 'state', aud: APP2, state }); assert.equal((await desk(w, JANA)).includes('Sklad'), state === 'running'); assert.equal(await ask(w), status, state); }
    await own(w, { aud: APP }); assert.doesNotMatch(await desk(w, JANA), /value="ask"/); assert.equal(await ask(w, JANA, APP), 400, 'one they are in'); assert.equal(await ask(w, JANA, DESK_APP), 400);
    for (const lang of ['cs', 'de']) assert.doesNotMatch(await desk(w, JANA, lang), /undefined|\{\w+\}|More apps/, lang);
  },
  'requests: one from a person, can be taken back; a refused one waits 30 days': async (w) => {
    await start(w);
    assert.deepEqual([await ask(w), await ask(w), requests(w).length], [303, 400, 1]);
    assert.match(await desk(w, JANA), /Waits for a decision[^]*Take the request back/);
    assert.equal(await press(w, IVO, { action: 'unask', aud: APP2 }), 400, 'only their own');
    assert.deepEqual([await press(w, JANA, { action: 'unask', aud: APP2 }), requests(w).length], [303, 0]);
    const old = 1; await ask(w); assert.notEqual(last(w), old); assert.equal(await yes(w, PETR, old), 400, 'an old page does not decide about a new request');
    assert.equal(await press(w, PETR, { action: 'refuse', id: last(w) }), 303);
    assert.match(await desk(w, JANA), /You were not let in this time[^]*30 days/);
    assert.deepEqual([await ask(w), await press(w, JANA, { action: 'unask', aud: APP2 }), await yes(w, PETR), grants(w)], [400, 400, 400, []]);
    assert.deepEqual(history(w, 1), [`${PETR} refuse-access ${JANA} Sklad`]);
    await w.cron(); assert.equal(requests(w).length, 1); w.db.sqlite.prepare('UPDATE requests SET at = ?').run(new Date(w.clock - 31 * DAY).toISOString()); await w.cron();
    assert.equal(await ask(w), 303);
    w.db.sqlite.prepare('UPDATE requests SET at = ?').run(new Date(w.clock - 31 * DAY).toISOString()); await w.cron(); assert.equal(requests(w).length, 1, 'one that waits stays'); w.db.sqlite.prepare('UPDATE requests SET at = ?').run(new Date(w.clock - 400 * DAY).toISOString()); await w.cron(); assert.equal(requests(w).length, 0);
  },
  'requests: the owner lets in to their app only, the gate and the lock agree at once': async (w) => {
    await start(w); await ask(w);
    assert.deepEqual(await enters(w), [false, 403]);
    for (const email of [IVO, JANA]) { assert.doesNotMatch(await desk(w, email), /wants to enter/); assert.equal(await yes(w, email), 400, email); }
    await own(w, { aud: APP, owner: IVO, deputy: '' }); assert.equal(await yes(w, IVO), 400, 'the owner of another app');
    assert.deepEqual(grants(w), []);
    assert.equal(await yes(w, PETR), 303);
    assert.deepEqual([await enters(w), grants(w), requests(w)], [[true, 200], [JANA], []]);
    assert.deepEqual(history(w, 1), [`${PETR} allow ${JANA} Sklad`]);
    for (const fields of [{ action: 'allow', email: IVO, aud: APP2 }, { action: 'state', aud: APP2, state: 'stopped' }, { action: 'owners', aud: APP2, owner: PETR }]) { const was = JSON.stringify([grants(w), w.db.rows('SELECT * FROM owners')]); assert.equal(await press(w, PETR, fields), 400); assert.equal((await w.admin(fields, { email: PETR, path: '/' })).status, 403); assert.equal(JSON.stringify([grants(w), w.db.rows('SELECT * FROM owners')]), was, fields.action); }
  },
  'requests: nobody answers their own, neither an owner nor an administrator': async (w) => {
    await start(w); await ask(w, PETR);
    assert.doesNotMatch(await desk(w, PETR), /wants to enter/);
    assert.equal(await yes(w, PETR), 400); assert.deepEqual(grants(w), []);
    assert.equal(await yes(w, EVA), 303, 'the deputy may');
    await ask(w, OWNER); const { text } = await page(w);
    assert.match(text, /owner@acme\.example wants to enter Sklad[^]*Somebody else decides/); assert.doesNotMatch(text, /value="let-in"/);
    const late = await change(w, '/', { action: 'let-in', id: last(w) }); assert.equal(late.status, 400); assert.match(late.text, /you may not decide/);
    assert.deepEqual(grants(w), [PETR]);
  },
  'requests: about an app with sensitive data, its own or borrowed, only an administrator decides': async (w) => {
    await start(w); await ask(w);
    await change(w, app2, { action: 'card', aud: APP2, about: '', url: '', repo: '', sensitive: 'yes' });
    assert.doesNotMatch(await desk(w, PETR), /wants to enter/); assert.equal(await yes(w, PETR), 400);
    w.db.sqlite.exec('UPDATE cards SET sensitive = 0'); await change(w, `/app?id=${APP}`, { action: 'card', aud: APP, about: '', url: '', repo: '', sensitive: 'yes' });
    await w.call(APP, 'publish', 'Wages', { columns: ['Name'] }); await w.call(APP2, 'ask', 'Faktury: Wages'); await change(w, '/links', [['action', 'link-allow'], ['aud', APP2], ['set', '1'], ['column', 'Name']]);
    w.db.sqlite.prepare('UPDATE cards SET sensitive = 0 WHERE aud = ?').run(APP2);
    assert.equal(await yes(w, PETR), 400, 'it reads sensitive data of another app'); assert.deepEqual(grants(w), []);
    assert.match((await page(w)).text, /wants to enter Sklad<\/strong><p>It works with sensitive data/);
    assert.equal((await change(w, '/', { action: 'let-in', id: last(w) })).status, 303); assert.deepEqual(grants(w), [JANA]);
  },
  'requests: of two answers at once the first one holds': async (w) => {
    await start(w); await ask(w);
    const { answerRequest } = await load(w, 'office/decide.mjs'), id = last(w), both = (a, b) => w.during(() => Promise.all([answerRequest(w.db, ...a), answerRequest(w.db, ...b)]));
    assert.deepEqual(await both([PETR, id, false], [OWNER, id, true]), [true, false]); assert.deepEqual(grants(w), []);
    await ask(w, IVO); const next = last(w), lines = () => w.db.rows("SELECT * FROM history WHERE action = 'allow' AND person = ?", IVO).length;
    assert.deepEqual(await both([PETR, next, true], [EVA, next, true]), [true, false]); assert.deepEqual([grants(w), lines()], [[IVO], 1]);
    await ask(w, EVA); await w.admin({ action: 'allow', email: EVA, aud: APP2 }); assert.deepEqual(requests(w).map((r) => r.email), [JANA], 'let in on the page People = waits for nothing');
  },
  'requests: the core believes only a sign-in for the desk, and closed is closed': async (w) => {
    await start(w); await ask(w); const id = last(w), { ours, theirs } = SIGNERS, claims = (extra) => w.appClaims({ aud: [DESK_APP], email: PETR, ...extra });
    const answer = (token, ...rest) => w.during(() => new w.core.ForDesk(w.ctx, w.coreEnv).answer(token, ...(rest.length ? rest : [id, true])));
    await w.admin({ action: 'allow', email: PETR, aud: APP });
    for (const [why, token] of [['none', null], ['a name', PETR], ['a foreign company', await theirs.sign(claims())], ['another app', await ours.sign(claims({ aud: [APP] }))], ['a stranger', await ours.sign(claims({ email: 'x@else.example' }))]]) assert.equal(await answer(token), false, why);
    const good = await ours.sign(claims()); for (const odd of [['1', true], [id, 'yes'], [id, undefined]]) assert.equal(await answer(good, ...odd), false);
    await w.admin({ action: 'close-apps' }); assert.equal(await answer(good), false, 'closed'); await w.admin({ action: 'open-apps' });
    assert.equal(await press(w, PETR, { action: 'let-in', id }, { origin: 'https://evil.example' }), 403);
    const core = w.deskEnv.CORE; for (const broken of [undefined, connection({}), connection({ answer: async () => 'yes' })]) { w.deskEnv.CORE = broken; assert.equal(await yes(w, PETR), 400); } assert.doesNotMatch(await (w.deskEnv.CORE = undefined, desk(w, PETR)), /value="let-in"|value="refuse"/, 'no button that cannot work'); assert.match(await desk(w, PETR), /jana@ucetni\.example wants to enter Sklad[^]*Only an administrator can answer now/); w.deskEnv.CORE = core; assert.match(await desk(w, PETR), /value="let-in"/);
    const team = w.coreEnv.TEAM_DOMAIN, said = () => w.logs.filter((l) => l.includes('no-team-domain')).length; assert.equal(said(), 0); for (const none of [undefined, 'SET_TEAM_DOMAIN']) { w.coreEnv.TEAM_DOMAIN = none; assert.equal(await yes(w, PETR), 400); } w.coreEnv.TEAM_DOMAIN = team; assert.equal(said(), 2, 'the log says why');
    assert.deepEqual(grants(w), []); assert.equal(await answer(good), true); assert.deepEqual(grants(w), [JANA]);
    for (const file of ['desk.mjs', 'requests.mjs']) assert.doesNotMatch(readFileSync(join(w.starters, 'web-internal-people/src/office', file), 'utf8'), /decide\.mjs'|(?:INTO|UPDATE|FROM) grants SET|INTO (?:grants|people|cards|owners)|DELETE FROM (?:grants|people)/, `${file} changes no access`);
  },
  'owners: what is new or without an owner waits at the top; many of them are one card': async (w) => {
    await start(w); await own(w, { aud: APP, deputy: '' }); assert.match((await page(w)).text, /Nothing waits for you/);
    const card = w.db.sqlite.prepare("INSERT INTO cards (aud, state, updated_at) VALUES (?, 'waiting', 'x')"); card.run(APP);
    assert.match((await page(w)).text, /Something waits[^]*Faktury: a new app waits to be started[^]*>Start</);
    assert.equal((await change(w, '/', { action: 'state', aud: APP, state: 'running' })).status, 303); assert.doesNotMatch((await page(w)).text, /waits to be started/);
    for (let i = 10; i < 60; i += 1) w.db.sqlite.prepare('INSERT INTO apps VALUES (?, ?)').run(`${i}`.repeat(32), `App ${i}`);
    w.db.queries = 0; const { text } = await page(w); assert.equal(text.match(/class="wait"/g).length, 1); assert.match(text, /need an owner: 50[^]*and more: 38/); assert.equal(text.match(/class="btn" href="\/app\?id=/g).length, 12); const many = w.db.queries;
    w.db.sqlite.exec("DELETE FROM apps WHERE name LIKE 'App %' AND name <> 'App 10'"); w.db.queries = 0; await page(w); assert.equal(w.db.queries, many, 'the number of questions does not grow with the apps');
  },
  'owners: a database from before: nobody gains or loses an access, and it works without the change too': async (w) => {
    const old = createDb(w.starters, { until: '0015' }); for (const env of [w.adminEnv, w.gateEnv, w.deskEnv, w.coreEnv]) env.DB = old; w.db = old;
    await withDesk(w); await w.admin({ action: 'add', email: PETR, role: 'user' });
    old.sqlite.prepare("INSERT INTO cards (aud, owner, state, updated_at) VALUES (?, 'Petr, sales', 'stopped', 'x')").run(APP2);
    await w.admin({ action: 'allow', email: PETR, aud: APP2 });
    const doors = async () => { const out = []; for (const email of [OWNER, JANA, PETR]) for (const aud of [APP, APP2]) out.push(await enters(w, email, aud)); return out; }, TABLES = ['people', 'apps', 'grants', 'cards', 'history', 'settings'], state = () => TABLES.map((t) => old.rows(`SELECT * FROM ${t}`));
    const works = async () => { assert.equal((await page(w)).status, 200); assert.equal((await page(w, app2)).status, 200); assert.equal((await w.desk()).status, 200); };
    const before = [await doors(), state()]; await works(); await w.admin({ action: 'add', email: EVA, role: 'user' }); await w.admin({ action: 'remove', email: EVA }); assert.deepEqual(old.rows('SELECT email FROM removed'), [{ email: EVA }], 'removing works and can be taken back'); before[1] = state(); assert.ok(!w.logs.some((l) => l.includes('part-failed')), 'quietly'); assert.equal(await ask(w), 400); await w.cron(); assert.equal((await w.admin({ action: 'papers' }, { path: '/papers' })).status, 200);
    old.migrate('0015_owners.sql');
    assert.deepEqual([await doors(), state()], before); await works();
    assert.deepEqual(['owners', 'requests'].map((t) => old.rows(`SELECT * FROM ${t}`).length), [0, 0]); assert.match((await page(w, app2)).text, /so far: Petr, sales/);
    await w.admin({ action: 'remove', email: PETR }); await w.admin({ action: 'restore', email: PETR }); assert.deepEqual(grants(w), [PETR], 'a person comes back with their apps');
  },
  'record: page by page and as a table, only for administrators, and nothing in it runs': async (w) => {
    await start(w); const add = w.db.sqlite.prepare('INSERT INTO history (at, actor, action, person, app) VALUES (?, ?, ?, ?, ?)');
    for (let i = 0; i < 60; i += 1) add.run(new Date(w.clock).toISOString(), OWNER, 'allow', JANA, `Old ${i}`);
    const EVIL = ['=HYPERLINK("https://x")', '+1', '-1', '@SUM(A1)', '\t=1', ' =1', '＝1', '\u200b=1', 'a";=1', '|x']; for (const name of EVIL) add.run(new Date(w.clock).toISOString(), 'removed-admin', 'nobody-named-it', null, name); add.run('2026-12-27T06:00:00.000Z', OWNER, 'stop-app', null, '<b>Sklad</b>');
    const { text } = await page(w, '/record'); assert.match(text, /stopped the app · &lt;b&gt;Sklad&lt;\/b&gt;/); assert.match(text, /nobody-named-it[^]*removed administrator/); assert.equal(text.match(/<li>/g).length, 50); assert.doesNotMatch(text, /Newest/);
    const seen = new Set(); let way = '/record', n = 0; while (way) { const t = (await page(w, way)).text; for (const [, x] of t.matchAll(/Old (\d+)/g)) { assert.ok(!seen.has(x)); seen.add(x); } way = /href="(\/record\?before=\d+)"/.exec(t)?.[1]; n += 1; assert.ok(n < 9); } assert.equal(seen.size, 60);
    assert.equal((await page(w, '/record?before=1%20OR%201')).status, 200);
    const get = (options) => w.admin({ action: 'record-file' }, { path: '/record', headers: { 'Accept-Language': 'en' }, ...options });
    for (const email of [JANA, PETR, 'nobody@else.example']) { assert.equal((await get({ email })).status, 403); assert.equal((await page(w, '/record', { email })).status, 403); }
    const res = await get(), csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer()), lines = csv.split('\r\n').slice(0, -1); assert.match(res.headers.get('Content-Type'), /text\/csv/); assert.match(res.headers.get('Content-Disposition'), /attachment/);
    assert.equal(lines.length, w.db.rows('SELECT * FROM history').length + 1); assert.equal(lines[0], '\uFEFF"When (UTC)","Who","What","Whom it concerns","App"'); assert.equal(lines[1], '"2026-12-27 06:00:00","owner@acme.example","stopped the app","","<b>Sklad</b>"');
    for (const name of EVIL) assert.ok(csv.includes(`,"${name.startsWith('a') ? '' : "'"}${name.replaceAll('"', '""')}"`), JSON.stringify(name));
    assert.match(await (await get({ headers: { 'Accept-Language': 'cs' } })).text(), /"Kdy \(UTC\)";"Kdo"/);
  },
  'owners: T144: `office app` makes a card later or at the same moment, and nobody comes back as an owner by it': async (w) => {
    await w.seed(); const { run, app, before } = commandsOf(w);
    await run('setup'); await app(); const [{ aud }] = w.db.rows("SELECT aud FROM apps WHERE name = 'Stock'"), at = `/app?id=${aud}`;
    const { saveOwners } = await load(w, 'office/decide.mjs'), nobody = () => w.during(() => saveOwners(w.db, OWNER, aud, { owner: null, deputy: null, offered: false, was: '' }));
    const said = async () => { const { text } = await page(w, at), paper = await (await w.admin({ action: 'papers' }, { path: '/papers', headers: { 'Accept-Language': 'en' } })).text(); return [/Needs an owner/.test(text), /so far: owner@acme\.example/.test(text), /owner@acme\.example" selected/.test(text), /<td>Stock<\/td><td>[^<]*<\/td><td>([^<]*)</.exec(paper)[1]]; };
    assert.deepEqual(await said(), [true, true, true, `${OWNER} (no administrator has confirmed it yet)`], 'nobody has answered yet');
    const byHand = () => w.db.sqlite.exec('DELETE FROM owners; DELETE FROM cards'); // an app added on the page People has no card
    for (const [when, go] of [['later', async () => { await nobody(); await app(); }], ['at the same moment', async () => { let saved; before(/INTO cards/, () => { saved = nobody(); }); await app(); assert.equal(await saved, true); }], ['a moment before', async () => { await app(); assert.equal(await nobody(), true); }]]) {
      byHand(); await go(); assert.deepEqual(w.db.rows('SELECT url, owner FROM cards WHERE aud = ?', aud), [{ url: 'https://stock.acme.workers.dev', owner: '' }], `${when}: no e-mail stays there, the cleaning would not find it`); assert.deepEqual(await said(), [true, false, false, 'not known'], when);
    }
    w.db.sqlite.exec(`UPDATE cards SET owner = '${OWNER}'`); assert.deepEqual(await said(), [true, false, false, 'not known'], 'written there by an older `office app`');
    byHand(); await app(); assert.equal((await said())[1], true, 'without an answer the text is offered as before');
  },
  'requests: T144: the eleventh one in a day hears about the limit and when it goes on, in their language': async (w) => {
    await start(w); w.clock += 30_500; const began = w.clock; // not a whole minute
    const send = async (action, aud = APP2, lang = 'en') => { const res = await w.desk('/', { action, aud }, { lang }); return { status: res.status, said: /role="alert">([^<]*)</.exec(await res.text())?.[1] }; }, OTHER = 'It did not work, or somebody changed it in the meantime. This is how it looks now.';
    assert.equal((await send('ask', '9'.repeat(64))).said, OTHER, 'before the limit nothing speaks of it');
    for (let i = 0; i < 9; i += 1) { assert.equal((await send('ask')).status, 303); assert.equal((await send('unask')).status, 303); w.clock += 60_000; }
    assert.equal((await send('ask')).status, 303); assert.equal((await send('ask')).said, OTHER, 'this one waits already, the limit has nothing to do with it'); await send('unask'); assert.equal((await send('unask')).said, OTHER); assert.equal(await ask(w, IVO), 303, 'everybody has their own');
    const free = Math.ceil((began + DAY) / 60_000) * 60_000, time = (lang) => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Prague' }).format(new Date(free));
    for (const [lang, said] of [['cs', `O přístup můžete požádat nejvýš 10krát za 24 hodin, znovu to půjde od ${time('cs')}.`], ['en', `You may ask to be let in 10 times in 24 hours at most, and again from ${time('en')}.`], ['de', `Sie können höchstens 10-mal in 24 Stunden um Zugang bitten, wieder ab ${time('de')}.`]]) assert.deepEqual(await send('ask', APP2, lang), { status: 400, said });
    assert.equal((await send('ask', '9'.repeat(64))).said, (await send('ask')).said, 'the same answer about an app that is not there'); assert.equal((await send('ask', 'x')).said, OTHER);
    w.db.sqlite.exec(`INSERT INTO grants (aud, email) VALUES ('${APP2}', '${JANA}')`); assert.equal((await send('ask')).said, OTHER, 'an old page of somebody who was let in since: they need not wait for anything'); w.db.sqlite.exec(`DELETE FROM grants WHERE aud = '${APP2}' AND email = '${JANA}'`);
    w.clock = free; assert.equal((await send('ask')).status, 303, 'and then it really goes');
  },
  'marks: T144: what an administrator takes off stays off, also when `office app` stopped before it forgot the old mark': async (w) => {
    await w.seed(); const { run, app, before } = commandsOf(w), sensitive = () => w.db.rows("SELECT sensitive FROM cards JOIN apps USING (aud) WHERE name = 'Stock'").map((r) => r.sensitive), kept = () => w.db.rows('SELECT thing FROM marked').map((r) => r.thing);
    await run('setup'); await app(' --sensitive'); const [{ aud }] = w.db.rows("SELECT aud FROM apps WHERE name = 'Stock'"), other = '9'.repeat(64), off = () => change(w, `/app?id=${aud}`, { action: 'card', aud, about: '', url: '', repo: '', was: '1' });
    const halfway = async () => { await w.admin({ action: 'remove-app', aud }); assert.deepEqual(kept(), [aud]); before(/^DELETE FROM marked/, () => { throw new Error('the connection is gone'); }); await app('', 1); assert.deepEqual([sensitive(), kept()], [[1], [aud]], 'stopped halfway'); };
    await halfway(); await change(w, `/app?id=${aud}`, { action: 'card', aud, about: 'Goods', url: '', repo: '', was: '0' }); assert.deepEqual([sensitive(), kept()], [[1], [aud]], 'a page from before the mark takes nothing off');
    const { markGone } = await load(w, 'office/shared.mjs'); await w.during(async () => { for (const one of await markGone(w.db, JANA, aud)) await one.run(); }); assert.deepEqual(kept(), [aud], 'an administrator only');
    w.db.sqlite.exec(`INSERT INTO marked (thing, at) VALUES ('${other}', 'x')`); await off(); assert.deepEqual([sensitive(), kept()], [[0], [other]], 'the mark of another app stays'); await app(); assert.deepEqual(sensitive(), [0]);
    w.db.sqlite.exec('DELETE FROM marked; UPDATE cards SET sensitive = 1'); await halfway(); before(/INTO cards/, () => w.db.sqlite.exec('DELETE FROM marked; UPDATE cards SET sensitive = 0')); await app(); assert.deepEqual(sensitive(), [0], 'taken off at the same moment');
    w.db.sqlite.exec('UPDATE cards SET sensitive = 1; DROP TABLE marked'); await off(); assert.deepEqual(sensitive(), [0], 'an older database');
  },
  'marks: T144: an app is removed at the same moment as `office app` runs, and the mark is never lost': async (w) => {
    await w.seed(); const { run, app } = commandsOf(w), exec = (sql) => w.db.sqlite.exec(sql), kept = () => w.db.rows('SELECT thing FROM marked').map((r) => r.thing), listed = () => w.db.rows("SELECT aud FROM apps WHERE name = 'Stock'").length;
    await run('setup'); await app(); const [{ aud }] = w.db.rows("SELECT aud FROM apps WHERE name = 'Stock'"), remove = () => w.admin({ action: 'remove-app', aud }), sensitive = () => w.db.rows('SELECT sensitive FROM cards WHERE aud = ?', aud).map((r) => r.sensitive);
    /** The database of the page; `work` happens just before its call number `at`. */
    const between = (at, work) => {
      let n = 0; const step = async () => { n += 1; if (n === at) await work(); }, wrap = (s) => ({ ...s, bind: (...v) => wrap(s.bind(...v)), ...Object.fromEntries(['run', 'first', 'all'].map((k) => [k, async () => { await step(); return s[k](); }])) });
      return { calls: () => n, db: { ...w.db, prepare: (sql) => wrap(w.db.prepare(sql)), batch: async (list) => { await step(); return w.db.batch(list); } } };
    };
    for (const [why, more, before] of [['a run that stopped halfway goes on', '', "UPDATE cards SET sensitive = 1; INSERT OR IGNORE INTO marked (thing, at) SELECT aud, 'x' FROM apps WHERE name = 'Stock'"], ['the mark is put on', ' --sensitive', 'UPDATE cards SET sensitive = 0; DELETE FROM marked']]) {
      for (let at = 1, calls = 1; at <= calls; at += 1) {
        await app(); exec(before); const { calls: seen, db } = between(at, () => app(more)); w.adminEnv.DB = db;
        try { assert.equal((await remove()).status, 303); } finally { w.adminEnv.DB = w.db; }
        calls = seen(); assert.ok(calls > 1); await app(); assert.deepEqual([sensitive(), kept()], [[1], []], `${why}, before call ${at}`);
      }
    }
    await remove(); assert.deepEqual([listed(), kept()], [0, [aud]]); assert.equal((await change(w, `/app?id=${aud}`, { action: 'card', aud, about: '', url: '', repo: '', was: '1' })).status < 500, true); assert.deepEqual(kept(), [aud], 'an old page of an app that is gone takes nothing off'); await app(); assert.deepEqual(sensitive(), [1]);
    exec('DROP TABLE marked'); assert.equal((await remove()).status, 303); assert.equal(listed(), 0, 'an older database');
  },
};
