// T156f (#1356): the e-mail to the administrators of a company: its name and colour, one or more pieces of news, nothing of an app becomes markup.
import assert from 'node:assert/strict';
import { APP, APP2, JANA, OWNER } from './internal-helpers.mjs';
import { change } from './office-base.mjs';
import { withApps } from './office-watch.mjs';

const WAIT = 'background:#fff4eb', CALM = 'background:#f5f8f9;border', LOGO = 'https://teamwain.app/img/mail-logo.png', ADMIN = 'https://admin.acme.example';
const KINDS = ['outage', 'changed', 'reverted', 'repaired', 'back'], URGENT = new Set(['outage', 'reverted']);
const SAID = {
  cs: { outage: 'přestala fungovat', changed: 'byla změněna a funguje', reverted: 'se vrátila k předchozí verzi', repaired: 'byla opravena', back: 'zase funguje', many: 'Co se stalo s vašimi appkami', open: 'Otevřít nástěnku', footer: 'Posílá nástěnka vaší firmy, běží na Teamwainu. Chodí jen správcům.', since: 'Nejde od', level: 'Důležitost: Kritická' },
  en: { outage: 'stopped working', changed: 'was changed and works', reverted: 'went back to the previous version', repaired: 'was repaired', back: 'works again', many: 'What happened with your apps', open: 'Open the company desk', footer: 'Sent by the desk of your company, it runs on Teamwain. Only administrators get it.', since: 'Not working since', level: 'Importance: Critical' },
  de: { outage: 'funktioniert nicht mehr', changed: 'wurde geändert und läuft', reverted: 'ging zur vorigen Version zurück', repaired: 'wurde repariert', back: 'funktioniert wieder', many: 'Was mit Ihren Apps passiert ist', open: 'Firmen-Startseite öffnen', footer: 'Gesendet von der Startseite Ihrer Firma, sie läuft auf Teamwain. Nur Administratoren erhalten sie.', since: 'Funktioniert nicht seit', level: 'Wichtigkeit: Kritisch' },
};
const set = (w, key, value) => w.db.sqlite.prepare("INSERT INTO settings (key, value, at, actor) VALUES (?, ?, 'x', 'setup') ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
/** Two watched apps that work, with nothing waiting to be sent; `w.news([...])` = what the administrator gets about these notices. */
async function ready(w, look = { name: 'Acme', accent: '#2f6f4e' }) {
  await withApps(w); w.coreEnv.ADMIN_URL = ADMIN; set(w, 'look', look);
  await change(w, `/app?id=${APP}`, { action: 'level', aud: APP, level: 'critical' }); await w.tick(10);
  w.db.sqlite.exec('DELETE FROM notices');
  w.news = async (list) => {
    w.mails.length = 0; w.db.sqlite.exec('DELETE FROM notices');
    for (const [kind, aud = APP, facts = {}] of list) w.db.sqlite.prepare('INSERT INTO notices (at, aud, kind, facts, urgent) VALUES (?, ?, ?, ?, 1)').run(new Date(w.clock).toISOString(), aud, kind, JSON.stringify(facts));
    await w.tick(); assert.equal(w.mails.length, 1); return w.mails[0];
  };
  return w;
}
const heading = (html) => /<h1[^>]*>([^<]*)<\/h1>/.exec(html)[1];
/** The big button: its background and its letters; null = no button. */
const button = (html) => { const m = /border:1px solid (#\w{6});background:(#\w{6});"><a href="([^"]*)" style="[^"]*?;color:(#\w{6});/.exec(html); return m && { edge: m[1], background: m[2], url: m[3], color: m[4] }; };
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

export const MAIL_SCENARIOS = {
  'mail: each piece of news in every language has the name of the company, the app, what happened and one button; orange only when somebody has to look': async (w) => {
    await ready(w);
    for (const [lang, said] of Object.entries(SAID)) {
      set(w, 'lang', lang);
      for (const kind of KINDS) {
        const m = await w.news([[kind, APP, kind === 'back' ? { minutes: 7 } : {}]]), what = `${lang} ${kind}`;
        assert.deepEqual([m.to, m.from, m.subject, heading(m.html)], [OWNER, 'office@acme.example', `Faktury ${said[kind]}`, `Faktury ${said[kind]}`], what);
        assert.ok(m.html.includes(`<html lang="${lang}">`) && m.html.includes('>Acme</td>'), what);
        for (const part of ['Acme', `Faktury ${said[kind]}`, said.level, `${said.open}: ${ADMIN}`, said.footer]) assert.ok(m.text.includes(part), `${what}: ${part}`);
        assert.ok(m.html.includes(said.footer) && m.html.includes(`>${said.open}</a>`), what);
        assert.deepEqual([m.html.includes(WAIT), m.html.includes(CALM), button(m.html).background], URGENT.has(kind) ? [true, false, '#2f6f4e'] : [false, true, '#ffffff'], what);
        assert.doesNotMatch(m.html, /<img|undefined|\{\w+\}/, what);
        assert.ok(!m.text.includes(said.since), `${what}: the app works, so there is no "since"`);
        for (const person of [JANA, OWNER]) assert.ok(!(m.html + m.text).includes(person), what);
      }
      const mix = await w.news([['changed', APP2], ['back', APP, { minutes: 7 }], ['repaired', APP2], ['reverted', APP2], ['outage', APP]]);
      assert.deepEqual([mix.subject, heading(mix.html), button(mix.html).background], [`Faktury ${said.outage}`, said.many, '#2f6f4e'], lang);
      const order = [`Faktury ${said.back}`, `Faktury ${said.outage}`, `Sklad ${said.changed}`, `Sklad ${said.repaired}`, `Sklad ${said.reverted}`].map((s) => mix.text.indexOf(s));
      assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)), `${lang}: ${order}`);
      assert.deepEqual([mix.html.split(WAIT).length - 1, mix.html.split(CALM).length - 1], [2, 3], lang);
    }
  },
  'mail: since when an app does not work is said while it is true': async (w) => {
    await ready(w); w.apps['faktury.acme.workers.dev'] = 'down'; await w.tick(10);
    assert.equal(w.mails.length, 1);
    assert.match(w.mails[0].text, /^Acme\n\nFaktury přestala fungovat\n\nNefunguje\nZkusili jsme to dvakrát po sobě\.[^\n]*\n\nNejde od: 28\. 12\. 2026,? 10:20\nDůležitost: Kritická\n\nOtevřít nástěnku: /);
  },
  'mail: a name of an app or of the company is only text, on one line': async (w) => {
    const evil = '<b>"Fa\r\nBcc: x@evil.example\u2028\'&'; await ready(w, { name: '<i>"Ac\nme', accent: '#2f6f4e' });
    w.db.sqlite.prepare('UPDATE apps SET name = ? WHERE aud = ?').run(evil, APP);
    for (const list of [[['outage']], [['outage'], ['changed', APP2]]]) {
      const m = await w.news(list);
      assert.ok(!/[\r\n]/.test(m.subject) && m.subject.length <= 120);
      assert.doesNotMatch(m.html, /<b>|<i>|"Fa|"Ac/);
      assert.ok(m.html.includes('&#60;b&#62;&#34;Fa Bcc: x@evil.example &#39;&#38;') && m.html.includes('&#60;i&#62;&#34;Ac me'));
      assert.doesNotMatch(m.text, /^Bcc|^me|\u2028/m);
    }
    w.db.sqlite.prepare('UPDATE apps SET name = ? WHERE aud = ?').run('x'.repeat(200), APP);
    assert.equal((await w.news([['outage']])).subject.length, 120);
  },
  'mail: the button can be read on every colour; a white one is an ordinary one with an edge, a wrong one is not used': async (w) => {
    await ready(w);
    for (const [accent, background] of [['#ffd400', '#ffd400'], ['#0b2236', '#0b2236'], ['#2f6f4e', '#2f6f4e'], ['#ffffff', '#ffffff'], ['#ffffc0', '#ffffff'], ['red;}', '#ff7a1a'], [undefined, '#ff7a1a'], [7, '#ff7a1a']]) {
      set(w, 'look', { name: 'Acme', accent }); const b = button((await w.news([['outage']])).html);
      assert.equal(b.background, background, String(accent)); assert.ok(ratio(b.color, b.background) >= 4.5, `${accent}: letters`);
      if (background === '#ffffff') assert.ok(ratio(b.edge, '#ffffff') >= 3, `${accent}: an edge`);
    }
  },
  'mail: without a name of the company it is from Teamwain; without an address there is no button and it is still sent': async (w) => {
    await ready(w, {});
    const m = await w.news([['outage']]);
    assert.deepEqual(m.html.match(/<img\b[^>]*?src="[^"]*"/g), [`<img src="${LOGO}"`]); assert.equal(button(m.html).background, '#ff7a1a');
    for (const url of ['', undefined, 'SET_ADMIN_URL', 'http://admin.example', 'javascript:alert(1)']) { w.coreEnv.ADMIN_URL = url; const sent = await w.news([['outage']]); assert.equal(button(sent.html), null, String(url)); assert.match(sent.text, /Faktury přestala fungovat/); }
  },
  'mail: what other parts say has the same look; orange only for a lost source of data and a copy that did not work': async (w) => {
    await ready(w);
    const lost = await w.news([['source-lost', null, { name: 'Ceny\n.xlsx' }]]);
    assert.deepEqual([heading(lost.html), lost.html.includes(WAIT), button(lost.html).background], ['Appka ztratila zdroj dat', true, '#2f6f4e']);
    assert.match(lost.text, /„Ceny \.xlsx“ nejde přečíst/); assert.ok(!lost.text.includes('Důležitost'), 'no app, no importance');
    const copies = await w.news([['backup-failed']]); assert.equal(heading(copies.html), 'Faktury: záloha se nepovedla');
    for (const m of [copies, await w.news([['backup-stale', null]])]) assert.deepEqual([m.html.includes(WAIT), button(m.html).background], [true, '#2f6f4e'], m.subject);
    const full = await w.news([['ai-full']]); assert.equal(heading(full.html), 'Faktury: appka vyčerpala měsíční limit AI');
    for (const m of [full, await w.news([['data-back']]), await w.news([['source-back', null, { name: 'Ceny' }]])]) assert.deepEqual([m.html.includes(WAIT), button(m.html).background], [false, '#ffffff'], m.subject);
  },
  'mail: what is over calls nobody: the strips are calm and the subject says how it is now': async (w) => {
    await ready(w); const orange = (m) => [m.html.split(WAIT).length - 1, button(m.html).background];
    for (const [lang, said] of Object.entries(SAID)) {
      set(w, 'lang', lang);
      for (const bad of URGENT) for (const good of ['back', 'repaired', 'changed']) {
        const m = await w.news([[bad], [good, APP, { minutes: 7 }]]), what = `${lang} ${bad} ${good}`, now = `Faktury ${said[good]}`;
        assert.deepEqual([m.subject, heading(m.html), ...orange(m)], [now, now, 0, '#ffffff'], what);
        assert.ok(m.text.indexOf(`Faktury ${said[bad]}`) > 0 && m.text.lastIndexOf(now) > m.text.indexOf(`Faktury ${said[bad]}`), `${what}: in the order it happened`);
        const again = await w.news([[bad], [good, APP, { minutes: 7 }], ['outage']]);
        assert.deepEqual([again.subject, ...orange(again)], [`Faktury ${said.outage}`, 1, '#2f6f4e'], `${what}: and it is down again`);
      }
      const two = await w.news([['outage'], ['back', APP, { minutes: 7 }], ['changed', APP2], ['outage', APP2]]);
      assert.deepEqual([two.subject, heading(two.html), ...orange(two)], [`Sklad ${said.outage}`, said.many, 1, '#2f6f4e'], `${lang}: the one that is down`);
      assert.ok(two.html.includes(`opacity:0;">Sklad ${said.outage}</div>`), `${lang}: the first sentence too`);
      const order = [`Sklad ${said.changed}`, `Sklad ${said.outage}`, `Faktury ${said.outage}`, `Faktury ${said.back}`].map((s) => two.text.indexOf(s));
      assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)), `${lang}: ${order}`);
    }
    assert.deepEqual(orange(await w.news([['outage'], ['back', APP2, { minutes: 7 }]])), [1, '#2f6f4e'], 'another app that works again helps nobody');
    const still = await w.news([['outage'], ['data-back']]); assert.deepEqual([still.subject, ...orange(still)], ['Faktury funktioniert nicht mehr', 1, '#2f6f4e'], 'nor does another piece of news about the same app');
    assert.deepEqual(orange(await w.news([['backup-failed'], ['back', APP, { minutes: 7 }]])), [1, '#2f6f4e'], 'an app that works has no copy by that');
    const source = (kind, id) => [kind, null, { name: 'Ceny', id }];
    set(w, 'lang', 'cs'); const found = await w.news([source('source-lost', 1), source('source-back', 1)]);
    assert.deepEqual([found.subject, ...orange(found)], [(await w.news([source('source-back', 1)])).subject, 0, '#ffffff']);
    assert.deepEqual(orange(await w.news([source('source-lost', 1), source('source-back', 2)])), [1, '#2f6f4e'], 'another source of the same name');
  },
  'mail: the subject is the most serious news: what does not work, then an older version, then the rest; when nothing waits, that it works again': async (w) => {
    await ready(w); const lost = ['source-lost', null, { name: 'Ceny', id: 1 }], back = ['back', APP, { minutes: 7 }];
    const first = (m) => /opacity:0;">([^<]*)<\/div>/.exec(m.html)[1];
    for (const [lang, said] of Object.entries(SAID)) {
      set(w, 'lang', lang); const down = `Faktury ${said.outage}`, older = `Sklad ${said.reverted}`;
      for (const other of [['backup-failed', APP2], ['reverted', APP2], ['backup-stale', null], lost]) for (const list of [[other, ['outage']], [['outage'], other]]) {
        const m = await w.news(list), what = `${lang}: ${list.map(([kind]) => kind)}`;
        assert.deepEqual([m.subject, first(m), heading(m.html), m.html.split(WAIT).length - 1], [down, down, said.many, 2], what);
        assert.equal(m.text.split('\n\n')[2].split('\n')[0], down, `${what}: its strip is the first`);
      }
      for (const other of [['backup-failed'], ['backup-stale', null], lost]) for (const list of [[other, ['reverted', APP2]], [['reverted', APP2], other]]) assert.equal((await w.news(list)).subject, older, `${lang}: ${list.map(([kind]) => kind)}`);
      const one = await w.news([['outage'], ['backup-failed']]);
      assert.deepEqual([one.subject, heading(one.html)], [down, down], `${lang}: a later copy of the same app hides no outage`);
      assert.ok(one.text.lastIndexOf(down) < one.text.indexOf('Faktury: '), `${lang}: inside one app the order stays`);
      const calm = await w.news([['outage'], back, ['ai-near']]);
      assert.deepEqual([calm.subject, heading(calm.html), button(calm.html).background], [`Faktury ${said.back}`, `Faktury ${said.back}`, '#ffffff'], `${lang}: calm news hides no recovery`);
      assert.equal((await w.news([['outage'], ['outage', APP2]])).subject, `Sklad ${said.outage}`, `${lang}: the newest of two that are down`);
      assert.equal((await w.news([['changed'], ['back', APP2, { minutes: 7 }], ['ai-near']])).subject, `Sklad ${said.back}`, `${lang}: the last recovery`);
    }
    set(w, 'lang', 'cs'); w.db.sqlite.prepare('UPDATE apps SET name = ? WHERE aud = ?').run('Sklad č. 2', APP2);
    assert.equal((await w.news([['outage', APP2]])).subject, 'Sklad č. 2 přestala fungovat', 'the name is whole');
  },
  'mail: an outage that ended before the message could go is one calm message, once': async (w) => {
    await ready(w); const host = 'faktury.acme.workers.dev'; w.mailDown = true; w.apps[host] = 'down'; await w.tick(15);
    w.apps[host] = { ok: true, version: 'v1' }; await w.tick(10); assert.equal(w.mails.length, 0);
    w.mailDown = false; await w.tick(30);
    assert.deepEqual(w.mails.map((m) => [m.subject, m.html.includes(WAIT), button(m.html).background]), [['Faktury zase funguje', false, '#ffffff']]);
    assert.match(w.mails[0].text, /^Acme\n\nFaktury zase funguje\n\nFaktury přestala fungovat\n[^]*\n\nFaktury zase funguje\nNefungovala \d+ min\./);
  },
};
