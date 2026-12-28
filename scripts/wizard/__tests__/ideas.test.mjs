// T110 (#1241): "Not sure what to build?" — the website of the company goes into the message for the person's own AI and nowhere else.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { wiz, json, source } from './helpers.mjs';

const M = wiz('model'), ID = wiz('ideas'), R = wiz('render'), D = wiz('draft');
const cat = Object.fromEntries(LANGUAGES.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const cfg = json('wizard/config.json');
const screen = (web, lang = 'en', more) => R.render({ ...M.initialState('en'), lang, web, ...more }, cat[lang], cfg);
const hrefOf = (out, id) => decodeURIComponent(out.match(new RegExp(`<a class="ghost btn" href="([^"]+)"[^>]* id="advise-${id}"`))[1].replace(/&#39;/g, "'").split('?q=')[1]);

/** The few things of a page that `type` touches. */
function page() {
  const el = (attrs = {}) => ({ attrs, hidden: true, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } });
  const parts = { '#advise-claude': el(), '#advise-chatgpt': el(), '#f-web': el(), '#err-web': el() };
  return { parts, querySelector: (s) => parts[s] ?? null };
}

describe('the address', () => {
  test('a website is taken as people write it', () => {
    for (const [typed, web] of [['www.firma.cz', 'https://www.firma.cz'], [' Firma.cz ', 'https://firma.cz'], ['https://firma.cz/', 'https://firma.cz'], ['http://stara-firma.cz', 'http://stara-firma.cz'],
      ['firma.co.uk/o-nas/', 'https://firma.co.uk/o-nas/'], ['květiny.cz', 'https://xn--kvtiny-c5a.cz'], ['https://firma.cz/a?utm=1&jmeno=Jana#kontakt', 'https://firma.cz/a']]) assert.equal(ID.webOf(typed), web, typed);
  });
  test('what is no public website is not passed on', () => {
    for (const typed of ['', null, undefined, 'firma', 'moje firma.cz', 'localhost', 'http://localhost:3000', '192.168.1.10', '[::1]', '0x7f.1', 'intranet.local', 'sklad.firma.internal', 'router.home.arpa', 'firma.cz:8080', 'jana:heslo@firma.cz', 'jana@firma.cz',
      'javascript:alert(1)', 'ftp://firma.cz', 'data:text/html,x', '-firma.cz', 'firma..cz', `${'a'.repeat(201)}.cz`]) assert.equal(ID.webOf(typed), '', String(typed));
  });
});

describe('the message', () => {
  test('every language: the address stands in it once, the whole link is valid, the rules are there', () => {
    for (const l of LANGUAGES) {
      const text = cat[l]['build.advisor.webMessage'];
      assert.equal(text.split('{web}').length, 2, l);
      assert.ok(Array.from(text).length <= 1200, l);
      assert.ok(text.includes('300'), `${l}: as short as the description may be`);
      const out = screen('www.firma.cz', l);
      for (const id of ['claude', 'chatgpt']) assert.equal(hrefOf(out, id), text.replace('{web}', 'https://www.firma.cz'), `${l} ${id}`);
      for (const web of [`www.${'a'.repeat(60)}.cz/${'b'.repeat(ID.WEB_MAX - 77)}`, `firma.cz/${'日'.repeat(20)}`, `firma.cz/${'日'.repeat(150)}`, `firma.cz/${'%'.repeat(150)}`, `${'日'.repeat(15)}.cz/${'ř'.repeat(150)}`]) {
        const longest = ID.links(cfg, ID.message({ web }, (k) => cat[l][k]));
        assert.ok(ID.webOf(web) && longest.claude && longest.chatgpt, `${l}: ${web.slice(0, 20)}… still makes a link`);
      }
    }
  });
  test('a page with too long a name is left out, the website stays', () => {
    assert.equal(ID.webOf(`firma.cz/${'日'.repeat(150)}`), 'https://firma.cz');
    assert.equal(ID.webOf(`firma.cz/${'a'.repeat(180)}`), `https://firma.cz/${'a'.repeat(180)}`);
  });
  test('without an address, or with a wrong one, the questions stay as before', () => {
    for (const web of [undefined, '', 'firma']) assert.equal(hrefOf(screen(web), 'claude'), cat.en['build.advisor.message']);
  });
  test('the address is only text: a sign with a meaning for `replace` or the page changes nothing', () => {
    assert.equal(ID.webOf("firma.cz/$&'<b>"), 'https://firma.cz/$&\'%3Cb%3E');
    assert.equal(ID.message({ web: 'firma.cz/$&' }, () => 'A {web} B'), 'A https://firma.cz/$& B');
    assert.ok(screen('"><img src=x>').includes('value="&quot;&gt;&lt;img src=x&gt;"'));
  });
  test('copying by hand gives the same text', () => {
    const out = screen('firma.cz', 'cs', { briefNote: 'build.advisor.copyFail' });
    assert.ok(out.includes(`readonly rows="6">${R.esc(cat.cs['build.advisor.webMessage'].replace('{web}', 'https://firma.cz'))}</textarea>`));
  });
});

describe('the field', () => {
  test('typing changes the links at once; the complaint comes only after the person has finished and goes away by itself', () => {
    const p = page(), state = {}, tr = (k) => cat.cs[k];
    const type = (v, done = false) => ID.type(state, v, p, cfg, tr, done), err = p.parts['#err-web'], input = p.parts['#f-web'];
    type('fir'); assert.equal(err.hidden, true, 'nobody is told off in the middle of a word');
    assert.equal(p.parts['#advise-claude'].attrs.href, ID.links(cfg, cat.cs['build.advisor.message']).claude);
    type('fir', true); assert.deepEqual([err.hidden, input.attrs['aria-invalid'], input.attrs['aria-describedby']], [false, 'true', 'hint-web err-web']);
    type('firma.cz'); assert.deepEqual([err.hidden, input.attrs['aria-invalid'], input.attrs['aria-describedby']], [true, undefined, 'hint-web']);
    for (const k of ['claude', 'chatgpt']) assert.ok(decodeURIComponent(p.parts[`#advise-${k}`].attrs.href).includes('https://firma.cz'), k);
    type(''); assert.ok(!decodeURIComponent(p.parts['#advise-claude'].attrs.href).includes('firma.cz'));
    assert.doesNotThrow(() => ID.type(state, 'firma.cz', { querySelector: () => null }, cfg, tr, true), 'the help may be gone');
  });
  test('the page never keeps what belongs to the address before: not in a link, not in the text to copy', () => {
    const p = page(), state = {}, tr = (k) => cat.cs[k]; p.parts['#advisor-message'] = { value: 'old' };
    const type = (v, with_ = cfg) => ID.type(state, v, p, with_, tr, false), href = () => p.parts['#advise-claude'].attrs.href;
    type('stara.cz'); assert.ok(href().includes('stara.cz') && p.parts['#advisor-message'].value.includes('https://stara.cz'));
    type(`nova.cz/${'日'.repeat(150)}`); assert.ok(href().includes('nova.cz') && !href().includes('stara.cz') && p.parts['#advisor-message'].value.includes('https://nova.cz'));
    type('dalsi.cz', { claudeUrl: '', chatgptUrl: '' }); assert.equal(href(), undefined, 'no link rather than the one before');
  });
  test('a wrong address says so also after a repaint, a good one does not', () => {
    assert.match(screen('firma'), /aria-describedby="hint-web err-web" aria-invalid="true"[^]*id="err-web" role="status">This does not look/);
    assert.match(screen('firma.cz'), /aria-describedby="hint-web">[^]*id="err-web" role="status" hidden>/);
  });
  test('it stays in the page: not in the draft, not in a request, not in a storage', () => {
    const st = { ...M.initialState('en'), web: 'tajna-firma.cz' };
    const kept = [], area = { getItem: () => null, setItem: (k, v) => kept.push(v), removeItem() {} };
    D.save({ sessionStorage: area, localStorage: area }, st, 1, false);
    assert.ok(kept.length > 0);
    assert.doesNotMatch(kept.join(), /tajna-firma/);
    assert.doesNotMatch(source('js/ideas.js'), /fetch\(|Storage\b[^.]*\.|XMLHttpRequest|sendBeacon/);
    assert.doesNotMatch(source('js/api.js') + source('js/project.js'), /state\.web\b/);
  });
  test('loaded before the screen that uses it', () => { const idx = source('index.html'); assert.ok(idx.indexOf('js/ideas.js') > idx.indexOf('js/model.js') && idx.indexOf('js/ideas.js') < idx.indexOf('js/build.js')); });
});
