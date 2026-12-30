// T156e (#1355): the one template of every e-mail. Its values are the ones of brand/theme.css, nothing foreign becomes markup, and the text says everything the HTML does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mailLayout, MAIL } from '../layout.mjs';

const root = /\n:root \{([\s\S]*?)\n\}/.exec(readFileSync(new URL('../../../brand/theme.css', import.meta.url), 'utf8'))[1];
const theme = (name) => new RegExp(`--${name}:\\s*([^;]+);`).exec(root)?.[1];
const px = (name) => Number(/^(\d+)px$/.exec(theme(name))?.[1]);

const LOGO = 'https://teamwain.app/img/mail-logo.png';
const mail = (more = {}) => mailLayout({
  lang: 'en', subject: 'Subject', preheader: 'Before', heading: 'Heading', logo: LOGO, footer: ['Company line'], links: [{ label: 'Privacy', url: 'https://x.test/privacy' }], note: 'A note',
  blocks: [
    { type: 'text', text: 'A paragraph' }, { type: 'state', kind: 'warn', wait: true, text: 'Waits for you', note: 'The reason' },
    { type: 'numbers', items: [1, 2, 3, 4].map((n) => ({ value: n * 11, label: `number ${n}` })) }, { type: 'rows', items: [{ label: 'Row', value: 'its value' }] },
  ],
  cta: { label: 'Open', url: 'https://x.test/open?a=1&b=2' }, ...more,
});
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** Background and letters of the button. */
const button = (html) => { const m = /background:(#\w{6});"><a href="[^"]*" style="[^"]*?;color:(#\w{6});/.exec(html); return { background: m[1], color: m[2] }; };

test('every value is the one of the theme, one by one', () => {
  const COLOURS = { page: 'panel', card: 'card', line: 'line', fieldLine: 'field-line', text: 'text', muted: 'muted', accent: 'accent', onAccent: 'on-accent', link: 'link', night: 'sky-high', waitBg: 'wait-bg', waitLine: 'wait-line', ok: 'ok', warn: 'warn', error: 'error' };
  for (const [key, name] of Object.entries(COLOURS)) assert.equal(MAIL[key], theme(name), `${key} = --${name}`);
  const SIZES = { title: 'size-question', lead: 'size-input', body: 'size-read', small: 'size-small' };
  assert.deepEqual(Object.keys(MAIL.size), Object.keys(SIZES));
  for (const [key, name] of Object.entries(SIZES)) assert.equal(MAIL.size[key], px(name), `size.${key} = --${name}`);
  assert.deepEqual(MAIL.radius, { control: px('radius-control'), card: px('radius-card') });
  assert.deepEqual([MAIL.control, MAIL.width], [px('control-big'), px('width-form')]);
  assert.ok(MAIL.font.startsWith(theme('font-text').split(',')[0]));
  assert.deepEqual(Object.keys(MAIL).sort(), [...Object.keys(COLOURS), 'font', 'size', 'radius', 'control', 'width'].sort(), 'a new value needs its line here');
  const known = new Set(Object.values(MAIL).filter((v) => /^#/.test(v)));
  for (const [hex] of mail().html.matchAll(/#[0-9a-f]{6}\b/gi)) assert.ok(known.has(hex), `${hex} is written by hand`);
});

test('a foreign text never becomes markup, wherever it stands', () => {
  const evil = '"><script>x</script>\'&';
  const { html } = mail({
    lang: evil, subject: evil, preheader: evil, heading: evil, note: evil, footer: [evil], links: [{ label: evil, url: 'https://x.test/"><script>' }], cta: { label: evil, url: 'https://x.test/"><script>' }, company: { name: evil, accent: evil },
    blocks: [{ type: 'text', text: evil }, { type: 'state', kind: 'ok', text: evil, note: evil }, { type: 'numbers', items: [{ value: evil, label: evil }] }, { type: 'rows', items: [{ label: evil, value: evil }] }],
  });
  assert.doesNotMatch(html, /<script/);
  assert.equal(html.split('&#60;script&#62;').length - 1, 18, 'every one of them is there, as text');
});

test('only an https address: the button, a link, the logo', () => {
  for (const url of ['http://x.test/', 'javascript:alert(1)', '//x.test', 'https://', 'https://x.test/a b', '', undefined]) {
    for (const more of [{ cta: { label: 'a', url } }, { links: [{ label: 'a', url }] }, { logo: url }]) assert.throws(() => mail(more), /must be https/, JSON.stringify(more));
  }
});

test('the text says everything the HTML does, also the name of the company; without pictures the header still says Teamwain', () => {
  for (const more of [{}, { company: { name: 'Acme Works', accent: '#123456' } }]) {
    const { html, text } = mail(more);
    const said = html.slice(html.indexOf('<table')).replace(/<[^>]+>/g, '\n').replace(/&#9679;|&nbsp;/g, ' ').split('\n').map((s) => s.trim()).filter((s) => s && s !== '·');
    assert.ok(said.length > 15);
    for (const part of said) assert.ok(text.includes(part), part);
    for (const url of ['https://x.test/open?a=1&b=2', 'https://x.test/privacy']) assert.ok(text.includes(url), url);
  }
  assert.match(mail().html, /<img [^>]*alt="Teamwain" style="[^"]*color:#ffffff;"/);
});

test('orange only when somebody has to do something; `quiet` is not orange', () => {
  assert.equal(button(mail().html).background, MAIL.accent);
  const quiet = mail({ cta: { label: 'Open', url: 'https://x.test/', quiet: true } }).html;
  assert.equal(button(quiet).background, MAIL.card);
  assert.ok(!quiet.includes(MAIL.accent));
  assert.ok(!mail({ cta: undefined }).html.includes(MAIL.accent), 'no button, no orange');
});

test('the colour of a company: letters that can be read, no mark of ours; a wrong colour is not used', () => {
  for (const accent of ['#ffffff', '#ffe600', '#7ac943', '#ff7a1a', '#e2001a', '#0057b8', '#123456', '#000000']) {
    const { html } = mail({ company: { name: 'Acme', accent } });
    const b = button(html);
    assert.equal(b.background, accent);
    assert.ok(ratio(b.color, b.background) >= 4.5, `${accent}: ${ratio(b.color, b.background).toFixed(2)}`);
    assert.ok(!html.includes(LOGO) && html.includes('Acme'));
  }
  assert.equal(button(mail({ company: { name: 'Acme', accent: 'red;}' } }).html).background, MAIL.accent);
});

test('a word longer than the line is broken wherever a name may stand; the labels of rows keep their columns', () => {
  const long = 'x'.repeat(90), wraps = (html) => [...html.matchAll(/<(\w+)[^>]*style="([^"]*)"[^>]*>(?:<span[^>]*>&#9679;<\/span>&nbsp; )?x{90}/g)].map((m) => [m[1], m[2].includes('word-break:break-word')]);
  const { html } = mail({ heading: long, preheader: '', note: long, footer: [], company: { name: long, accent: '#123456' }, blocks: [{ type: 'text', text: long }, { type: 'state', kind: 'ok', text: long }, { type: 'rows', items: [{ label: 'Row', value: long }] }] });
  assert.deepEqual(wraps(html), [['td', true], ['h1', true], ['p', true], ['td', true], ['td', true], ['p', true]]);
  assert.doesNotMatch(mail().html, /word-break[^"]*">Row</);
});
