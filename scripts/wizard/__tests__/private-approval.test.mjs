// CH13: a finished step of a PRIVATE project. GitHub answers 403 to everything under a change unless the lent access has the right to pull requests; the page then says so and never that somebody is checking it. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { APPROVES_MARK } from '#core/approval/overview-app.mjs';
import { TEAMWAIN_APP_ID } from '#core/connections/wizard-app.mjs';
import { json, mutant, wiz } from './helpers.mjs';

const CH = wiz('change'), PD = wiz('plan-desk'), PL = wiz('plan'), ST = wiz('steps'), PT = wiz('plan-text'), LANGS = wiz('langs').LANGS, SHA = 'a'.repeat(40), REPO = 'jana/proj', API = `/repos/${REPO}`, PULL = `https://github.com/${REPO}/pull/9`;
const me = { user: { login: 'jana', type: 'User' }, author_association: 'OWNER' }, bot = { user: { login: 'github-actions[bot]', type: 'Bot' }, author_association: 'NONE' }, T = '2026-12-30T08:00:00Z';
const by = (who, id, body, more = {}) => ({ ...who, id, body, created_at: T, updated_at: T, ...more });

/** `right`: what the person has agreed to for the changes ('' = nothing), `accept` = the installation when there is something to agree to, `priv`, `head` = the newest version, `hide` = the list of GitHub leaves the changes out, `down` = the status of everything under the change, `start` = what the installation wrote, `old` = the server does not know the word `changes`, `refuse` = what it says to everything. */
function desk({ right = 'write', accept, priv = true, head = SHA, hide = false, down = 0, old = false, refuse = null, start = APPROVES_MARK, from = PD } = {}) {
  const lent = [], posts = [], under = [by(me, 2, `## RECENZE — schváleno (riziko A)\n<!-- recenzent:${SHA} -->`)], now = { right, head };
  const issue = (number, more) => ({ ...me, number, title: 'x', state: 'open', labels: [], html_url: `https://github.com/${REPO}/issues/${number}`, body: '', ...more });
  const change = issue(9, { pull_request: {}, body: 'Refs #6', html_url: PULL }), step = issue(6, { body: 'x\n<!-- teamwain-idea-source: #5 -->', labels: [{ name: 'prompt' }, { name: 'prompt:review' }] }), done = by(me, 90, '<!-- teamwain-idea v1 done -->', { issue_url: `x${API}/issues/5` });
  const handover = async (ref, signal, privateOnly, changes) => {
    const got = !!changes && priv && !!now.right; lent.push(changes);
    if (refuse || (old && changes)) throw Object.assign(new Error('http'), refuse ?? { status: 400, code: 'unknown-field' });
    return { token: got ? `issues+${changes}` : 'issues', ...(changes && priv ? { changes: got, ...(!got && accept ? { accept } : {}) } : {}) };
  };
  const fetch = async (url, init) => {
    const u = new URL(url), path = u.pathname.replace(API, ''), q = u.searchParams, say = (d, status = 200) => Response.json(d, { status }), level = /\+(\w+)$/.exec(init.headers.Authorization)?.[1] ?? '';
    if (/^\/(?:pulls\/9|issues\/9\/comments)$/.test(path)) {
      if (priv && !(level === 'write' || (level === 'read' && init.method === 'GET'))) return say({ message: 'Resource not accessible by integration' }, 403);
      if (down) return say({}, down);
    }
    if (init.method === 'POST') { const c = by(me, 80, JSON.parse(init.body).body, { performed_via_github_app: { id: TEAMWAIN_APP_ID }, created_at: new Date().toISOString() }); posts.push([path, c.body]); return say(c, 201); }
    if (path === '/pulls/9') return say({ head: { sha: now.head } });
    if (path === '/issues/9/comments') return say(under);
    if (path === '/issues/comments') return say([done]);
    if (path === '/issues/1/comments') return say([by(bot, 1, start)]);
    if (path === '/issues/5/comments') return say([done]);
    if (path === '/issues/9') return say(change);
    if (path === '/issues') return say(q.get('labels') === 'teamwain:idea' ? [] : q.get('labels') === 'prompt' ? [step] : q.get('direction') === 'asc' ? [issue(1, { title: '[teamwain:start] x' })] : hide ? [step] : [change, step]);
    return say({}, 403);
  };
  const d = from.createDesk({ api: () => ({ handover, endHandover: async () => {} }), repo: () => REPO, login: () => 'jana', fetch, page: null });
  return { lent, posts, now, look: async () => (await d.plan('proj')).steps, yes: (shown) => d.answerChange('proj', { shown, note: '' }) };
}

/** The last page as the person sees it. */
function page(steps, lang = 'cs', from = PL) {
  const cat = json(`locales/${lang}/wizard.json`), state = { login: 'jana', project: { name: 'proj', lookup: { private: true } }, ai: { choice: 'claude' }, handover: true, plan: { ...PL.fresh('proj'), at: 'done', steps } };
  const html = from.card(state, { esc: (x) => String(x), tr: (k, v = {}) => (cat[k] ?? assert.fail(k)).replace(/\{(\w+)\}/g, (_, n) => v[n]), link: (u, c, t) => `<a class="${c}" href="${u}">${t}</a>`, projectUrl: `https://github.com/${REPO}`, overview: 'https://jana.github.io/proj/teamwain/' });
  return { html, has: (k) => html.includes(cat[`building.${k}`]) };
}

describe('a private project whose access reaches the changes', () => {
  test('the finished step can be approved: looked at with the right to read, written with the right to write', async () => {
    const d = desk(), steps = await d.look(); assert.deepEqual([steps.part.state, steps.blind, d.lent], ['ready', false, ['read']]); assert.ok(page(steps).html.includes('data-action="change-yes"'));
    const r = await d.yes(steps.part); assert.equal(r.part.state, 'sent'); assert.deepEqual([d.lent, d.posts], [['read', 'write'], [['/issues/9/comments', CH.approveBody(steps.part)]]]);
  });
  test('the newest version is seen now, so a newer one than the checked one cannot be approved', async () => {
    const d = desk(), { part } = await d.look(); d.now.head = 'b'.repeat(40); const r = await d.yes(part); assert.deepEqual([r.note, r.part.state, d.posts], ['changed', 'checking', []]);
  });
  test('a press while the right was taken back writes nothing and looks again', async () => { const d = desk(), { part } = await d.look(); d.now.right = ''; await assert.rejects(d.yes(part), { code: 'plan-changed' }); assert.deepEqual(d.posts, []); });
  test('a public project needs no such right', async () => { const d = desk({ priv: false, right: '' }), { part } = await d.look(); assert.equal((await d.yes(part)).part.state, 'sent'); });
});

describe('the finished step cannot be read', () => {
  const honest = async (o, accept) => {
    const steps = await desk({ from: o.from, ...o }).look(); assert.deepEqual([steps.at, steps.part, steps.blind, steps.accept], ['review', null, true, accept]); assert.ok(ST.valid(steps));
    for (const l of LANGS) {
      const p = page(steps, l); assert.ok(p.has('steps.blind') && p.has('steps.github') && !p.has('steps.ready.text') && !p.html.includes('change-yes'), l); assert.ok(p.html.includes(`class="btn main" href="${o.hide ? `https://github.com/${REPO}/pulls` : PULL}"`), l);
      assert.deepEqual([p.has('steps.accept'), p.html.includes('href="https://github.com/settings/installations/7/permissions/update"')], [!!accept, !!accept], l);
    }
  };
  test('the person has not agreed to the new right: the way through GitHub and where to agree', () => honest({ right: '', accept: 7 }, 7));
  test('nothing to agree to, GitHub is broken, or its list leaves the changes out: the way through GitHub alone', async () => { await honest({ right: '' }); for (const down of [403, 404, 500]) await honest({ down }); await honest({ hide: true }); });
  test('an older project is still led to GitHub as before, and is not called unreadable', async () => { const steps = await desk({ right: '', accept: 7, start: 'x' }).look(); assert.deepEqual([steps.older, steps.blind, steps.accept], [true, false, undefined]); const p = page(steps); assert.ok(p.has('steps.github') && !p.has('steps.blind') && !p.has('steps.accept')); });
  test('a number of an installation that is none gives no link', async () => { const steps = await desk({ right: '', accept: '7/evil' }).look(); assert.equal(steps.accept, undefined); assert.ok(!page({ ...steps, accept: 'x' }).has('steps.accept')); });
  test('these tests notice when it is not said, or when the access is not asked for', async () => {
    await assert.rejects(honest({ right: '', accept: 7, from: mutant('plan-desk', 'blind: takes && !part', 'blind: false') }, 7), assert.AssertionError);
    const deaf = desk({ from: mutant('plan-desk', "look(gh, repo, o.login(), lent), 'read')", 'look(gh, repo, o.login(), lent))') }); assert.equal((await deaf.look()).part, null);
    const mute = desk({ from: mutant('plan-desk', "silent: false }) };\n      }, 'write')", "silent: false }) };\n      }, 'read')") }), { part } = await mute.look(); await assert.rejects(mute.yes(part)); assert.deepEqual(mute.posts, []);
    const steps = await desk({ right: '' }).look(), old = mutant('plan', "'use strict';", "'use strict';", { steps: mutant('steps', "blind(s) ? 'building.steps.blind' : ", '') }); assert.ok(page(steps, 'cs', old).has('steps.ready.text'), 'the sentence of before');
  });
});

describe('a page newer than the server (M1)', () => {
  const HO = wiz('predat'), deskOf = (predat, more) => mutant('plan-desk', ...(more ?? ["'use strict';", "'use strict';"]), { predat });
  const check = async (from) => {
    const own = desk({ old: true, from }), steps = await own.look(); assert.deepEqual([own.lent, steps.blind, steps.part, steps.accept], [['read', undefined], true, null, undefined], 'asked once more, without the word'); assert.ok(page(steps).has('steps.github') && !page(steps).html.includes('change-yes'));
    const { part } = await desk().look(); await assert.rejects(own.yes(part), { code: 'plan-changed' }); assert.deepEqual([own.lent.slice(2), own.posts], [['write', undefined], []], 'a private project: nothing is written, the page looks again');
    const open = desk({ old: true, priv: false, from }), seen = (await open.look()).part; assert.equal(seen.state, 'ready'); assert.equal((await open.yes(seen)).part.state, 'sent', 'a public project goes on as before'); assert.equal(open.posts.length, 1);
  };
  test('the plan loads, a private step leads to GitHub, a public one can be approved', () => check(PD));
  test('any other refusal is not asked again', async () => {
    const only = async (from) => { for (const refuse of [{ status: 400, code: 'bad-repo' }, { status: 401, code: 'unauthorized' }, { status: 500, code: 'unknown-field' }, { status: 0, code: '' }]) { const d = desk({ refuse, from }); await assert.rejects(d.look(), refuse); assert.deepEqual(d.lent, ['read'], JSON.stringify(refuse)); } const twice = desk({ refuse: { status: 400, code: 'unknown-field' }, from }); await assert.rejects(twice.look(), { code: 'unknown-field' }); assert.equal(twice.lent.length, 2, 'once, not for ever'); };
    await only(PD); for (const cut of [[' || e.status !== 400', ''], [" || e.code !== 'unknown-field'", '']]) { const bad = deskOf(mutant('predat', ...cut)); await assert.rejects(only(bad), assert.AssertionError, cut[0]); }
  });
  test('these tests notice when one part is missing', async () => {
    assert.ok(HO); for (const cut of [["e.code !== 'unknown-field'", 'true'], [', changes: false, old: true', ', changes: false']]) { const bad = deskOf(mutant('predat', ...cut)); await assert.rejects(check(bad), undefined, cut[0]); }
    const loud = deskOf(HO, ['if (e && e.github === 403)', 'if (false)']); await assert.rejects(check(loud), assert.AssertionError);
  });
});

test('CH7: no sentence of the wizard says that another AI checks the work: by default it is the same one', () => {
  const OTHER = /druh(?:á|é|ou) AI|second AI|zweite[nr]? KI|(?:anden|andra|annan) AI|(?:annen|andre) KI|segunda IA|seconde IA|toi(?:nen|sen) tekoäly|tweede AI|druga AI|drugiej AI|別のAI|다른 AI(?:가|의)|另一個 AI/i;
  for (const l of readdirSync(new URL('../../../locales/', import.meta.url))) for (const [k, v] of Object.entries(json(`locales/${l}/wizard.json`))) if (/^building\.(?:done|steps|change)\./.test(k)) assert.doesNotMatch(v, OTHER, `${l} ${k}`);
});

test('CH9: after a correction of the plan Claude reworks it, after a yes or an answer to a question it does not', () => {
  const plan = { ...PL.fresh('proj'), at: 'answered' }, at = (more) => PL.redoing({ login: 'jana', project: { name: 'proj' }, plan: { ...plan, ...more } });
  assert.deepEqual([at({ redo: true }), at({ agreed: true }), at({}), at({ at: 'waiting', redo: true })], [true, false, false, false]);
  const ask = { ...bot, id: 1, body: 'x', created_at: T }; assert.equal(PT.stateOf([ask], 'jana').redo, undefined);
});
