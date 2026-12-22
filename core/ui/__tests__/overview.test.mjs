// T86a (#777): the overview in the new look - the empty project, 1 and 9 waiting things, no data for the parts of the app, the old #addresses, the menu, the colours and the files of the look.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render, STRINGS } from '../render.mjs';
import { BRAND_DIR, UI_DIR, copyUi, pageFiles } from '../stage.mjs';
import { validateStatus } from '../status.mjs';
import { startUi } from '../server.mjs';
import { sampleStatus, samplePulpit } from './fixture.mjs';

const DESK = createRequire(import.meta.url)('../../../ui/js/render-desk.js');
const read = (f) => readFileSync(join(UI_DIR, f), 'utf8');
const theme = readFileSync(join(BRAND_DIR, 'theme.css'), 'utf8');

const base = () => ({ ...sampleStatus(), items: [], activity: [], pulpit: { ...samplePulpit(), approvals: [] } });
const overview = (s, lang = 'cs') => { const h = render(s, lang); return h.slice(h.indexOf('id="screen-desk"'), h.indexOf('id="screen-ideas"')); };
const count = (h, re) => (h.match(re) ?? []).length;
const approval = (n) => ({ ...samplePulpit().approvals[0], number: n, url: `https://github.com/acme/demo/pull/${n}` });
const asks = (n) => Array.from({ length: n }, (_, i) => ({ number: 40 + i, url: `https://github.com/acme/demo/issues/${40 + i}` }));

test('an empty project: the name, a calm sentence, no card, no constellation, the idea button is the one orange button', () => {
  const s = base();
  assert.deepEqual(validateStatus(s), []);
  const h = overview(s);
  assert.match(h, /<h2>demo<\/h2><p class="lead">Teď tě nic nepotřebuje\./);
  assert.match(h, /Teď od tebe nic nepotřebujeme\./);
  assert.doesNotMatch(h, /main-card|class="row"|souhv|constellation/i);
  assert.equal(count(h, /button primary/g), 1);
  assert.match(h, /data-idea-go="idea-text"/);
});

test('the app button only when the address is known', () => {
  assert.match(overview(base()), /href="https:\/\/acme\.github\.io\/demo\/"[^>]*>Otevřít appku/);
  assert.doesNotMatch(overview({ ...base(), app: { url: null } }), /Otevřít appku/);
});

test('one thing waits: one big card with the GitHub wording and the sentence that the app stays as it is', () => {
  const s = base();
  s.pulpit.approvals = [{ ...approval(13), checks: { tests: 'ok', review: 'ok' } }];
  const h = overview(s);
  assert.equal(count(h, /main-card/g), 1);
  assert.equal(count(h, /button primary/g), 1);
  assert.match(h, /Vyzkoušeno a zkontrolováno/);
  assert.match(h, /Schválit na GitHubu/);
  assert.match(h, /Dokud to neschválíš, appka zůstává beze změny\./);
});

test('nine things wait: still one big card and one orange button, the other eight are rows', () => {
  const s = base();
  s.pulpit.approvals = [1, 2, 3, 4, 5].map(approval);
  s.waiting = { items: asks(4) };
  const h = overview(s);
  assert.equal(count(h, /main-card/g), 1);
  assert.equal(count(h, /class="row"/g), 8);
  assert.equal(count(h, /button primary/g), 1);
});

test('the list of what is going on shows five rows, the rest under "Show all"', () => {
  const s = base();
  s.activity = Array.from({ length: 8 }, (_, i) => ({ ...sampleStatus().activity[0], number: i + 1 }));
  const h = overview(s);
  assert.equal(count(h.slice(h.indexOf('id="happening"'), h.indexOf('<details data-keep="all"><summary>Zobrazit vše')), /class="act /g), 5);
  assert.equal(count(h, /class="act /g), 8);
});

test('the screen "Done" invents nothing: a sentence and the link to GitHub; an older document has no link', () => {
  const done = (s) => { const h = render(s, 'cs'); return h.slice(h.indexOf('id="screen-done"'), h.indexOf('id="screen-guide"')); };
  assert.match(done(base()), /zatím není[\s\S]*is%3Amerged/);
  const old = base(); delete old.pulpit.project;
  assert.deepEqual(validateStatus(old), []);
  assert.doesNotMatch(done(old), /<a /);
});

test('the schema of pulpit.project is closed', () => {
  for (const bad of [{ name: 'a b', doneUrl: 'https://github.com/a/b' }, { name: 'demo', doneUrl: 'https://evil.example/' }, { name: 'demo', doneUrl: 'https://github.com/a/b', title: 'x' }]) {
    const s = base(); s.pulpit.project = bad;
    assert.notDeepEqual(validateStatus(s), [], JSON.stringify(bad));
  }
});

test('old addresses: every former tab has its screen and a way to it from the menu', () => {
  const html = render(base(), 'en');
  for (const id of ['desk', 'guide', 'checklist', 'now', 'settings', 'secret', 'help', 'ideas', 'done']) assert.match(html, new RegExp(`id="screen-${id}"`), id);
  const part = (a, b) => html.slice(html.indexOf(`id="screen-${a}"`), b ? html.indexOf(`id="screen-${b}"`) : undefined);
  for (const to of ['checklist', 'now', 'secret']) assert.ok(part('settings', 'secret').includes(`href="#${to}"`), to);
  assert.ok(part('help').includes('href="#guide"'));
  const app = read('js/app.js');
  assert.match(app, /PARENT = \{ guide: 'help', checklist: 'settings', now: 'settings', secret: 'settings' \}/);
  const menu = [...read('index.html').matchAll(/id="tab-([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(menu, ['desk', 'ideas', 'done', 'settings', 'help']);
  for (const l of ['en', 'cs', 'de']) for (const id of menu) assert.ok(STRINGS[l][`tab.${id}`], `${l}.${id}`);
});

test('the idea goes to the form with the text of the person (form field or body), nothing else', () => {
  const form = 'https://github.com/a/b/issues/new?template=new-idea.yml';
  assert.equal(DESK.ideaHref(form, '  '), form);
  assert.equal(DESK.ideaHref(form, 'a & b'), `${form}&idea=a%20%26%20b`);
  assert.equal(DESK.ideaHref('https://github.com/a/b/issues/new?labels=x', 'č'), 'https://github.com/a/b/issues/new?labels=x&body=%C4%8D');
  assert.ok(DESK.ideaHref(form, 'x'.repeat(5000)).length < 1200);
});

test('a phone: the menu is under one button, long names wrap, targets are 44 px', () => {
  const css = read('app.css');
  assert.match(read('index.html'), /id="menu"[^>]*aria-expanded="false"/);
  assert.match(css, /\.side \{ display: none;/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(css, /min-height: var\(--tap\)/);
});

test('no colour is written by hand in ui/ and every variable is in the theme', () => {
  for (const f of ['app.css', 'index.html', 'js/render.js', 'js/render-desk.js', 'js/app.js']) {
    assert.doesNotMatch(read(f).replace(/var QR_SVG = .*$/m, '').replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(^|\s)\/\/.*$/gm, '$1'), /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})(?![\w-])|\b(?:rgb|hsl)a?\(/i, f);
  }
  for (const m of read('app.css').matchAll(/var\(--([a-z0-9-]+)/g)) assert.ok(theme.includes(`--${m[1]}:`), m[1]);
});

test('contrast of the pairs the page uses reaches 4.5:1 (field border 3:1) in both modes', () => {
  const vars = (block) => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
  const dark = vars(/\n:root \{[\s\S]*?\n\}/.exec(theme)[0]);
  const light = { ...dark, ...vars(/prefers-color-scheme: light\) \{[\s\S]*?\n\}/.exec(theme)[0]) };
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const t of [dark, light]) {
    for (const fg of ['text', 'muted', 'ok', 'warn', 'error']) for (const bg of ['bg', 'panel', 'card', 'raised']) assert.ok(ratio(t[fg], t[bg] ?? t.card) >= 4.5, `${fg} on ${bg}`);
    assert.ok(ratio(t['on-accent'], t.accent) >= 4.5, 'on-accent');
    for (const bg of ['bg', 'card']) assert.ok(ratio(t['field-line'], t[bg]) >= 3, `border on ${bg}`);
  }
});

test('the look is installed and served with the page: theme, fonts and mark under brand/', async () => {
  const dest = mkdtempSync(join(tmpdir(), 'brand-'));
  const names = copyUi(dest);
  const fonts = [...theme.matchAll(/url\((fonts\/[a-z0-9-]+\.woff2)\)/g)].map((m) => `brand/${m[1]}`);
  for (const f of ['brand/theme.css', 'brand/mark.svg', ...fonts]) assert.ok(names.includes(f) && existsSync(join(dest, f)), f);
  rmSync(dest, { recursive: true, force: true });
  assert.ok(pageFiles().length === names.length);
  const { server, port } = await startUi({ getStatus: async () => sampleStatus(), port: 0 });
  try {
    for (const f of ['brand/theme.css', fonts[0]]) assert.equal((await fetch(`http://127.0.0.1:${port}/${f}`)).status, 200, f);
    assert.equal((await fetch(`http://127.0.0.1:${port}/brand/nope`)).status, 404);
  } finally { server.close(); }
});
