// What the lock of the internal app must do (T84b, #811), as named scenarios: the test runs them on the template, the mutation test on broken copies of it.
import assert from 'node:assert/strict';
import { ASKS } from './internal-ask.mjs';
import { CREATOR } from './internal-creator.mjs';
import { HARDENING } from './internal-hardening.mjs';
import { JOBS } from './internal-jobs.mjs';
import { PROOF } from './internal-proof.mjs';
import { REMOVED } from './internal-removed.mjs';
import { STOP } from './internal-stop.mjs';
import { ADMIN_APP, APP, APP2, JANA, OTHER_TEAM, OWNER, SIGNERS, TEAM, readAnswer } from './internal-helpers.mjs';

const { ours, theirs, rotated } = SIGNERS;
const NOBODY = 'nobody@else.example';

async function locked(w, res, why) {
  const text = await res.text();
  assert.equal(res.status, 403, why);
  assert.match(text, /<h1>Locked<\/h1>/, why);
  assert.doesNotMatch(text, /COMPANY DATA|@/, why);
  assert.equal(w.served, 0, `${why}: no file was read`);
}
const opened = async (res) => { assert.equal(res.status, 200); assert.equal(await res.text(), 'COMPANY DATA'); };
const answerOf = async (w, res) => {
  assert.equal(res.status, 200);
  const { keys: [jwk] } = await (await w.gate('/keys')).json();
  const answer = await readAnswer((await res.json()).token, jwk);
  assert.ok(answer.valid, 'signed by the published key');
  assert.equal(answer.header.kid, jwk.kid);
  return answer.claims;
};
const denied = async (w, res, before) => {
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: 'denied' });
  assert.equal(w.db.reads, before, 'the list was not even read');
};
const admins = (w) => w.db.rows("SELECT email FROM people WHERE role = 'admin' ORDER BY email").map((r) => r.email);

export const SCENARIOS = {
  ...HARDENING,
  ...STOP,
  ...PROOF,
  ...JOBS,
  ...REMOVED,
  ...CREATOR,
  ...ASKS,
  'app: a person on the list gets in, nothing is cached': async (w) => {
    const res = await w.openApp(await ours.sign(w.appClaims()));
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    await opened(res);
    assert.deepEqual(await (await w.openApp(await ours.sign(w.appClaims()), '/api/me')).json(), { email: JANA });
  },
  'app: no signature': async (w) => {
    for (const path of ['/', '/index.html', '/api/me', '/robots.txt', '/cdn-cgi/x']) await locked(w, await w.openApp(null, path), path);
    await locked(w, await w.openApp('a.b.c'), 'garbage');
    await locked(w, await w.openApp(await ours.sign(w.appClaims(), { alg: 'none' })), 'alg none');
    await locked(w, await w.openApp(await ours.sign(w.appClaims(), { alg: 'HS256' })), 'alg HS256');
  },
  'app: changed content or a foreign key under our key name': async (w) => {
    const [h, , s] = (await ours.sign(w.appClaims({ email: NOBODY }))).split('.');
    await locked(w, await w.openApp(`${h}.${Buffer.from(JSON.stringify(w.appClaims())).toString('base64url')}.${s}`), 'changed');
    await locked(w, await w.openApp(await theirs.sign(w.appClaims(), { kid: 'ours' })), 'foreign key');
  },
  'app: another team': async (w) => {
    await locked(w, await w.openApp(await theirs.sign(w.appClaims({ iss: `https://${OTHER_TEAM}` }))), 'their team');
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ iss: `https://${OTHER_TEAM}` }))), 'their issuer');
    assert.ok(w.fetched.every((u) => u === `https://${TEAM}/cdn-cgi/access/certs`), 'keys only from the team in the settings');
  },
  'app: another app or another kind of token': async (w) => {
    await w.admin({ action: 'allow', email: JANA, aud: APP2 }); // the list would say yes: the lock itself must notice that the token is for another app
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ aud: [APP2] }))), 'other app');
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ type: 'org' }))), 'global session');
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ email: undefined, common_name: 'robot' }))), 'service token');
  },
  'app: expired or not yet valid': async (w) => {
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ exp: w.sec() }))), 'expired');
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ exp: undefined }))), 'no expiry');
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ nbf: w.sec() + 600 }))), 'not before');
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ iat: w.sec() + 600 }))), 'from the future');
  },
  'app: a removed person with a valid sign-in is out at once': async (w) => {
    const token = await ours.sign(w.appClaims());
    await opened(await w.openApp(token));
    w.served = 0;
    await w.admin({ action: 'remove', email: JANA });
    await locked(w, await w.openApp(token), 'removed');
    await w.admin({ action: 'add', email: JANA, role: 'user' });
    await locked(w, await w.openApp(token), 'added again: old access does not come back');
    await w.admin({ action: 'allow', email: JANA, aud: APP });
    await opened(await w.openApp(token));
    w.served = 0;
    await w.admin({ action: 'deny', email: JANA, aud: APP });
    await locked(w, await w.openApp(token), 'access to the app taken');
  },
  'app: signed in but not on the list, or allowed elsewhere only': async (w) => {
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ email: NOBODY }))), 'stranger');
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ email: OWNER }))), 'administrator without access to this app');
    w.appEnv.ACCESS_AUD = APP2;
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ aud: [APP2] }))), 'Jana may enter the first app only');
  },
  'app: the list is down, missing, or answers anything but true': async (w) => {
    const token = await ours.sign(w.appClaims());
    w.db.down = true;
    await locked(w, await w.openApp(token), 'database down');
    for (const mayEnter of [async () => 'true', async () => 1, async () => ({ success: true }), async () => undefined, async () => { throw new Error('gone'); }]) {
      w.appEnv.PEOPLE = { mayEnter };
      await locked(w, await w.openApp(token), String(mayEnter));
    }
    delete w.appEnv.PEOPLE;
    await locked(w, await w.openApp(token), 'no binding');
  },
  'app: the list never answers': async (w) => {
    w.appEnv.PEOPLE = { mayEnter: () => new Promise(() => {}) };
    const token = await ours.sign(w.appClaims());
    const waiting = new Promise((resolve) => { setTimeout(resolve, 1000, new Response('still waiting')); });
    w.hurry = true; // the 5 s limit passes at once
    await locked(w, await Promise.race([w.openApp(token), waiting]), 'hung list');
  },
  'app: Cloudflare keys unreachable, rotated, or too old': async (w) => {
    await opened(await w.openApp(await ours.sign(w.appClaims())));
    w.certs[TEAM] = [rotated.jwk];
    await opened(await w.openApp(await rotated.sign(w.appClaims())));
    w.served = 0;
    const calls = w.fetched.length;
    for (let i = 0; i < 5; i++) await locked(w, await w.openApp(await theirs.sign(w.appClaims())), 'unknown key');
    assert.equal(w.fetched.length, calls, 'unknown keys do not make us call Cloudflare again and again');
    w.clock += 3600_001;
    w.certsDown = true;
    await locked(w, await w.openApp(await rotated.sign(w.appClaims())), 'old keys are not used');
  },
  'app: default settings without values': async (w) => {
    const token = await ours.sign(w.appClaims());
    for (const change of [{ TEAM_DOMAIN: 'SET_TEAM_DOMAIN' }, { TEAM_DOMAIN: undefined }, { TEAM_DOMAIN: '' }, { ACCESS_AUD: 'SET_ACCESS_AUD' }, { ACCESS_AUD: undefined }, { ACCESS_AUD: '' }]) {
      const env = w.appEnv;
      w.appEnv = { ...env, ...change };
      await locked(w, await w.openApp(token), JSON.stringify(change));
      w.appEnv = env;
    }
    w.certs['evil.example'] = [theirs.jwk];
    w.appEnv = { ...w.appEnv, TEAM_DOMAIN: 'evil.example', PEOPLE: { mayEnter: async () => true } }; // the lock alone, the list would refuse these too
    await locked(w, await w.openApp(await theirs.sign(w.appClaims({ iss: 'https://evil.example' }))), 'keys from outside Cloudflare Access');
    w.appEnv = { ...w.appEnv, TEAM_DOMAIN: TEAM, ACCESS_AUD: 'SET_ACCESS_AUD' };
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ aud: ['SET_ACCESS_AUD'] }))), 'a placeholder is not an app number');
  },
  'app: look-alike letters do not become somebody else': async (w) => {
    await w.admin({ action: 'add', email: 'karel@acme.example', role: 'user' });
    await w.admin({ action: 'allow', email: 'karel@acme.example', aud: APP });
    await opened(await w.openApp(await ours.sign(w.appClaims({ email: 'Karel@ACME.example' }))));
    w.served = 0;
    await locked(w, await w.openApp(await ours.sign(w.appClaims({ email: '\u212Aarel@acme.example' }))), 'Kelvin sign');
  },
  'app: the locked page speaks three languages and the log names nobody': async (w) => {
    for (const [lang, sentence] of [['cs-CZ', 'Nepřišel kód? Požádejte správce o přidání.'], ['de', 'Kein Code angekommen?'], ['fr,en', 'No code arrived?']]) assert.ok((await (await w.openApp(null, '/', { 'Accept-Language': lang })).text()).includes(sentence), lang);
    await w.openApp(await ours.sign(w.appClaims({ email: NOBODY })));
    assert.ok(w.logs.length > 0);
    assert.doesNotMatch(w.logs.join('\n'), /@|eyJ/);
  },
  'gate: answers by the list, signed, with the nonce': async (w) => {
    const yes = await answerOf(w, await w.ask(w.question({ aud: [APP], nonce: 'abc-123' })));
    assert.deepEqual(yes, { success: true, iat: w.sec() - 30, exp: w.sec() + 60, nonce: 'abc-123' }, 'stamped back: a clock a moment behind must not take it for one from the future');
    const no = [{ identity: { email: NOBODY } }, { aud: APP2 }, { aud: 'd'.repeat(64) }, { aud: undefined }, { aud: [APP, APP2] }, { identity: {} }];
    for (const extra of no) assert.equal((await answerOf(w, await w.ask(w.question(extra)))).success, false, JSON.stringify(extra));
    await w.admin({ action: 'remove', email: JANA });
    assert.equal((await answerOf(w, await w.ask(w.question()))).success, false, 'removed');
  },
  'gate: a question Cloudflare did not sign learns nothing': async (w) => {
    const before = w.db.reads;
    for (const body of ['', 'nonsense', '{}', { token: 'a.b.c' }, { email: JANA }, 'x'.repeat(400_000)]) await denied(w, await w.gate('/evaluate', body), before);
    await denied(w, await w.ask(w.question(), theirs), before);
    await denied(w, await w.ask(w.question(), theirs, { kid: 'ours' }), before);
    await denied(w, await w.ask(w.question({ iss: `https://${OTHER_TEAM}` })), before);
    await denied(w, await w.ask(w.question({ exp: w.sec() - 1 })), before);
    for (const value of ['SET_TEAM_DOMAIN', undefined]) { w.gateEnv.TEAM_DOMAIN = value; await denied(w, await w.ask(w.question()), before); }
  },
  'gate: an oversized question is refused even when it is genuine': async (w) => {
    const token = await ours.sign(w.question());
    assert.equal((await w.gate('/evaluate', { token })).status, 200);
    await denied(w, await w.gate('/evaluate', { token, padding: 'x'.repeat(400_000) }), w.db.reads);
  },
  'gate: a sign-in token of an employee is not a question': async (w) => {
    const before = w.db.reads;
    await denied(w, await w.ask(w.appClaims()), before);
    await denied(w, await w.ask(w.appClaims({ nonce: 'n', identity: { email: JANA } })), before);
    await denied(w, await w.ask(w.question({ nonce: undefined })), before);
    await denied(w, await w.ask(w.question({ identity: undefined })), before);
  },
  'gate: a question is not a sign-in to the app': async (w) => {
    await locked(w, await w.openApp(await ours.sign(w.question({ email: JANA, iss: `https://${TEAM}` }))), 'question');
  },
  'gate: the list is down: no signed answer': async (w) => {
    w.db.down = true;
    for (const res of [await w.ask(w.question()), await w.gate('/keys')]) { assert.equal(res.status, 503); assert.deepEqual(await res.json(), { error: 'unavailable' }); }
  },
  'gate: one lasting key, also when many first starts meet; the private part never leaves': async (w) => {
    const all = await Promise.all(Array.from({ length: 5 }, async () => (await w.gate('/keys')).text()));
    assert.equal(new Set(all).size, 1, 'every start publishes the same key');
    assert.equal(w.db.rows('SELECT id FROM signing_key').length, 1);
    assert.deepEqual(Object.keys(JSON.parse(all[0]).keys[0]).sort(), ['alg', 'e', 'kid', 'kty', 'n', 'use']);
    assert.equal((await answerOf(w, await w.ask(w.question()))).success, true);
    const secret = JSON.parse(w.db.rows('SELECT private_jwk FROM signing_key')[0].private_jwk).d;
    assert.ok(![...all, ...w.logs].join('').includes(secret));
  },
  'gate: nothing else is public': async (w) => {
    for (const [path, body] of [['/'], ['/evaluate'], ['/people'], ['/keys', 'x'], ['/', 'x']]) assert.equal((await w.gate(path, body)).status, 404, path);
  },
  'admin: only an administrator signed in to this very app': async (w) => {
    w.served = 0;
    for (const [why, options] of Object.entries({ 'no sign-in': { token: '' }, user: { email: JANA }, stranger: { email: NOBODY }, 'other app': { claims: { aud: [APP] } }, expired: { claims: { exp: w.sec() } } })) {
      await locked(w, await w.admin(null, options), why);
      await locked(w, await w.admin({ action: 'add', email: NOBODY, role: 'admin' }, options), why);
    }
    assert.equal(w.db.rows('SELECT 1 FROM people WHERE email = ?', NOBODY).length, 0);
    w.db.down = true;
    await locked(w, await w.admin(), 'database down');
    w.db.down = false;
    w.adminEnv.ADMIN_AUD = 'SET_ADMIN_AUD';
    await locked(w, await w.admin(null, { claims: { aud: ['SET_ADMIN_AUD'] } }), 'default settings');
  },
  'admin: the first administrator comes from the settings, once': async (w) => {
    assert.deepEqual(admins(w), [OWNER]);
    await w.admin({ action: 'add', email: 'second@acme.example', role: 'admin' });
    await w.admin({ action: 'remove', email: OWNER });
    await locked(w, await w.admin(), 'a removed first administrator does not come back');
    assert.deepEqual(admins(w), ['second@acme.example']);
  },
  'admin: nobody else can become the first administrator': async (w) => {
    w.db.sqlite.exec('DROP TRIGGER last_admin_delete; DELETE FROM people');
    await locked(w, await w.admin(null, { email: NOBODY }), 'not the one in the settings');
    for (const value of ['SET_FIRST_ADMIN_EMAIL', undefined, '']) { w.adminEnv.FIRST_ADMIN_EMAIL = value; await locked(w, await w.admin(), String(value)); }
    assert.deepEqual(admins(w), []);
  },
  'admin: the last administrator stays': async (w) => {
    for (const action of ['remove', 'make-user']) {
      const res = await w.admin({ action, email: OWNER });
      assert.equal(res.status, 400);
      assert.match(await res.text(), /The last administrator cannot be removed/);
    }
    assert.deepEqual(admins(w), [OWNER]);
    assert.equal(w.db.rows("SELECT 1 FROM history WHERE action IN ('remove', 'make-user')").length, 0, 'what did not happen is not in the history');
    await w.admin({ action: 'make-admin', email: JANA });
    await Promise.all([w.admin({ action: 'remove', email: OWNER }, { email: JANA }), w.admin({ action: 'remove', email: JANA })]);
    assert.equal(admins(w).length, 1, 'two administrators removing each other');
  },
  'admin: a form from another page changes nothing': async (w) => {
    for (const origin of ['https://evil.example', 'null', null]) await locked(w, await w.admin({ action: 'remove', email: JANA }, { origin }), String(origin));
    assert.equal(w.db.rows('SELECT 1 FROM people WHERE email = ?', JANA).length, 1);
  },
  'admin: every change is in the history with its author': async (w) => {
    await w.admin({ action: 'deny', email: JANA, aud: APP });
    await w.admin({ action: 'deny', email: JANA, aud: APP });
    await w.admin({ action: 'make-admin', email: JANA });
    await w.admin({ action: 'make-user', email: JANA });
    await w.admin({ action: 'remove-app', aud: APP2 });
    await w.admin({ action: 'remove', email: JANA });
    const history = w.db.rows('SELECT actor, action, person, app FROM history ORDER BY id');
    assert.ok(history.every((h) => h.actor === OWNER));
    assert.deepEqual(history.map((h) => [h.action, h.person, h.app].join(' ').trim()), [`first-admin ${OWNER}`, 'add-app  Faktury', 'add-app  Sklad', `add-user ${JANA}`, `allow ${JANA} Faktury`, `deny ${JANA} Faktury`, `make-admin ${JANA}`, `make-user ${JANA}`, 'remove-app  Sklad', `remove ${JANA}`]);
  },
  'admin: wrong input is refused, names are only text': async (w) => {
    const wrong = [{ action: 'add', email: 'ne-mail', role: 'user' }, { action: 'add', email: NOBODY, role: 'boss' }, { action: 'add-app', aud: 'SET_ACCESS_AUD', name: 'X' }, { action: 'allow', email: NOBODY, aud: APP }, { action: 'constructor' }, {}];
    for (const fields of wrong) assert.equal((await w.admin(fields)).status, 400, JSON.stringify(fields));
    const again = await w.admin({ action: 'add', email: JANA.toUpperCase(), role: 'admin' });
    assert.equal(again.status, 400);
    assert.match(await again.text(), /Already on the list/);
    assert.equal(w.db.rows('SELECT role FROM people WHERE email = ?', JANA)[0].role, 'user');
    await w.admin({ action: 'add-app', aud: ADMIN_APP, name: '<script>x</script>"' });
    const page = await w.admin();
    assert.equal(page.status, 200);
    assert.match(page.headers.get('Content-Security-Policy'), /default-src 'none'.*frame-ancestors 'none'/);
    const html = await page.text();
    assert.ok(html.includes(JANA) && html.includes('No code arrived? Ask the administrator to add you.'));
    assert.equal(html.split('<script').length, 2, 'only the script of the page itself');
    assert.doesNotMatch(html, /undefined/);
  },
};
