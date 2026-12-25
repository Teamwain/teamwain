// T10f (#260): the secret composer, the Help button and the cost card. The composer runs only in the browser: the tests pin the pure functions, the rendered form and the static rules of its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, STRINGS } from '../render.mjs';
import { UI_DIR } from '../stage.mjs';
import { validateStatus } from '../status.mjs';
import { COST_LINKS, HELP_TITLE, helpUrl } from '../extras.mjs';
import { sampleStatus } from './fixture.mjs';

const require = createRequire(import.meta.url);
const C = require(join(UI_DIR, 'js', 'composer.js'));
const ROLES = sampleStatus().secrets.roles;
const ID = 'trig_01ABCdef23456789';
const TOKEN = ['sk', 'ant', 'oat01-abcDEF_123-xyz'].join('-'); // built from pieces: the secret scan must not see a token-like literal

test('check: id trig_…, token sk-ant-…, whitespace around is trimmed, anything inside is a wrong shape', () => {
  assert.equal(C.check('id', ` ${ID}\n`), '');
  assert.equal(C.check('token', ` ${TOKEN} `), '');
  assert.equal(C.check('id', ''), 'empty');
  assert.equal(C.check('token', '   '), 'empty');
  assert.equal(C.check('id', 'abc'), 'shape');
  assert.equal(C.check('id', 'trig_'), 'shape');
  assert.equal(C.check('token', 'ghp_xxxxxxxx'), 'shape');
  assert.equal(C.check('token', `${TOKEN}\nEVIL=1`), 'shape'); // a line break would add a line to the secret
  assert.equal(C.check('id', `${ID} x`), 'shape');
});

test('lines: NAME=value for the roles with both fields fine, in the order of the roles; nothing for a half-filled one', () => {
  const values = { implementator: { id: ID, token: TOKEN }, recenzent: { id: ID, token: '' } };
  assert.equal(C.lines(ROLES, values), `ROUTINE_IMPLEMENTATOR_ID=${ID}\nROUTINE_IMPLEMENTATOR_TOKEN=${TOKEN}`);
  values.recenzent.token = `${TOKEN}2`;
  assert.equal(C.lines(ROLES, values), `ROUTINE_IMPLEMENTATOR_ID=${ID}\nROUTINE_IMPLEMENTATOR_TOKEN=${TOKEN}\nROUTINE_RECENZENT_ID=${ID}\nROUTINE_RECENZENT_TOKEN=${TOKEN}2`);
  assert.equal(C.lines(ROLES, {}), '');
  assert.equal(C.lines([], values), '');
});

test('problems: an untouched role is silent, one filled field asks for the other, a wrong shape is named', () => {
  assert.deepEqual(C.problems({ id: '', token: '' }), { id: '', token: '' });
  assert.deepEqual(C.problems({ id: ID, token: '' }), { id: '', token: 'missing' });
  assert.deepEqual(C.problems({ id: '', token: TOKEN }), { id: 'missing', token: '' });
  assert.deepEqual(C.problems({ id: 'nope', token: TOKEN }), { id: 'shape', token: '' });
});

test('the form holds only names of variables: empty fields, no autocomplete, no <form>, password type for the token, the sentence about the server', () => {
  for (const lang of ['en', 'cs']) {
    const html = render(sampleStatus(), lang);
    const box = html.slice(html.indexOf('data-composer-box'), html.indexOf('id="screen-help"'));
    assert.match(box, /ROUTINE_IMPLEMENTATOR_ID/); assert.match(box, /ROUTINE_RECENZENT_TOKEN/);
    assert.equal([...box.matchAll(/<input /g)].length, 4);
    for (const m of box.matchAll(/<input [^>]*>/g)) { assert.match(m[0], /autocomplete="off"/); assert.doesNotMatch(m[0], /value=/); }
    assert.equal([...box.matchAll(/type="password"/g)].length, 2);
    assert.doesNotMatch(html, /<form/i);
    assert.match(box, /readonly/);
    assert.match(box, /href="https:\/\/github\.com\/acme\/demo\/settings\/secrets\/actions"/);
  }
  assert.match(render(sampleStatus(), 'cs'), /Token nikam neodchází – tahle stránka nemá server\./);
  assert.match(render(sampleStatus(), 'en'), /The token goes nowhere – this page has no server\./);
});

test('without roles (or an older status.json without the new parts) the composer says so and the rest of the page still draws', () => {
  const none = sampleStatus(); none.secrets = null;
  assert.doesNotMatch(render(none, 'en'), /data-composer-box/);
  assert.match(render(none, 'en'), /No AI role needs a key/);
  const old = sampleStatus(); delete old.secrets; delete old.help; delete old.costs;
  const html = render(old, 'cs');
  assert.match(html, /id="screen-help"/); assert.match(html, /Kolik to stojí/);
  assert.doesNotMatch(html, /undefined|\[object/);
  const evil = sampleStatus(); evil.secrets.roles[0].idName = 'x"><script>'; evil.secrets.roles[1].role = 'Bad Role';
  assert.doesNotMatch(render(evil, 'en'), /<script|Bad Role/);
});

test('Help: the form of the project when it has one, else a new issue with the title; both are plain https', () => {
  assert.match(render(sampleStatus(), 'en'), /href="https:\/\/github\.com\/acme\/demo\/issues\/new\?template=help\.yml"/);
  const without = helpUrl('acme/demo', '/nonexistent-dir-for-test');
  assert.equal(without, `https://github.com/acme/demo/issues/new?title=${encodeURIComponent(HELP_TITLE)}&labels=teamwain%3Ahelp`);
  const s = sampleStatus(); s.help.url = without;
  assert.deepEqual(validateStatus(s), []);
  assert.match(helpUrl('acme/demo', process.cwd()), /issues\/new\?(template=help\.yml|title=)/);
});

test('costs: the card says free GitHub, Claude Pro/Max and what a public repo means; no price is written, only links to official pages', () => {
  for (const lang of ['en', 'cs']) {
    const html = render(sampleStatus(), lang);
    const card = html.slice(html.indexOf('id="costs"'));
    assert.match(card, lang === 'en' ? /free for a public repository/ : /zdarma pro veřejné repo/);
    assert.match(card, /Pro/); assert.match(card, /Max/);
    assert.match(card, lang === 'en' ? /anyone can read your code/ : /kód vidí každý/);
    assert.doesNotMatch(card, /[$€£]|\bKč\b|\d+\s?(USD|EUR|CZK)/);
    assert.match(card, new RegExp(`href="${COST_LINKS.github.replace(/[.]/g, '\\.')}"`));
    assert.match(card, new RegExp(`href="${COST_LINKS.claude.replace(/[.]/g, '\\.')}"`));
  }
  for (const k of Object.keys(STRINGS.en).filter((x) => x.startsWith('cost.') || x.startsWith('secret.') || x.startsWith('help.'))) assert.ok(STRINGS.cs[k], k);
});

test('the source of the composer has no network, no storage, no cookie and no way to send anything', () => {
  const code = readFileSync(join(UI_DIR, 'js', 'composer.js'), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /fetch|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|WebSocket|EventSource|document\.cookie|new Image|\.submit\(|window\.open|location\s*=|import\(|eval\(|new Function/);
  const render = readFileSync(join(UI_DIR, 'js', 'render.js'), 'utf8');
  assert.doesNotMatch(render, /<form|action=|name="(token|id)"/);
});

test('the status document with the new parts: only names and https links; a value that looks like a token is refused', () => {
  assert.deepEqual(validateStatus(sampleStatus()), []);
  const bad = (fn) => { const s = sampleStatus(); fn(s); return validateStatus(s).join(); };
  assert.match(bad((s) => { s.secrets.roles[0].value = ID; }), /unknown field value/);
  assert.match(bad((s) => { s.secrets.roles[0].tokenName = 'sk-ant-abc'; }), /bad variable name|token or a key/);
  assert.match(bad((s) => { s.secrets.roles[0].idName = 'trig_01CCd6FhBMdbo3dF2Ya7N7KM'; }), /bad variable name|token or a key/);
  assert.match(bad((s) => { s.help.url = 'http://x.example'; }), /help\.url/);
  assert.match(bad((s) => { s.costs.claude = null; }), /costs\.claude/);
  assert.match(bad((s) => { s.costs.extra = 'https://a.example'; }), /unknown field extra/);
  assert.match(bad((s) => { delete s.help; }), /help/);
  const none = sampleStatus(); none.secrets = null;
  assert.deepEqual(validateStatus(none), []);
});
