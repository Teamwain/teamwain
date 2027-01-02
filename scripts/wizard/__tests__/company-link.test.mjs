// CH53 (live trial 1. 1. 2027): the link `#project=company/app` from GitHub said "another account" to the very person who built the app.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, mutant, wiz } from './helpers.mjs';

const M = wiz('model'), D = wiz('draft'), R = wiz('render'), PL = wiz('plan');
const cs = json('locales/cs/wizard.json');

function visit(hash, { me, companies = false } = {}, draft = D) {
  const kept = {}, area = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; }, removeItem: (k) => { delete kept[k]; } };
  const win = { location: { hash, pathname: '/', search: '' }, history: { replaceState() {} }, sessionStorage: area, localStorage: area };
  const state = { ...M.initialState('cs'), handover: true, companies };
  draft.apply(state, draft.read(win, 1000, false)); if (me) draft.signedIn(state, me);
  return state;
}
const ME = { login: 'jana', uid: 1 };

describe('the link to a project of a company', () => {
  test('the person of the company is asked about company/app, in the trial and with companies on for everybody', () => {
    for (const o of [{ me: { ...ME, companies: true } }, { me: ME, companies: true }]) {
      const s = visit('#project=acme/orders', o);
      assert.deepEqual([s.visit, D.isMine(s), M.ownerOf(s), M.refOf(s, s.project.name), s.login], [true, true, 'acme', 'acme/orders', 'jana']);
    }
  });
  test('with companies off it stays the link of another account', () => { const s = visit('#project=acme/orders', { me: ME }); assert.deepEqual([D.isMine(s), !!s.visitFirm, s.solo], [false, false, true]); });
  test('an own project stays an own project, whatever the letters of the name are', () => {
    for (const o of [{ me: ME }, { me: { ...ME, companies: true } }, { me: ME, companies: true }]) { const s = visit('#project=Jana/stock', o); assert.deepEqual([D.isMine(s), !!s.visitFirm, M.refOf(s, 'stock'), M.companyOf(s)], [true, false, 'stock', '']); }
  });
  test('a refusal of our server speaks about another account, for an own project about a project that is gone', () => {
    const said = (hash) => { const s = visit(hash, { me: { ...ME, companies: true } }); s.plan = { ...(s.plan || {}), ref: M.refOf(s, s.project.name), at: 'off', said: 'gone', answers: [], note: '' }; return PL.card(s, { esc: R.esc, tr: (k) => cs[k] ?? k, projectUrl: 'https://github.com/x/y', link: (u, c, t) => t }); };
    assert.ok(said('#project=acme/orders').includes(R.esc(cs['err.linkOther']))); assert.ok(said('#project=jana/stock').includes(R.esc(cs['add.gone'])));
  });
  test('without the repair the first test fails', () => {
    const broken = mutant('draft', 'if (me) firmVisit(state, me);', ''), s = visit('#project=acme/orders', { me: { ...ME, companies: true } }, broken); assert.equal(broken.isMine(s), false);
  });
});
