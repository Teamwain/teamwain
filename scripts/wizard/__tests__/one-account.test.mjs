// T278 (#1633): one person, one sign-in. The wizard advises the same way of signing in for GitHub, Claude and Cloudflare; it stays advice for whoever has no account yet, and nobody is asked for anything. Every check is also run against a broken copy.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';
import { json, mutant, renderWith, wiz } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), OF = wiz('office'), LANGS = wiz('langs').LANGS;
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' };
const NEW = ['build.sameAccount', 'project.account.1', 'project.account.2', 'building.claude.account', 'office.account.same', 'office.account.safe', 'office.key.password'];
const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const has = (out, l, key) => out.includes(R.esc(cat[l][key]));

const buildPage = (l, render = R) => render.render({ ...M.initialState(l), screen: 'build', solo: true }, cat[l], cfg);
/** The page where Claude is connected; `opened` = the person has been sent there already. */
function claudePage(l, opened, render = R) {
  const s = { ...M.initialState(l), screen: 'building', login: 'jana', solo: true, ai: { choice: 'claude', window: 'day' } };
  s.project = { ...s.project, name: 'plan', lookup: { exists: true, private: true, installed: true } };
  s.progress = { steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: 'waiting' }], pulpitUrl: '' };
  return render.render({ ...s, claudeOpened: opened ? 'plan' : '' }, cat[l], cfg);
}
/** The first step of the company desk. */
function deskPage(l, step = 1, render = R) {
  const s = { ...M.initialState(l), screen: 'building', login: 'owner', solo: true, handover: true, officeSetup: true, ideaFor: 'stock', ai: { choice: 'claude', window: 'always' } };
  Object.assign(s.project, { name: 'stock', finished: 'stock', lookup: { exists: true, private: true } });
  s.build = { ...s.build, kind: 'tool', data: 'shared', description: 'What is where' };
  s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = wiz('plan').fresh('stock');
  s.office = { ...OF.fresh('owner/stock'), open: true, step };
  return render.render(s, cat[l], cfg);
}

describe('one account everywhere (T278)', () => {
  test('said where the accounts are first named, in every language', () => {
    const check = (render) => { for (const l of LANGS) assert.ok(has(buildPage(l, render), l, 'build.sameAccount'), l); };
    check(R);
    assert.throws(() => check(renderWith({ build: mutant('build', " + ' ' + esc(tr('build.sameAccount'))", '') })), assert.AssertionError);
  });
  test('Claude: before the person goes there, not while the page waits', () => {
    const check = (render) => { for (const l of LANGS) { assert.ok(has(claudePage(l, false, render), l, 'building.claude.account'), l); assert.ok(!has(claudePage(l, true, render), l, 'building.claude.account'), l); } };
    check(R);
    for (const to of ["''", 'CS.account(o)']) assert.throws(() => check(renderWith({ finish: mutant('finish', "(sent ? '' : CS.account(o))", to) })), assert.AssertionError, to);
  });
  test('Cloudflare: the same sign-in, two-step verification and a second administrator, only in the first step', () => {
    const check = (render) => { for (const l of LANGS) for (const key of ['office.account.same', 'office.account.safe']) { assert.ok(has(deskPage(l, 1, render), l, key), `${l} ${key}`); assert.ok(!has(deskPage(l, 2, render), l, key), `${l} ${key}`); } };
    check(R);
    for (const key of ['same', 'safe']) assert.throws(() => check(renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { office: mutant('office', `hint('office.account.${key}') + `, '') }) })), assert.AssertionError, key);
  });
  test('Cloudflare wants a password for a key and an account made with Google has none: said at both keys, nowhere else', () => {
    const check = (render) => { for (const l of LANGS) for (const step of [1, 2, 3, 4, 5]) assert.equal(has(deskPage(l, step, render), l, 'office.key.password'), step === 2 || step === 3, `${l} ${step}`); };
    check(R);
    assert.throws(() => check(renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { office: mutant('office', " + hint('office.key.password')", '') }) })), assert.AssertionError);
    for (const l of LANGS) for (const word of ['Google', 'Forgot password']) assert.ok(cat[l]['office.key.password'].includes(word), `${l} ${word}`);
  });
  test('the guide of the administrator: a code today, the company account of Google or Microsoft is only being prepared', () => {
    const SOON = { cs: '**Připravujeme:**', de: '**In Vorbereitung:**', en: '**Coming soon:**' }, HOW = { cs: '**Čím se lidé přihlašují:**', de: '**So melden sich die Leute an:**', en: '**How people sign in:**' };
    const guide = (text, l) => { const line = text.split('\n').find((x) => x.startsWith(HOW[l])); assert.ok(line, `${l}: how people sign in`); const at = line.indexOf(SOON[l]); assert.ok(at > 0, `${l}: being prepared`); for (const who of ['Google', 'Microsoft']) assert.ok(line.indexOf(who) > at, `${l} ${who}`); };
    for (const l of Object.keys(SOON)) {
      const text = read(`templates/starter-app/web-internal-people/README.${l}.md`); guide(text, l);
      for (const broken of [text.replace(SOON[l], ''), text.split('\n').filter((x) => !x.startsWith(HOW[l])).join('\n')]) assert.throws(() => guide(broken, l), assert.AssertionError, l);
    }
  });
  test('the web names the two accounts and that one sign-in is enough', { skip: SKIP_IN_SNAPSHOT }, () => {
    const web = (text) => assert.match(text, /You need two accounts, GitHub and Claude\..*same Google or Apple account/), page = read('site/content/en/your-ai-subscription.md'); web(page);
    assert.throws(() => web(page.replace('You need two accounts', '')), assert.AssertionError);
  });
  test('no text sends a person to a button that is not there: Microsoft is on neither GitHub nor Claude', () => {
    const wrong = (words) => NEW.some((k) => /microsoft/i.test(words[k])) || ['build.sameAccount', 'project.account.1', 'building.claude.account', 'office.account.same'].some((k) => !words[k].includes('Google')) || ['project.account.1', 'building.claude.account'].some((k) => !words[k].includes('Continue with Google'));
    for (const l of LANGS) assert.equal(wrong(cat[l]), false, l);
    assert.equal(wrong({ ...cat.en, 'build.sameAccount': 'Use Google or Microsoft everywhere.' }), true);
    assert.equal(wrong({ ...cat.en, 'building.claude.account': 'Use Google.' }), true);
  });
});
