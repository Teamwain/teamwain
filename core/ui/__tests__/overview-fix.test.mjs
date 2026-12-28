// T86a (#777), review round 1: further changes show their checks, a failed check offers no approval, the repaint keeps the cursor, no numbers on the main screen, an older status.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import vm from 'node:vm';
import { render } from '../render.mjs';
import { UI_DIR } from '../stage.mjs';
import { sampleStatus, samplePulpit } from './fixture.mjs';

const KEEP = createRequire(import.meta.url)('../../../ui/js/keep.js');

const base = () => ({ ...sampleStatus(), items: [], activity: [], pulpit: { ...samplePulpit(), approvals: [] } });
const overview = (s, lang = 'cs') => { const h = render(s, lang); return h.slice(h.indexOf('id="screen-desk"'), h.indexOf('id="screen-ideas"')); };
const approval = (n, checks = { tests: 'ok', review: 'ok' }) => ({ ...samplePulpit().approvals[0], number: n, url: `https://github.com/acme/demo/pull/${n}`, checks });
const row = (h, n) => { const at = h.indexOf(`<li class="row" id="approval-${n}"`); assert.ok(at >= 0, `row ${n}`); return h.slice(at, h.indexOf('</li></ul>', h.indexOf('class="checks"', at)) + 5); };
const approveLink = (n) => new RegExp(`pull/${n}"[^>]*>Schválit na GitHubu`);
const lookLink = (n) => new RegExp(`class="button"[^>]*pull/${n}"[^>]*>Podívat se|pull/${n}"[^>]*>Podívat se`);

test('a second change with failed tests: its row says so, offers no approval and keeps the details', () => {
  const s = base();
  s.pulpit.approvals = [approval(13), approval(14, { tests: 'fail', review: 'ok' })];
  s.previews = [{ number: 14, url: 'https://acme.github.io/demo/preview/14/' }];
  const r = row(overview(s), 14);
  assert.match(r, /Některá kontrola neprošla\. Zatím neschvaluj/);
  assert.match(r, lookLink(14));
  assert.doesNotMatch(r, approveLink(14));
  for (const part of [/Náhled/, /Chci to jinak/, /id="note-14"/, /Pro IT/, /Testy: <strong>neprošlo/]) assert.match(r, part);
});

test('under a failure report every change is a row with the state of its checks', () => {
  const s = base();
  s.pulpit.failure = { number: 31, url: 'https://github.com/acme/demo/issues/31' };
  s.pulpit.approvals = [approval(13, { tests: 'fail', review: 'ok' }), approval(14, { tests: 'pending', review: 'unknown' }), approval(15)];
  const h = overview(s);
  assert.doesNotMatch(row(h, 13), approveLink(13));
  assert.match(row(h, 13), /neschvaluj/);
  assert.match(row(h, 14), /Testy: ještě běží · Druhý pohled \(recenze\): tady se neví/);
  assert.match(row(h, 14), approveLink(14));
  assert.match(row(h, 15), /Vyzkoušeno a zkontrolováno/);
});

test('the big card with a failed check has no orange button and no "Approve"', () => {
  const s = base();
  s.pulpit.approvals = [approval(13, { tests: 'fail', review: 'ok' })];
  const h = overview(s);
  assert.doesNotMatch(h, /button primary|Schválit na GitHubu|Vyzkoušeno/);
  assert.match(h, /class="button big"[^>]*>Podívat se/);
});

test('the big card says that a check still runs and is not orange until it ends', () => {
  const s = base();
  s.pulpit.approvals = [approval(13, { tests: 'pending', review: 'unknown' })];
  const card = (h) => h.slice(h.indexOf('id="approval-13"'), h.indexOf('<details', h.indexOf('id="approval-13"')));
  const running = card(overview(s));
  assert.match(running, /Testy: ještě běží · Druhý pohled \(recenze\): tady se neví/);
  assert.doesNotMatch(running, /button primary|Vyzkoušeno/);
  s.pulpit.approvals = [approval(13)];
  assert.match(card(overview(s)), /Vyzkoušeno a zkontrolováno[\s\S]*button primary/);
});

test('no number of a task or change on the main screen, outside "For IT"', () => {
  const s = base();
  s.activity = sampleStatus().activity;
  s.pulpit.approvals = [approval(13), approval(14)];
  s.waiting = { items: [{ number: 40, url: 'https://github.com/acme/demo/issues/40' }] };
  s.pulpit.rules = [{ number: 41, url: 'https://github.com/acme/demo/issues/41', text: samplePulpit().approvals[0].changes }];
  for (const lang of ['cs', 'en', 'de']) {
    const text = overview(s, lang).replace(/<details data-keep="it-\d+">[\s\S]*?<\/details>/g, '').replace(/<[^>]*>/g, ' ');
    assert.doesNotMatch(text, /#\s?\d|(č\.|Nr\.) ?\d/, lang);
  }
});

test('an older status.json without pulpit: the page does not say it could not read it; no sentence points "above"', () => {
  const old = sampleStatus();
  delete old.pulpit;
  assert.match(overview(old), /ze starší verze[\s\S]*Pomoc/);
  assert.doesNotMatch(overview(old), /nepřečetla/);
  for (const lang of ['cs', 'en', 'de']) assert.doesNotMatch(overview(null, lang), /výše|above|oben/);
});

/** Just enough of an element for keep.js: attributes and the three selector shapes it writes. */
function node(tag, attrs = {}, children = []) {
  const el = { tag, attrs, children, parentNode: null, open: false, getAttribute: (n) => attrs[n] ?? null };
  for (const c of children) c.parentNode = el;
  const all = () => el.children.flatMap((c) => [c, ...c.all()]);
  const matches = (n, sel) => {
    const [head, tail] = sel.split(' > ');
    if (tail) return n.tag === tail && n.parentNode !== null && matches(n.parentNode, head);
    const name = /^[a-z]*/.exec(head)[0];
    return (!name || n.tag === name) && [...head.matchAll(/\[([a-z-]+)(?:="([^"]*)")?\]/g)].every(([, a, v]) => (v === undefined ? a in n.attrs : n.attrs[a] === v));
  };
  return Object.assign(el, {
    all, querySelectorAll: (s) => all().filter((n) => matches(n, s)), querySelector: (s) => all().find((n) => matches(n, s)) ?? null,
    contains: (n) => all().includes(n), closest: () => { let n = el; while (n && n.attrs.class !== 'screen') n = n.parentNode; return n; },
    focus() { el.focused = true; }, setSelectionRange(a, b) { el.selectionStart = a; el.selectionEnd = b; },
  });
}
const page = () => node('main', {}, [node('section', { id: 'screen-desk', class: 'screen' }, [node('textarea', { id: 'idea-text' }), node('details', { 'data-keep': 'all' }, [node('summary')]), node('details', { 'data-keep': 'it-13' }, [node('summary')])])]);

test('a repaint keeps the cursor, the selection and the opened parts', () => {
  const before = page();
  const field = before.querySelector('[id="idea-text"]');
  Object.assign(field, { selectionStart: 3, selectionEnd: 7 });
  before.querySelector('details[data-keep="all"]').open = true;
  const after = page();
  KEEP.restore(after, KEEP.snapshot(before, { activeElement: field }));
  const next = after.querySelector('[id="idea-text"]');
  assert.deepEqual([next.focused, next.selectionStart, next.selectionEnd], [true, 3, 7]);
  assert.equal(after.querySelector('details[data-keep="all"]').open, true);
  assert.equal(after.querySelector('details[data-keep="it-13"]').open, false);
  const again = page();
  KEEP.restore(again, KEEP.snapshot(after, { activeElement: after.querySelector('details[data-keep="it-13"] > summary') }));
  assert.equal(again.querySelector('details[data-keep="it-13"] > summary').focused, true);
  assert.match(readFileSync(join(UI_DIR, 'js/app.js'), 'utf8'), /K\.snapshot\(screens, document\)[\s\S]*innerHTML[\s\S]*K\.restore\(screens, view\)/);
});

/** Runs app.js over stub elements; `replies` are the answers of status.json one after another. */
async function runApp(replies) {
  const stub = () => ({ innerHTML: '', hidden: false, classList: { toggle() {} }, addEventListener() {}, setAttribute() {}, removeAttribute() {}, getAttribute: () => 'false', querySelector: () => null, querySelectorAll: () => [], contains: () => false });
  const els = new Map();
  const document = { documentElement: {}, activeElement: null, getElementById: (id) => { if (id.startsWith('screen-')) return null; if (!els.has(id)) els.set(id, stub()); return els.get(id); } };
  const load = (file) => createRequire(import.meta.url)(join(UI_DIR, `js/${file}.js`));
  let poll;
  const window = { TeamwainRender: load('render'), TeamwainStrings: load('strings'), TeamwainComposer: load('composer'), TeamwainRenderDesk: load('render-desk'), TeamwainKeep: KEEP, TeamwainConnections: load('connections'),
    location: { protocol: 'http:', hash: '', search: '' }, localStorage: { getItem: () => null, setItem() {} }, addEventListener() {}, setInterval(f) { poll = f; },
    fetch: async () => { const r = replies.shift(); if (r instanceof Error) throw r; return { ok: !r.error, json: async () => r }; } };
  vm.runInNewContext(readFileSync(join(UI_DIR, 'js/app.js'), 'utf8'), { window, document, navigator: { language: 'cs' } });
  const tick = () => new Promise((r) => setImmediate(r));
  await tick();
  return { html: () => els.get('screens').innerHTML, poll: async () => { poll(); await tick(); } };
}

test('app.js: a first load without a status shows one message, the sentence about signing in', async () => {
  const app = await runApp([{ error: 'gh' }]);
  assert.match(app.html(), /gh auth login/);
  assert.equal(app.html().match(/Zatím žádný stav/g).length, 1);
  assert.doesNotMatch(app.html(), /nepřečetla/);
});

test('app.js: a failed load after a good one keeps the last status on the screen', async () => {
  const good = { ...base(), v: 1 };
  const app = await runApp([good, { error: 'gh' }, new Error('offline'), good]);
  await app.poll();
  assert.match(app.html(), /data-idea/);
  assert.match(app.html(), /<p class="problem" role="alert">[^<]*gh auth login/);
  assert.doesNotMatch(app.html(), /Zatím žádný stav/);
  await app.poll();
  assert.match(app.html(), /data-idea/);
  await app.poll();
  assert.doesNotMatch(app.html(), /gh auth login/);
});

test('the cursor returns to the same one of several links with one address', () => {
  const links = () => node('main', {}, [node('section', { id: 'screen-desk', class: 'screen' }, [node('a', { href: '#now' }), node('a', { href: '#now' })])]);
  const before = links();
  const after = links();
  KEEP.restore(after, KEEP.snapshot(before, { activeElement: before.querySelectorAll('a')[1] }));
  assert.deepEqual(after.querySelectorAll('a').map((a) => !!a.focused), [false, true]);
});

test('a change under a failure report is not "another" one, and a failed one does not ask for approval in "What is going on"', () => {
  const s = base();
  s.pulpit.failure = { number: 31, url: 'https://github.com/acme/demo/issues/31' };
  s.pulpit.approvals = [approval(13, { tests: 'fail', review: 'ok' })];
  s.activity = sampleStatus().activity;
  const h = overview(s);
  assert.doesNotMatch(h, /Další úprava|Čeká na tvoje schválení/);
  assert.match(h, /Některá kontrola neprošla – zatím neschvaluj\./);
  s.pulpit.approvals.push(approval(14));
  assert.match(row(overview(s), 14), /Další úprava je připravená/);
});
