// Scenarios of "Close all apps for people" (T92j, #866). Part of SCENARIOS in internal-scenarios.mjs. OFFLINE, invented data.
import assert from 'node:assert/strict';
import { APP, APP2, JANA, OWNER, SIGNERS } from './internal-helpers.mjs';

const { ours } = SIGNERS;
const PETR = 'petr@acme.example';
const CLOSE = { action: 'close-apps' };
const OPEN = { action: 'open-apps' };
const enter = async (w, email = JANA, aud = APP) => { w.appEnv.ACCESS_AUD = aud; return (await w.openApp(await ours.sign(w.appClaims({ email, aud: [aud] })))).status; };
/** The signed answer of the gate: true / false, or the status when it signed nothing. */
const gateSays = async (w, extra) => {
  const res = await w.ask(w.question(extra));
  return res.status === 200 ? JSON.parse(Buffer.from((await res.json()).token.split('.')[1], 'base64url')).success : res.status;
};
const done = async (w, fields, options) => { const res = await w.admin(fields, options); assert.equal(res.status, 303, JSON.stringify(fields)); };
const page = async (w, options) => { const res = await w.admin(null, options); assert.equal(res.status, 200, 'the administrator gets in'); return res.text(); };
const stop = (w) => w.db.rows('SELECT closed, actor, at FROM stop');
const history = (w) => w.db.rows("SELECT actor, action FROM history WHERE action IN ('close-apps', 'open-apps') ORDER BY id").map((h) => `${h.actor} ${h.action}`);

export const STOP = {
  'closed: nobody gets into any app, signed in or not, and it is asked every time': async (w) => {
    await done(w, { action: 'allow', email: JANA, aud: APP2 });
    await done(w, { action: 'allow', email: OWNER, aud: APP });
    const everybody = async () => [await enter(w), await enter(w, JANA, APP2), await enter(w, OWNER)];
    assert.deepEqual(await everybody(), [200, 200, 200]);
    for (let i = 0; i < 2; i++) {
      await done(w, CLOSE);
      w.served = 0;
      assert.deepEqual(await everybody(), [403, 403, 403], 'also with access to everything, also an administrator');
      assert.equal(w.served, 0, 'no file was read');
      assert.equal(await w.askList(await ours.sign(w.appClaims())), false);
      await done(w, OPEN);
      assert.deepEqual(await everybody(), [200, 200, 200]);
    }
    w.db.sqlite.exec('UPDATE stop SET closed = 1'); // not through the page: only the database decides
    assert.equal(await enter(w), 403);
    assert.equal(w.db.rows('SELECT 1 FROM grants').length, 3, 'nobody lost an access');
  },
  'closed: the gate answers no': async (w) => {
    assert.equal(await gateSays(w), true);
    await done(w, CLOSE);
    assert.equal(await gateSays(w), false);
    await done(w, OPEN);
    assert.equal(await gateSays(w), true);
  },
  'closed: an administrator still gets to the page and opens the apps again': async (w) => {
    await done(w, CLOSE);
    assert.equal(await enter(w), 403); // the gate leaves its proof (internal-proof.mjs)
    assert.match(await page(w), /role="alert"><strong>The apps are closed since .*value="open-apps">Open the apps/);
    await done(w, { action: 'remove', email: JANA }); // managing people works while the apps are closed
    await done(w, OPEN);
    const html = await page(w);
    assert.match(html, /value="close-apps">Close all apps for people/);
    assert.doesNotMatch(html, /role="alert"/);
  },
  'closed: only an administrator closes or opens, a made-up form does not': async (w) => {
    await done(w, { action: 'add', email: PETR, role: 'user' });
    const refused = async (fields, options, why) => { const before = JSON.stringify([stop(w), history(w)]); assert.equal((await w.admin(fields, options)).status, 403, why); assert.equal(JSON.stringify([stop(w), history(w)]), before, why); };
    for (const closed of [false, true]) {
      if (closed) await done(w, CLOSE);
      for (const fields of [CLOSE, OPEN]) {
        for (const [why, options] of Object.entries({ user: { email: JANA }, 'another user': { email: PETR }, stranger: { email: 'nobody@else.example' }, 'no sign-in': { token: '' }, 'sign-in of an app': { claims: { aud: [APP] } }, 'a form of another site': { origin: 'https://evil.example' }, 'no origin': { origin: null } })) await refused(fields, options, why);
      }
      for (const actor of [JANA, 'nobody@else.example']) for (const to of [true, false]) {
        const before = JSON.stringify([stop(w), history(w)]);
        await w.list.setClosed(w.db, actor, to);
        assert.equal(JSON.stringify([stop(w), history(w)]), before, `the transaction itself asks: ${actor}`);
      }
      assert.equal((await w.admin(null, { email: JANA, path: '/people?confirm=close-apps' })).status, 403, 'not even the question');
    }
  },
  'closed: the question before it says what happens and changes nothing': async (w) => {
    for (const [lang, close, open] of [['cs', 'Zavřít všechny appky pro lidi?', 'Otevřít appky?'], ['en', 'Close all apps for people?', 'Open the apps?'], ['de', 'Alle Apps für Personen schließen?', 'Apps öffnen?']]) {
      for (const [action, title] of [['close-apps', close], ['open-apps', open]]) {
        const res = await w.admin(null, { path: `/people?confirm=${action}`, headers: { 'Accept-Language': lang } });
        const html = await res.text();
        assert.equal(res.status, 200);
        assert.ok(html.includes(`<h1>${title}</h1>`), title);
        assert.match(html, new RegExp(`<form method="post"><input type="hidden" name="action" value="${action}">`));
        assert.doesNotMatch(html, /undefined|<script/);
        assert.match(res.headers.get('Content-Security-Policy'), /form-action 'self'.*frame-ancestors 'none'/);
      }
    }
    assert.match(await (await w.admin(null, { path: '/people?confirm=close-apps' })).text(), /does not stop automatic jobs/);
    assert.match(await (await w.admin(null, { path: '/people?confirm=<b>x</b>' })).text(), /<h1>People in the company<\/h1>/, 'an unknown question is the page');
    assert.deepEqual([stop(w)[0].closed, history(w)], [0, []]);
  },
  'closed: the history and the page say who and when, twice the same is once': async (w) => {
    await done(w, { action: 'make-admin', email: JANA });
    const both = (...changes) => Promise.all(changes.map(([who, to]) => w.list.setClosed(w.db, who, to))); // straight to the list: the made-up clock of a world is not for two requests at once
    await both([OWNER, true], [JANA, true]);
    const [first] = stop(w);
    assert.equal(first.closed, 1);
    w.clock += 60_000;
    await done(w, CLOSE, { email: first.actor === OWNER ? JANA : OWNER });
    assert.deepEqual(stop(w), [first], 'the first author and time stay');
    assert.deepEqual(history(w), [`${first.actor} close-apps`]);
    assert.equal(await enter(w), 403);
    const html = await page(w);
    assert.ok(html.includes(`${first.at.slice(0, 16).replace('T', ' ')} UTC (${first.actor})`), html.slice(0, 1500));
    assert.ok(html.includes('closed all apps for people'));
    await both([OWNER, false], [JANA, true], [JANA, false], [OWNER, true]);
    assert.equal(stop(w).length, 1);
    assert.equal(history(w).at(-1).split(' ')[1], stop(w)[0].closed ? 'close-apps' : 'open-apps', 'the last line is the state');
    assert.equal(await enter(w), stop(w)[0].closed ? 403 : 200);
  },
  'closed: a state that cannot be read keeps people out, the administrator gets in and sees it': async (w) => {
    const out = async (why) => { w.served = 0; assert.equal(await enter(w), 403, why); assert.notEqual(await gateSays(w), true, why); assert.equal(w.served, 0, why); };
    w.db.sqlite.exec('DELETE FROM stop');
    await out('an empty table');
    assert.match(await page(w), /The apps are closed\.<\/strong>.*value="open-apps"/);
    await done(w, OPEN);
    assert.equal(await enter(w), 200, 'and opens them');
    w.db.sqlite.exec('ALTER TABLE stop RENAME COLUMN closed TO other');
    await out('another shape');
    w.db.sqlite.exec('ALTER TABLE d1_migrations RENAME TO kept');
    await out('another shape and no record of migrations');
    w.db.sqlite.exec('ALTER TABLE kept RENAME TO d1_migrations');
    assert.match(await page(w), /role="alert"><strong>It cannot be found out/);
    w.db.sqlite.exec('DROP TABLE stop');
    await out('the table disappeared after the migration');
    const html = await page(w);
    assert.match(html, /role="alert"><strong>It cannot be found out/);
    assert.doesNotMatch(html, /value="(close|open)-apps"/);
    const res = await w.admin(OPEN);
    assert.equal(res.status, 400);
    assert.match(await res.text(), /See the README/);
  },
  'closed: a database without the migration works as before': async (w) => {
    for (const older of ["DROP TABLE stop; DELETE FROM d1_migrations WHERE name = '0002_stop.sql'", 'DROP TABLE d1_migrations']) {
      w.db.sqlite.exec(older);
      assert.equal(await enter(w), 200);
      assert.equal(await gateSays(w), true);
      assert.equal(await enter(w, JANA, APP2), 403, 'the list still decides');
      const html = await page(w);
      assert.doesNotMatch(html, /value="(close|open)-apps"|role="alert"/, 'no button that would close nothing');
      assert.equal((await w.admin(CLOSE)).status, 400);
      assert.equal(await enter(w), 200);
    }
    await done(w, { action: 'deny', email: JANA, aud: APP });
    assert.equal(await enter(w), 403);
  },
};
