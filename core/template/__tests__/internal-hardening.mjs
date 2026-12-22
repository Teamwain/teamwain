// Scenarios of the hardening of the internal app lock (T84i, #827). Part of SCENARIOS in internal-scenarios.mjs. OFFLINE, invented data.
import assert from 'node:assert/strict';
import { ADMIN_APP, APP, APP2, JANA, OWNER, SIGNERS, slowBody } from './internal-helpers.mjs';

const { ours } = SIGNERS;
const NOBODY = 'nobody@else.example';
const HERE = 'https://app.example';
const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
/** Lets the Worker do everything it can before the body arrives. */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 200); });
const lockedPage = async (res, why) => { assert.equal(res.status, 403, why); assert.match(await res.text(), /<h1>Locked<\/h1>/, why); };
/** The app behind the lock: records what arrives. */
const record = (w) => {
  const got = [];
  w.appEnv.ASSETS = { fetch: async (request) => { got.push(`${request.method} ${await request.text()}`); return new Response('saved'); } };
  return got;
};
const snapshot = (w) => JSON.stringify(['people', 'apps', 'grants', 'history'].map((t) => w.db.rows(`SELECT * FROM ${t}`)));

export const HARDENING = {
  'admin: a removed administrator cannot finish a request already under way': async (w) => {
    await w.admin({ action: 'make-admin', email: JANA });
    const { stream, release } = slowBody(new URLSearchParams({ action: 'add', email: NOBODY, role: 'admin' }).toString());
    const pending = w.admin(null, { email: JANA, body: stream });
    await settle();
    await w.admin({ action: 'remove', email: JANA });
    release();
    await lockedPage(await pending, 'removed while the form was on the way');
    assert.equal(w.db.rows('SELECT 1 FROM people WHERE email = ?', NOBODY).length, 0);
  },
  'admin: every change asks in its own transaction whether the author is an administrator now': async (w) => {
    await w.admin({ action: 'add', email: 'petr@acme.example', role: 'admin' });
    const { list, db } = w;
    for (const actor of [JANA, NOBODY]) {
      const changes = {
        addPerson: () => list.addPerson(db, actor, 'new@acme.example', 'admin'),
        removePerson: () => list.removePerson(db, actor, JANA),
        setRole: () => list.setRole(db, actor, JANA, 'admin'),
        addApp: () => list.addApp(db, actor, 'd'.repeat(64), 'New'),
        removeApp: () => list.removeApp(db, actor, APP),
        allow: () => list.allow(db, actor, JANA, APP2),
        deny: () => list.deny(db, actor, JANA, APP),
      };
      for (const [name, change] of Object.entries(changes)) {
        const before = snapshot(w);
        await change();
        assert.equal(snapshot(w), before, `${name} by ${actor}`);
      }
    }
  },
  'admin: a form that is too big changes nothing': async (w) => {
    const before = snapshot(w);
    assert.equal((await w.admin({ action: 'add', email: NOBODY, role: 'user', padding: 'x'.repeat(20_000) })).status, 413);
    assert.equal(snapshot(w), before);
  },
  'app: a write of a person removed while it uploads does not arrive': async (w) => {
    const got = record(w);
    const token = await ours.sign(w.appClaims());
    const { stream, release } = slowBody('invoice');
    const pending = w.openApp(token, '/api/x', { Origin: HERE }, { method: 'POST', body: stream });
    await settle();
    await w.admin({ action: 'remove', email: JANA });
    release();
    await lockedPage(await pending, 'removed while the body was on the way');
    assert.deepEqual(got, []);
  },
  'app: a write arrives whole, a too big one not at all': async (w) => {
    const got = record(w);
    const token = await ours.sign(w.appClaims());
    const send = (body) => w.openApp(token, '/api/x', { Origin: HERE }, { method: 'POST', body });
    assert.equal((await send('invoice')).status, 200);
    assert.equal((await send('x'.repeat(2_000_000))).status, 413);
    assert.deepEqual(got, ['POST invoice']);
  },
  'app: another site cannot write under the sign-in of a person': async (w) => {
    const got = record(w);
    const token = await ours.sign(w.appClaims());
    for (const method of WRITES) {
      for (const origin of ['https://evil.example', 'null', null]) await lockedPage(await w.openApp(token, '/api/x', origin ? { Origin: origin } : {}, { method }), `${method} ${origin}`);
    }
    assert.deepEqual(got, []);
    for (const method of WRITES) assert.equal((await w.openApp(token, '/api/x', { Origin: HERE }, { method })).status, 200, method);
    for (const method of ['GET', 'HEAD']) assert.equal((await w.openApp(token, '/', { Origin: 'https://evil.example' }, { method })).status, 200, method);
  },
  'gate: the public key is read from the database once': async (w) => {
    const first = await (await w.gate('/keys')).text();
    const before = w.db.queries;
    for (let i = 0; i < 20; i++) assert.equal(await (await w.gate('/keys')).text(), first);
    assert.equal(w.db.queries, before);
    w.clock += 5 * 60_000 + 1;
    assert.equal(await (await w.gate('/keys')).text(), first);
    assert.ok(w.db.queries > before, 'the memory does not last for ever');
  },
  'admin: two apps cannot have the same name': async (w) => {
    for (const name of ['Faktury', 'faktury', ' Faktury ', 'Fak\u200Btury', '\uFEFFFaktury\u2060']) {
      const res = await w.admin({ action: 'add-app', aud: ADMIN_APP, name });
      assert.equal(res.status, 400, name);
      assert.match(await res.text(), /Already on the list/);
    }
    await w.admin({ action: 'add-app', aud: ADMIN_APP, name: 'Sklad  Praha' });
    assert.equal((await w.admin({ action: 'add-app', aud: 'd'.repeat(64), name: 'Sklad Praha' })).status, 400, 'the page shows both the same');
    await w.admin({ action: 'add-app', aud: 'e'.repeat(64), name: 'Účty' });
    assert.equal((await w.admin({ action: 'add-app', aud: 'f'.repeat(64), name: 'Účty'.normalize('NFD') })).status, 400, 'letters written in two ways');
  },
  'admin: a removal writes down the access that is lost with it': async (w) => {
    const lines = () => w.db.rows('SELECT actor, action, person, app FROM history ORDER BY id').map((h) => [h.actor, h.action, h.person, h.app].join('|'));
    await w.admin({ action: 'allow', email: JANA, aud: APP2 });
    await w.admin({ action: 'allow', email: OWNER, aud: APP2 });
    let from = lines().length;
    await w.admin({ action: 'remove', email: JANA });
    assert.deepEqual(lines().slice(from), [`${OWNER}|deny|${JANA}|Faktury`, `${OWNER}|deny|${JANA}|Sklad`, `${OWNER}|remove|${JANA}|`]);
    from = lines().length;
    await w.admin({ action: 'remove-app', aud: APP2 });
    assert.deepEqual(lines().slice(from), [`${OWNER}|deny|${OWNER}|Sklad`, `${OWNER}|remove-app||Sklad`]);
  },
};
