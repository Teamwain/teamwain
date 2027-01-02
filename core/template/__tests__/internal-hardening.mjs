// Scenarios of the hardening of the internal app lock (T84i, #827). Part of SCENARIOS in internal-scenarios.mjs. OFFLINE, invented data.
import assert from 'node:assert/strict';
import { setTimeout as realTimeout } from 'node:timers'; // the global one may be left hurried by a request that never ended
import { ADMIN_APP, APP, APP2, JANA, OTHER_TEAM, OWNER, SIGNERS, slowBody } from './internal-helpers.mjs';

const { ours, theirs } = SIGNERS;
const NOBODY = 'nobody@else.example';
const HERE = 'https://app.example';
const WRITES = ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const READ_LIMIT_MS = 30_000; // only so that a broken test does not hang
/** Waits until the Worker asks for the body: by then it has done everything it does before. A plain Error, so a mutation is not taken as noticed when the body is never read. */
async function untilRead(reading, pending) {
  let timer;
  const late = new Promise((_, reject) => { timer = realTimeout(() => reject(new Error(`the Worker did not ask for the body in ${READ_LIMIT_MS} ms`)), READ_LIMIT_MS); });
  const answered = pending.then((res) => { throw new Error(`the Worker answered ${res.status} without asking for the body`); });
  try { await Promise.race([reading, answered, late]); } finally { clearTimeout(timer); answered.catch(() => {}); }
}
const lockedPage = async (res, why) => { assert.equal(res.status, 403, why); assert.match(await res.text(), /<h1>Locked<\/h1>/, why); };
/** The app behind the lock: records what arrives. */
const record = (w) => {
  const got = [];
  w.appEnv.ASSETS = { fetch: async (request) => { got.push(`${request.method} ${await request.text()}`); return new Response('saved'); } };
  return got;
};
/** The headers of every answer of a lock; `same-site` would let the page of another app of the company in. */
const isSealed = (res, status, why) => {
  assert.equal(res.status, status, why);
  assert.deepEqual(['Cross-Origin-Resource-Policy', 'Cross-Origin-Opener-Policy', 'Cache-Control', 'X-Content-Type-Options', 'X-Frame-Options'].map((h) => res.headers.get(h)), ['same-origin', 'same-origin', 'no-store', 'nosniff', 'DENY'], why);
};
const snapshot = (w) => JSON.stringify(['people', 'apps', 'grants', 'history', 'stop'].map((t) => w.db.rows(`SELECT * FROM ${t}`)));

export const HARDENING = {
  'admin: a removed administrator cannot finish a request already under way': async (w) => {
    await w.admin({ action: 'make-admin', email: JANA });
    const { stream, reading, release } = slowBody(new URLSearchParams({ action: 'add', email: NOBODY, role: 'admin' }).toString());
    const pending = w.admin(null, { email: JANA, body: stream });
    await untilRead(reading, pending);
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
        close: () => list.setClosed(db, actor, true),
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
    const { stream, reading, release } = slowBody('invoice');
    const pending = w.openApp(token, '/api/x', { Origin: HERE }, { method: 'POST', body: stream });
    await untilRead(reading, pending);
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
  'list: an app cannot ask about another app': async (w) => {
    await w.admin({ action: 'allow', email: JANA, aud: APP2 }); // so "no" below means "not told", not "she may not"
    const token = await ours.sign(w.appClaims());
    const before = w.db.reads;
    for (const args of [[APP2, JANA], [APP, JANA], [{ aud: APP2, email: JANA }], [[APP2], JANA], [], [null], ['a.b.c']]) assert.equal(await w.askList(...args), false, JSON.stringify(args));
    const [h, , s] = token.split('.');
    const changed = Buffer.from(JSON.stringify(w.appClaims({ aud: [APP2] }))).toString('base64url');
    const forged = {
      'token of its visitor with another app written in': `${h}.${changed}.${s}`,
      'signed by itself': await theirs.sign(w.appClaims({ aud: [APP2] }), { kid: 'ours' }),
      'signed by another team': await theirs.sign(w.appClaims({ aud: [APP2], iss: `https://${OTHER_TEAM}` })),
      'issued by another team': await ours.sign(w.appClaims({ aud: [APP2], iss: `https://${OTHER_TEAM}` })),
      expired: await ours.sign(w.appClaims({ exp: w.sec() })),
      'another kind of token': await ours.sign(w.appClaims({ type: 'org' })),
      'a question of the gate': await ours.sign(w.question()),
      'two apps at once': await ours.sign(w.appClaims({ aud: [APP, APP2] })),
      'no person': await ours.sign(w.appClaims({ email: undefined })),
    };
    for (const [why, value] of Object.entries(forged)) assert.equal(await w.askList(value, APP2, JANA), false, why);
    assert.equal(w.db.reads, before, 'the list was not even read');
    w.gateEnv.TEAM_DOMAIN = 'SET_TEAM_DOMAIN';
    assert.equal(await w.askList(token), false, 'the list without its settings');
  },
  'list: an app learns about its own visitor, whatever it adds': async (w) => {
    const token = await ours.sign(w.appClaims());
    assert.equal(await w.askList(token), true);
    await w.admin({ action: 'deny', email: JANA, aud: APP });
    await w.admin({ action: 'allow', email: JANA, aud: APP2 });
    for (const args of [[token], [token, APP2], [token, APP2, JANA]]) assert.equal(await w.askList(...args), false);
    assert.doesNotMatch(w.logs.join('\n'), /@|eyJ/);
  },
  'app: every answer tells the browser to keep it from the pages of other apps': async (w) => {
    const token = await ours.sign(w.appClaims());
    const from = (response) => { w.appEnv.ASSETS = { fetch: async () => response }; return w.openApp(token, '/x'); };
    isSealed(await w.openApp(null), 403, 'no sign-in');
    isSealed(await w.openApp(token), 200, 'file');
    isSealed(await w.openApp(token, '/api/me'), 200, 'data');
    isSealed(await w.openApp(token, '/api/x', { Origin: 'https://evil.example' }, { method: 'POST', body: 'x' }), 403, 'write of another site');
    isSealed(await w.openApp(token, '/api/x', { Origin: HERE }, { method: 'POST', body: 'x'.repeat(2_000_000) }), 413, 'too big');
    isSealed(await from(new Response(null, { status: 304 })), 304, 'not changed');
    isSealed(await from(new Response('no', { status: 404 })), 404, 'missing file');
    const moved = await from(Response.redirect(`${HERE}/y`, 307));
    isSealed(moved, 307, 'redirect');
    assert.equal(moved.headers.get('Location'), `${HERE}/y`);
    isSealed(await from(new Response('x', { headers: { 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'public', 'X-Frame-Options': 'SAMEORIGIN' } })), 200, 'the app wants less');
    isSealed(await from(undefined), 500, 'the app answers nothing');
    w.appEnv.ASSETS = { fetch: async () => { throw new Error('SECRET of the app'); } };
    const failed = await w.openApp(token);
    isSealed(failed, 500, 'the app failed');
    assert.equal(await failed.text(), '');
    assert.ok(w.logs.some((l) => l.includes('SECRET of the app')), 'the reason is in the log of the company');
    w.db.down = true;
    isSealed(await w.openApp(token), 403, 'list down');
  },
  'admin: every answer tells the browser to keep it from the pages of other apps': async (w) => {
    isSealed(await w.admin(null, { token: '' }), 403, 'no sign-in');
    isSealed(await w.admin(), 200, 'the page');
    isSealed(await w.admin(null, { path: '/x' }), 404, 'another path');
    isSealed(await w.admin({ action: 'deny', email: JANA, aud: APP }), 303, 'done');
    isSealed(await w.admin({}), 400, 'wrong input');
    isSealed(await w.admin({ padding: 'x'.repeat(20_000) }), 413, 'too big');
    w.db.down = true;
    isSealed(await w.admin(), 403, 'database down');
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
