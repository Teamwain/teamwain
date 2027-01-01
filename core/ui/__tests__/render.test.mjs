// T10e (#259): the pure function render(status, lang) -> html, the catalogs of the page and the static files of ui/ (no build step, no CDN, no token, no purple).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, STRINGS, esc, safeUrl } from '../render.mjs';
import { UI_DIR, uiFiles } from '../stage.mjs';
import { sampleStatus } from './fixture.mjs';
import { qrSvg } from '../qr.mjs';

const read = (f) => readFileSync(join(UI_DIR, f), 'utf8');

test('render draws the three screens from the sample status.json (en)', () => {
  const html = render(sampleStatus(), 'en');
  for (const id of ['guide', 'checklist', 'now']) assert.match(html, new RegExp(`id="screen-${id}"`));
  assert.match(html, /1 of 3 done/);
  assert.match(html, /Paste one token/);
  assert.match(html, /Do it now/); // an undone item with a link
  assert.match(html, /href="https:\/\/github\.com\/acme\/demo\/settings\/secrets\/actions"/);
  assert.match(html, /Open your app/);
  assert.match(html, /href="https:\/\/acme\.github\.io\/demo\/"/);
  assert.match(html, /Task #12/);
  assert.match(html, /The AI is working on it\./);
  assert.match(html, /2026-12-13 17:30 UTC/);
  assert.match(html, /🤖/); assert.match(html, /🧠/); assert.match(html, /👤/); // who does what
  assert.match(html, /✅/); assert.match(html, /⬜/); assert.match(html, /⚠️/); assert.match(html, /⚪/);
});

test('render in Czech uses the Czech texts of the page and of the status', () => {
  const html = render(sampleStatus(), 'cs');
  assert.match(html, /Hotovo 1 z 3/);
  assert.match(html, /Vlož jeden token/);
  assert.match(html, /Udělat teď/);
  assert.match(html, /Otevřít svoji appku/);
  assert.match(html, /AI na tom pracuje\./);
  assert.match(html, /Bez toho může do main pushnout/); // the risk of the optional item
  assert.doesNotMatch(html, /Paste one token/);
});

test('the optional items are listed apart and never counted; an optional item that is not done is ⚪, not ⬜', () => {
  const html = render(sampleStatus(), 'en');
  const [counted, optional] = html.split('class="items optional"');
  assert.match(optional, /Protect the main branch/);
  assert.doesNotMatch(counted, /Protect the main branch/);
  assert.match(optional, /state-optional/);
});

test('a done item has no button; an unknown item is marked "check by hand", never a green tick', () => {
  const html = render(sampleStatus(), 'en');
  const done = html.split('<li class="card item').find((x) => x.includes('Create the labels'));
  assert.doesNotMatch(done, /class="btn"/);
  const unknown = html.split('<li class="card item').find((x) => x.includes('First task'));
  assert.match(unknown, /Check by hand/);
  assert.doesNotMatch(unknown, /✅/);
});

test('without a status (opened from a disk, or gh is not signed in) the guide is still there and the other screens say why', () => {
  const html = render(null, 'en');
  assert.match(html, /id="screen-guide"/);
  assert.match(html, /No status yet/);
  assert.match(render(null, 'en', { problem: 'gh' }), /gh auth login/);
  assert.doesNotMatch(html, /undefined|null/);
});

test('everything from status.json is escaped, a link is shown only as plain https', () => {
  const s = sampleStatus();
  s.items[1].text.en.what = '<img src=x onerror=alert(1)>';
  s.items[1].url = 'javascript:alert(1)';
  s.activity[0].url = 'https://user:pw@evil.example/x';
  s.app.url = 'http://insecure.example/';
  const html = render(s, 'en');
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x/);
  assert.doesNotMatch(html, /javascript:/);
  assert.doesNotMatch(html, /evil\.example/);
  assert.doesNotMatch(html, /insecure\.example/);
  assert.equal(esc('<&">\''), '&lt;&amp;&quot;&gt;&#39;');
  assert.equal(safeUrl('https://a.example/x?y=1'), 'https://a.example/x?y=1');
  assert.equal(safeUrl('http://a.example'), '');
});

test('the html has no inline style or script (the page runs under a CSP without unsafe-inline)', () => {
  for (const lang of ['en', 'cs']) {
    const html = render(sampleStatus(), lang);
    assert.doesNotMatch(html, /\sstyle=|<script|\son[a-z]+=/i);
  }
});

test('the catalogs of the page have the same keys in en and cs, and every text is filled', () => {
  assert.deepEqual(Object.keys(STRINGS.en).sort(), Object.keys(STRINGS.cs).sort());
  for (const l of ['en', 'cs']) for (const [k, v] of Object.entries(STRINGS[l])) assert.ok(typeof v === 'string' && v.length > 0, `${l}.${k}`);
  assert.notEqual(STRINGS.en['guide.intro'], STRINGS.cs['guide.intro']);
});

test('ui/ is static: no build step, no dependency, no CDN or foreign address, every file small', () => {
  const files = uiFiles();
  assert.deepEqual(files, ['app.css', 'demo-status.json', 'index.html', 'js/app.js', 'js/composer.js', 'js/connections.js', 'js/keep.js', 'js/render-desk.js', 'js/render.js', 'js/strings-connections.js', 'js/strings-desk.js', 'js/strings-pulpit.js', 'js/strings.js']);
  for (const f of files) {
    const text = read(f);
    assert.ok(text.split('\n').length <= 350, `${f} is over 350 lines`);
    if (f.endsWith('.json')) continue; // T20c (#483): the sample document of `?demo=1` is data (github.com links of a made-up project), not code
    assert.doesNotMatch(text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, ''), /https?:\/\/(?!localhost:3000)|@import/i, f); // comments may name an address; the code may not
  }
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.scripts, undefined);
  for (const f of ['index.html', 'js/render.js', 'js/app.js', 'js/composer.js']) assert.doesNotMatch(read(f), /src="https?:|import\s+.*from\s+['"]https?:|cdn\./i, f);
});

test('the page holds no token and makes one network call: fetch of status.json of its own origin, without credentials', () => {
  const code = uiFiles().filter((f) => f.endsWith('.js') || f.endsWith('.html')).map(read).join('\n');
  assert.doesNotMatch(code, /authorization|bearer|api[_-]?key|client_secret|GITHUB_TOKEN|gh[pousr]_[A-Za-z0-9]|XMLHttpRequest|WebSocket|sendBeacon|document\.cookie|eval\(|new Function/i);
  const fetches = [...code.matchAll(/fetch\(([^)]*)\)/g)].map((m) => m[1]);
  assert.equal(fetches.length, 1);
  assert.match(fetches[0], /^(?:DEMO \? 'demo-status\.json' : )?'status\.json', \{ cache: 'no-store', credentials: 'omit' \}$/); // T20c (#483): `?demo=1` reads the sample file of the same origin
  assert.match(read('index.html'), /connect-src 'self'/);
});

test('mobile first and offline: a viewport meta, classic scripts (no ES module: a disk blocks it), the look + one stylesheet', () => {
  const html = read('index.html');
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1"/);
  assert.doesNotMatch(html, /type="module"/);
  assert.deepEqual([...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]), ['brand/theme.css', 'brand/components.css', 'app.css']);
  assert.match(read('app.css'), /@media \(min-width: 861px\)/);
  assert.doesNotMatch(read('app.css'), /animation|transition/); // nothing moves, so nothing to switch off
});

test('T12b (#266): the Help screen has the undo card with ONE link (en + cs); no card for an older document; the page still sends nothing but the status.json', () => {
  for (const [lang, title] of [['en', 'Undo the last change'], ['cs', 'Vrátit poslední změnu']]) {
    const html = render(sampleStatus(), lang);
    const card = /<div class="card" id="undo">.*?<\/div><p class="muted">[^<]*<\/p><\/div>/s.exec(html)?.[0] ?? '';
    assert.ok(card.includes(title), lang);
    assert.deepEqual([...card.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['https://github.com/acme/demo/actions/workflows/undo.yml'], lang);
    assert.doesNotMatch(card, /<form|<input|onclick|token/i, lang);
  }
  const old = sampleStatus(); delete old.undo;
  assert.doesNotMatch(render(old, 'en'), /id="undo"/);
  const bad = { ...sampleStatus(), undo: { url: 'javascript:alert(1)' } };
  assert.doesNotMatch(render(bad, 'en'), /id="undo"|javascript:/);
  assert.equal([...read('js/render.js').matchAll(/fetch\(/g)].length, 0);
});

test('T19a (#391): the card "Waiting for your answers" shows links to the issues (3 languages); without `waiting` or with a bad link there is no card', () => {
  const st = { ...sampleStatus(), waiting: { items: [{ number: 7, url: 'https://github.com/acme/demo/issues/7' }, { number: 8, url: 'javascript:alert(1)' }] } };
  for (const [lang, heading, item] of [['en', 'Waiting for your answers', 'Open question in issue #7'], ['cs', 'Čeká na vaše odpovědi', 'Otevřená otázka v issue #7'], ['de', 'Wartet auf Ihre Antworten', 'Offene Frage in Issue #7']]) {
    const html = render(st, lang);
    assert.match(html, /id="waiting"/);
    assert.ok(html.includes(heading) && html.includes(item), lang);
    assert.match(html, /href="https:\/\/github\.com\/acme\/demo\/issues\/7"/);
    assert.ok(!html.includes('javascript:') && !html.includes('issue #8') && !html.includes('issue 8'), 'a bad link is dropped');
  }
  assert.doesNotMatch(render(sampleStatus(), 'en'), /id="waiting"/);
});

test('T48b (#546): the QR of the app is an image next to the link, with the sentence "scan it" in cs/en/de; a foreign SVG is never drawn', () => {
  const s = sampleStatus();
  s.app.qrSvg = qrSvg(s.app.url);
  for (const [lang, sentence] of [['en', 'Scan it with your phone.'], ['cs', 'Naskenujte telefonem.'], ['de', 'Scannen Sie ihn mit dem Handy.']]) {
    const html = render(s, lang);
    assert.match(html, /<img src="data:image\/svg\+xml,%3Csvg/);
    assert.ok(html.includes(sentence), lang);
    assert.ok(html.indexOf('class="btn"') < html.indexOf('class="qr"'), 'the QR is next to the link');
  }
  assert.doesNotMatch(render(sampleStatus(), 'en'), /class="qr"/); // an older status.json: link only
  s.app.qrSvg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>';
  assert.doesNotMatch(render(s, 'en'), /class="qr"|onload/);
});
