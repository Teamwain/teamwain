// Scenarios of the gate's proof (T92m, #1012): "closed" is never said when the gate does not know it. Part of SCENARIOS in internal-scenarios.mjs. OFFLINE, invented data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { APP, APP2, JANA, OWNER, SIGNERS } from './internal-helpers.mjs';

const { ours } = SIGNERS;
const NOBODY = 'nobody@else.example';
const MIN = 60_000;
const LANGS = ['cs', 'en', 'de'];
const visit = async (w, email = JANA, headers = {}) => w.openApp(await ours.sign(w.appClaims({ email })), '/', headers);
const press = async (w, action) => assert.equal((await w.admin({ action })).status, 303, action);
const page = async (w, lang = 'en') => { const res = await w.admin(null, { headers: { 'Accept-Language': lang } }); assert.equal(res.status, 200); return res.text(); };
const UNSURE = { cs: 'Zavření nejde potvrdit, appky mohou být otevřené.', en: 'The closing cannot be confirmed, the apps may be open.', de: 'Das Schließen lässt sich nicht bestätigen, die Apps können offen sein.' };
const SURE = /The apps are closed|Appky jsou zavřené|Die Apps sind geschlossen|nobody may enter|nikdo nesmí|darf niemand/;
const says = async (w, sure, why) => {
  for (const lang of LANGS) {
    const html = await page(w, lang);
    assert.equal(html.includes(`role="alert"><strong>${UNSURE[lang]}</strong>`), !sure, `${why}: ${lang}`);
    assert.equal(SURE.test(html), sure, `${why}: ${lang}`);
    assert.doesNotMatch(html, /undefined|null/);
    if (!sure) assert.match(html, /Cloudflare.*README/, 'what to do');
  }
};
const readme = (w, lang) => readFileSync(join(w.starters, `web-internal-people/README.${lang}.md`), 'utf8');
/** The answer, or a failure when it does not come: nothing may wait for the proof. */
const inTime = (answer, why) => Promise.race([answer, sleep(2000).then(() => assert.fail(`${why}: waits for the proof`))]);

export const PROOF = {
  'proof: closed is said only after the gate has answered since then': async (w) => {
    const ways = { list: () => visit(w), gate: async () => w.ask(w.question()) };
    for (const [why, answer] of Object.entries(ways)) {
      await answer();
      w.clock += 1000;
      await press(w, 'close-apps');
      await says(w, false, `${why}: the proof is from before the closing`);
      assert.match(await page(w), /Asked to close: .* UTC \(owner@acme\.example\).*value="open-apps"/);
      w.clock += 1000;
      await answer();
      await says(w, true, `${why}: answered since`);
      assert.match(await page(w), /The gate confirmed it \d{4}-.* UTC\..*value="open-apps"/);
      await press(w, 'open-apps');
      assert.doesNotMatch(await page(w), /role="alert"/, 'open: nothing is claimed');
      w.clock += MIN;
    }
  },
  'proof: with an older gate the page never says closed': async (w) => {
    await press(w, 'close-apps'); // an older gate leaves nothing
    await says(w, false, 'no proof');
    w.db.sqlite.prepare('INSERT INTO gate_proof (id, version, at) VALUES (1, 0, ?)').run(new Date(w.clock).toISOString());
    await says(w, false, 'a gate that knows less');
    w.db.sqlite.exec('DROP TABLE gate_proof');
    await says(w, false, 'the management is new, the database is not');
    w.db.sqlite.exec('DROP TABLE stop');
    await says(w, false, 'a state that cannot be read');
  },
  'proof: it grows old, so a return to an older gate is noticed': async (w) => {
    await press(w, 'close-apps');
    await visit(w);
    const { at } = w.db.rows('SELECT at FROM gate_proof')[0];
    w.clock += 1000;
    await visit(w);
    assert.equal(w.db.rows('SELECT at FROM gate_proof')[0].at, at, 'not a write for every file of an app');
    w.clock += 9 * MIN;
    await says(w, true, 'nine minutes');
    w.clock += MIN;
    await says(w, false, 'ten minutes without an answer');
    await visit(w);
    await says(w, true, 'the gate is back');
    w.db.sqlite.prepare('UPDATE gate_proof SET at = ?').run(new Date(w.clock + 60 * MIN).toISOString());
    await says(w, false, 'a time in the future would hold for too long');
    w.db.sqlite.exec("UPDATE gate_proof SET at = 'x'");
    await says(w, false, 'no time');
    w.clock += MIN;
    await visit(w);
    await says(w, true, 'and again');
    w.clock += MIN;
    w.db.sqlite.exec('DROP TABLE stop');
    await visit(w);
    await says(w, true, 'a state that cannot be read, and a gate that knows it');
    assert.match(await page(w), /It cannot be found out/);
  },
  'proof: a write that fails or hangs changes and delays nothing': async (w) => {
    await visit(w); // that Jana opened the app is counted once now (usage.mjs), below only the proof is written
    const real = w.db.prepare;
    const broken = (run) => (sql) => (sql.includes('gate_proof') ? { bind: () => ({ run }) } : real(sql));
    const ways = {
      fails: () => { w.db.prepare = broken(async () => { throw new Error('D1_ERROR'); }); },
      hangs: () => { w.db.prepare = broken(() => new Promise(() => {})); },
      'has no table': () => { w.db.prepare = real; w.db.sqlite.exec('DROP TABLE gate_proof'); },
      'is refused by the runtime': () => { w.ctx.waitUntil = () => { throw new Error('too late'); }; },
    };
    for (const [why, set] of Object.entries(ways)) {
      w.clock += MIN;
      set();
      const before = w.behind.length;
      const decided = [];
      for (const extra of [{}, { aud: APP2 }]) {
        const res = await inTime(w.ask(w.question(extra)), why);
        assert.equal(res.status, 200, why);
        decided.push(JSON.parse(Buffer.from((await res.json()).token.split('.')[1], 'base64url')).success);
      }
      w.clock += MIN;
      decided.push((await inTime(visit(w), why)).status, (await inTime(visit(w, NOBODY), why)).status);
      assert.deepEqual(decided, [true, false, 200, 403], why);
      if (why === 'is refused by the runtime') continue;
      assert.equal(w.behind.length, before + 4, `${why}: it was tried`);
      if (why !== 'hangs') assert.ok((await Promise.allSettled(w.behind.slice(before))).every((r) => r.status === 'fulfilled'), `${why}: nothing is left unhandled`);
    }
  },
  'closed: a person of the company reads that the apps are closed, a stranger does not': async (w) => {
    const TITLES = { cs: 'Appky firmy jsou teď zavřené', en: 'The apps of the company are closed now', de: 'Die Apps der Firma sind jetzt geschlossen' };
    const text = async (email, lang) => { const res = await visit(w, email, { 'Accept-Language': lang }); assert.equal(res.status, 403); return res.text(); };
    const usual = {};
    for (const lang of LANGS) usual[lang] = await text(NOBODY, lang);
    await press(w, 'close-apps');
    for (const lang of LANGS) {
      const html = await text(JANA, lang);
      assert.ok(html.includes(`<h1>${TITLES[lang]}</h1>`), lang);
      assert.doesNotMatch(html, /Požádej|Ask the|Bitte den|@/, 'no advice to ask for an access');
      for (const email of [NOBODY, OWNER]) assert.equal(await text(email, lang), usual[lang], 'without access to this app: byte for byte the usual page');
      assert.equal(await (await w.openApp(null, '/', { 'Accept-Language': lang })).text(), usual[lang], 'not signed in');
    }
    assert.equal(await w.askClosed(await ours.sign(w.appClaims())), true);
    for (const args of [[null, APP, JANA], ['a.b.c', APP, JANA], [await SIGNERS.theirs.sign(w.appClaims()), APP, JANA]]) assert.equal(await w.askClosed(...args), false, 'the list trusts only a signed token');
    const { people } = w;
    w.appEnv.PEOPLE = { mayEnter: (token) => people.mayEnter(token) };
    w.logs.length = 0;
    assert.equal(await text(JANA, 'en'), usual.en, 'an older gate does not know the question');
    assert.ok(w.logs.some((l) => l.includes('not-on-the-list')));
    w.appEnv.PEOPLE = people;
    await press(w, 'open-apps');
    assert.equal(await w.askClosed(await ours.sign(w.appClaims())), false);
    assert.equal((await visit(w)).status, 200);
  },
  'readme: the repair of another shape of the table works as written': async (w) => {
    for (const lang of LANGS) {
      const line = readme(w, lang).split('\n').find((l) => l.includes('--file migrations/0002_stop.sql')) ?? '';
      const steps = [...line.matchAll(/`npx wrangler d1 execute people --remote -c wrangler\.gate\.toml --(command|file) "?([^"`]+)"?`/g)].map(([, kind, what]) => (kind === 'file' ? readFileSync(join(w.starters, 'web-internal-people', what), 'utf8') : what));
      assert.equal(steps.length, 2, `${lang}: delete, then make`);
      w.db.sqlite.exec('ALTER TABLE stop RENAME COLUMN closed TO other');
      w.clock += MIN;
      assert.equal((await visit(w)).status, 403, 'another shape keeps people out');
      w.db.sqlite.exec(steps[0]);
      assert.equal((await visit(w)).status, 403, 'also between the two steps');
      w.db.sqlite.exec(steps[1]);
      assert.equal((await visit(w)).status, 200, 'open after the repair, as the text says');
      await press(w, 'close-apps');
      assert.equal((await visit(w)).status, 403);
      await says(w, true, lang);
    }
  },
  'readme: every language says what to do after a closing that is not certain': async (w) => {
    const { TEXTS } = await import(`file://${join(w.starters, 'web-internal-people/src/texts.mjs')}`);
    const AGAIN = { cs: 'hned je znovu zavřete', en: 'close them again at once', de: 'schließen Sie sie sofort wieder' };
    const BACK = { cs: 'appky znovu zavřete', en: 'close the apps again', de: 'schließen Sie die Apps wieder' };
    const OTHER = { cs: '**jiný správce**', en: '**another administrator**', de: '**ein anderer Administrator**' };
    for (const lang of LANGS) {
      const lines = readme(w, lang).split('\n');
      const line = (word) => { const found = lines.find((l) => l.startsWith('- **') && l.includes(word)); assert.ok(found, `${lang}: ${word}`); return found; };
      assert.ok(line('--file migrations/0002_stop.sql').includes(AGAIN[lang]), lang);
      assert.ok(line('(Time Travel)').includes(BACK[lang]), lang);
      const stolen = line('**Action → Revoke**');
      assert.ok(stolen.includes(OTHER[lang]) && stolen.includes(TEXTS[lang]['make-user']), lang);
      assert.ok(line('**Revoke existing tokens**').includes(UNSURE[lang].slice(0, -1)), `${lang}: the README quotes the page`);
    }
  },
};
