// T193 (#1399): "you already have something like that" - a wish is compared with the apps the person sees anyway, before it is saved. OFFLINE, invented people and apps.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP, APP2, JANA, OWNER } from './internal-helpers.mjs';
import { change, withDesk } from './office-base.mjs';

const HOLIDAYS = '1'.repeat(64), HEADING = 'Similar apps you already have', HTML = '<b>holiday</b> "requests" & \'more\'\r\n<script>x</script>';
const load = (w) => import(`file://${join(w.starters, 'web-internal-people/src/office/alike.mjs')}`);
const names = (list) => list.map((a) => a.name);
const wish = async (w, text, more = {}, options) => { const res = await w.desk('/missing', { action: 'wish', text, ...more }, options); return { status: res.status, to: res.headers.get('Location'), html: await res.text() }; };
const wishes = (w) => w.db.rows('SELECT text FROM messages ORDER BY id').map((m) => m.text);
const offer = (w, aud, on = 1) => w.db.sqlite.prepare('INSERT INTO owners (aud, owner, offered) VALUES (?1, ?2, ?3) ON CONFLICT (aud) DO UPDATE SET offered = ?3').run(aud, OWNER, on);
/** Jana may enter Faktury; Holidays is offered to her, Sklad is not. */
const start = async (w) => {
  await withDesk(w);
  await w.admin({ action: 'add-app', aud: HOLIDAYS, name: 'Holidays' });
  await change(w, `/app?id=${APP}`, { action: 'card', aud: APP, about: 'Invoices for customers', url: 'https://faktury.example/', repo: '' });
  await change(w, `/app?id=${HOLIDAYS}`, { action: 'card', aud: HOLIDAYS, about: 'Requests for days off', url: 'https://holidays.example/', repo: '' });
  await change(w, `/app?id=${APP2}`, { action: 'card', aud: APP2, about: 'Screws and boards', url: 'https://stock.example/', repo: '' });
  offer(w, HOLIDAYS);
  return w;
};

export const ALIKE_SCENARIOS = {
  'alike: other forms of a word are found, other words and words that say nothing are not': async (w) => {
    const { ALIKE_MAX, alike, sameWord, wordsOf } = await load(w), find = (text, ...apps) => names(alike(text, apps.map((a) => (typeof a === 'string' ? { name: a } : a))));
    assert.deepEqual(wordsOf('Žádost o DOVOLENOU, žádost 2026 <b>'), ['zadost', 'dovolenou']);
    assert.deepEqual(find('Evidence dovolených', 'Dovolené', 'Evidence faktur'), ['Dovolené']);
    assert.deepEqual(find('sklad šroubů', 'Skladatelé'), []);
    assert.deepEqual(find('Kolik je na skladu', 'Sklad'), ['Sklad']);
    assert.deepEqual(find('Chtěl bych appku pro firmu, přehled a evidenci', 'Přehled pro firmu', 'Appka'), []);
    for (const [a, b] of [['auta', 'auto'], ['faktury', 'fakturace'], ['orders', 'order'], ['rechnung', 'rechnungen'], ['urlaub', 'urlaubsantrag']]) assert.ok(sameWord(a, b) && sameWord(b, a), `${a} ${b}`);
    for (const [a, b] of [['plan', 'plat'], ['prodej', 'produkt'], ['karta', 'karton'], ['prace', 'pracka'], ['sklad', 'skladatele'], ['au', 'au']]) assert.ok(!sameWord(a, b) && !sameWord(b, a), `${a} ${b}`);
    assert.deepEqual(find('Werkzeugausgabe', 'Werkzeugausgabe'), ['Werkzeugausgabe'], 'a word that only begins like a common one says something');
    assert.deepEqual(find('note', 'Note'), ['Note'], 'a short common word has no other forms');
    assert.equal(ALIKE_MAX, 3);
    assert.deepEqual(find('objednávky obědů', { name: 'Kuchyně', about: 'objednávky' }, 'Obědy', { name: 'Jídelna', about: 'obědy a objednávky' }, 'Objednávky obědů', 'Objednávka materiálu'), ['Objednávky obědů', 'Obědy', 'Jídelna'], 'at most three, the most common words first');
    for (const odd of ['', null, undefined, '🙂 !!', '1 2 3']) assert.deepEqual(find(odd, 'Sklad', { name: '', about: null }), []);
    const long = Array.from({ length: 900 }, (_, i) => `sk${String.fromCharCode(97 + (i % 26))}${i}`).join(' '), many = Array.from({ length: 400 }, (_, i) => ({ name: `App ${i}`, about: 'skladba skaly skoby skupiny skutry sklepy' })), before = performance.now();
    alike(long, many); assert.ok(performance.now() - before < 1000, 'a long wish in a big company');
  },
  'alike: before a wish is saved the person sees similar apps, asks for one or sends the wish': async (w) => {
    await start(w);
    const first = await wish(w, 'Something for holidays and invoices');
    assert.equal(first.status, 200); assert.ok(first.html.includes(HEADING)); assert.deepEqual(wishes(w), [], 'nothing is saved yet');
    assert.match(first.html, /<strong>Faktury<\/strong><span>Invoices for customers · You may enter it already<\/span><\/div><a class="btn" href="https:\/\/faktury\.example\/">Open<\/a>/);
    assert.match(first.html, new RegExp(`<strong>Holidays</strong><span>Requests for days off</span></div><form[^>]*><input type="hidden" name="action" value="ask"><input type="hidden" name="aud" value="${HOLIDAYS}">`));
    assert.ok(!first.html.includes('https://holidays.example/'), 'no address of an app they may not enter');
    const sure = await wish(w, 'Something for holidays and invoices', { sure: 'yes' });
    assert.deepEqual([sure.status, sure.to, wishes(w)], [303, '/?sent', ['Something for holidays and invoices']]);
    const asked = await wish(w, 'Something for holidays', { action: 'ask', aud: HOLIDAYS });
    assert.deepEqual([asked.status, asked.to], [303, '/']); assert.deepEqual(w.db.rows('SELECT aud, email, state FROM requests'), [{ aud: HOLIDAYS, email: JANA, state: 'asked' }]);
    const again = await wish(w, 'Holidays'); assert.match(again.html, /Requests for days off · Waits for a decision/); assert.ok(!again.html.includes('value="ask"'), 'it is asked for already');
    w.db.sqlite.exec("UPDATE requests SET state = 'refused'"); const refused = await wish(w, 'Holidays'); assert.match(refused.html, /You were not let in this time/); assert.ok(!refused.html.includes('value="ask"'));
    const none = await wish(w, 'A calendar of birthdays'); assert.deepEqual([none.status, none.to, wishes(w).length], [303, '/?sent', 2], 'nothing alike: saved at once as before');
    const report = await w.desk('/problem', { action: 'problem', aud: APP, text: 'Invoices do not open' }); assert.equal(report.status, 303, 'a report of a fault is never held up');
    for (const [lang, title, send] of [['cs', 'Podobné appky u vás', 'Nic z toho, poslat přání'], ['de', 'Ähnliche Apps bei Ihnen', 'Nichts davon, Wunsch senden']]) { const { html } = await wish(w, 'Invoices', {}, { lang }); assert.ok(html.includes(title) && html.includes(send), lang); }
  },
  'alike: an app the person must not know about changes nothing, not a single letter': async (w) => {
    await start(w);
    const said = async (text) => { const { status, to, html } = await wish(w, text); w.db.sqlite.exec('DELETE FROM messages'); return [status, to, html]; };
    const hidden = async (text, why) => { const now = await said(text); w.db.sqlite.exec('SAVEPOINT s; PRAGMA defer_foreign_keys = ON'); w.db.sqlite.prepare('DELETE FROM apps WHERE aud = ?').run(APP2); const without = await said(text); w.db.sqlite.exec('ROLLBACK TO s; RELEASE s'); assert.deepEqual(now, without, why); assert.ok(!now[2].includes('<strong>Sklad') && !now[2].includes(APP2), why); };
    for (const text of ['Sklad', 'Screws and boards', 'Sklad, holidays, invoices']) {
      await hidden(text, 'not offered');
      w.db.sqlite.prepare('UPDATE cards SET sensitive = 1 WHERE aud = ?').run(APP2); await hidden(text, 'sensitive'); w.db.sqlite.exec('UPDATE cards SET sensitive = 0');
      offer(w, APP2); w.db.sqlite.prepare("UPDATE cards SET state = 'stopped' WHERE aud = ?").run(APP2); await hidden(text, 'offered but stopped');
      w.db.sqlite.prepare("UPDATE cards SET state = 'running' WHERE aud = ?").run(APP2); assert.match((await said(text))[2], /<strong>Sklad<\/strong>/, 'and once it is offered, it is found'); offer(w, APP2, 0);
    }
    const guess = await wish(w, 'Sklad', { action: 'ask', aud: APP2 }), nowhere = await wish(w, 'Sklad', { action: 'ask', aud: '9'.repeat(64) });
    assert.deepEqual([guess.status, guess.html], [400, nowhere.html], 'a guessed number says nothing'); assert.deepEqual(w.db.rows('SELECT * FROM requests'), []);
    assert.ok(!(await wish(w, 'A desk for me')).html.includes(HEADING), 'nor the desk itself');
  },
  'alike: a wish is only text and is never lost': async (w) => {
    await start(w);
    const { html } = await wish(w, HTML), kept = 'value="&lt;b&gt;holiday&lt;/b&gt; &quot;requests&quot; &amp; &#39;more&#39;\r\n&lt;script&gt;x&lt;/script&gt;"';
    assert.ok(html.includes(HEADING) && !html.includes('<script') && !html.includes('<b>')); assert.equal(html.split(kept).length, 3, 'both with the question and with the wish');
    await wish(w, HTML, { sure: 'yes' }); assert.deepEqual(wishes(w), [HTML]); w.db.sqlite.exec('DELETE FROM messages');
    const long = `holidays ${'x'.repeat(3991)}`; assert.equal(long.length, 4000);
    for (const more of [{}, { sure: 'yes' }]) { const res = await wish(w, long, more); assert.equal(res.status, 400); assert.ok(res.html.includes(`>${long}</textarea>`), 'too long: it stays written'); assert.ok(!res.html.includes(HEADING)); }
    const full = `holidays ${'x'.repeat(1991)}`; assert.ok((await wish(w, full)).html.includes(`value="${full}"`), 'the longest one goes along whole');
    w.db.sqlite.prepare(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10) INSERT INTO history (at, actor, action, app) SELECT ?, ?, 'ask-access', 'x' FROM n`).run(new Date(w.clock - 60_000).toISOString(), JANA);
    const limit = await wish(w, HTML, { action: 'ask', aud: HOLIDAYS }); assert.equal(limit.status, 400); assert.match(limit.html, /role="alert">You may ask to be let in 10 times/); assert.ok(limit.html.includes(kept) && limit.html.includes('None of these, send the wish'));
    offer(w, HOLIDAYS, 0); const gone = await wish(w, HTML, { action: 'ask', aud: HOLIDAYS }); assert.equal(gone.status, 400); assert.ok(gone.html.includes(kept.slice(7, -1)) && gone.html.includes('<textarea'), 'the app is offered no more: back to the wish');
    offer(w, HOLIDAYS); assert.deepEqual(wishes(w), []);
    const real = w.db.prepare; w.db.prepare = (sql) => { if (/FROM apps a LEFT JOIN cards c/.test(sql) && /requests r/.test(sql)) throw new Error('secret'); return real(sql); };
    const broken = await wish(w, 'holidays'); w.db.prepare = real;
    assert.deepEqual([broken.status, broken.to, wishes(w)], [303, '/?sent', ['holidays']], 'the search failed: the wish is saved'); assert.ok(w.logs.some((l) => l.includes('alike-failed')) && !w.logs.some((l) => l.includes('secret') || l.includes('holidays')));
  },
};
