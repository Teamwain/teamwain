// T202 (#1413): the trial next to the approval: a link only for exactly the version that is approved and only while nothing newer is there, else "put this one there". In a browser: change-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { REFUSALS, placeMark, askedFor, refusalMark } from '#core/office/trial-push.mjs';
import { TRIALS_ON } from '#core/office/trial.mjs';
import { TRIAL_BRANCH } from '#core/security/internal-guard.mjs';
import { APPROVES_MARK } from '#core/approval/overview-app.mjs';
import { TEAMWAIN_APP_ID } from '#core/connections/wizard-app.mjs';
import { json, mutant, wiz } from './helpers.mjs';

const CH = wiz('change'), PD = wiz('plan-desk'), PL = wiz('plan'), LANGS = wiz('langs').LANGS, A = 'a'.repeat(40), B = 'b'.repeat(40), URL_OK = 'https://stock-zkouska.acme.workers.dev', REPO = 'jana/proj';
const me = { user: { login: 'jana', type: 'User' }, author_association: 'OWNER' }, bot = { user: { login: 'github-actions[bot]', type: 'Bot' }, author_association: 'NONE' }, ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
// One read of the clock: two could differ by a millisecond, and the comment would look edited (T267).
const by = (who, id, body, min, more = {}) => { const t = ago(min); return { ...who, id, body, created_at: t, updated_at: t, ...more }; }, at = (id, number, sha, min, more) => { const c = by(bot, id, `${placeMark({ number, sha, url: URL_OK })}\nx`, min, more); return { ...c, updated_at: more?.updated_at ?? c.created_at }; };
const REVIEW = by(me, 2, `## RECENZE — schváleno (riziko A)\n<!-- recenzent:${A} -->`, 50), part = { number: 9, sha: A, lang: 0 };

describe('what the card says about the trial', () => {
  const says = (from, comments, { place = from.newest(comments), sure = true, held = A } = {}) => from.trialOf(part, { place, sure, held, comments, theirs: (c) => c.author_association === 'OWNER', now: Date.now() });
  const wish = (min, over = {}) => by(me, 8, CH.wishBody(part), min, { performed_via_github_app: { id: TEAMWAIN_APP_ID }, ...over });
  test('the link of exactly this version, read from what the project itself writes', () => {
    assert.equal(says(CH, [at(5, 9, A, 5)]), URL_OK); assert.equal(says(CH, []), '', 'a project without a trial'); assert.equal(says(CH, [at(5, 9, B, 5)]), 'other', 'an older version of the same change');
    assert.equal(says(CH, [at(5, 9, A, 5), at(6, 10, B, 4)]), 'other', 'another change came after it'); assert.equal(says(CH, [at(5, 9, A, 5)], { sure: false }), 'other', 'a newer mark may have been missed');
  });
  test('T259: the mark says A and the branch holds B: no link; a branch that cannot be read: no link, and no guess', () => {
    const mine = at(5, 9, A, 5); assert.equal(says(CH, [mine], { held: B }), 'other'); for (const held of ['', null]) assert.equal(says(CH, [mine], { held }), 'unsure'); assert.equal(says(CH, [mine, wish(1)], { held: B }), 'asked'); assert.equal(says(CH, [at(5, 10, B, 5)], { held: '' }), 'other');
  });
  test('T259: two changes with the same version: the mark of the other one is no link here', async () => {
    const check = (from) => assert.equal(says(from, [at(5, 10, A, 5)]), 'other'); check(CH); await assert.rejects(async () => check(mutant('change', 'place.number === p.number && ', '')), assert.AssertionError);
  });
  test('T259: late = sent there at least 15 minutes ago, with a link or where nobody can tell what is there', () => {
    const place = { at: ago(0) }, start = Date.parse(place.at); assert.equal(CH.lateOf(place, URL_OK, start + 15 * 60_000 - 1), false); for (const t of [URL_OK, 'unsure']) assert.equal(CH.lateOf(place, t, start + 15 * 60_000), true, t); assert.equal(CH.lateOf(place, 'unsure', start + 15 * 60_000 - 1), false); for (const t of ['', 'other', 'asked']) assert.equal(CH.lateOf(place, t, start + 1e9), false); assert.equal(CH.lateOf(null, '', start), false);
  });
  test('a mark of a person or with a foreign address is none', async () => {
    const c = at(5, 9, A, 5), bad = [{ ...c, ...me }, { ...c, body: c.body.replace('.workers.dev', '.evil.example') }, { ...c, body: c.body.replace('-zkouska', '') }, { ...c, body: `x\n${c.body}` }], check = (from) => { for (const x of bad) assert.equal(says(from, [x]), '', JSON.stringify(x)); }; check(CH);
    await assert.rejects(async () => check(mutant('change', "byBot(c) ? lines(c.body).split('\\n')[0] : ''", "lines(c.body).split('\\n')[0]")), assert.AssertionError);
  });
  test('T259: an edited mark says only that something was sent there: neither its own link nor the one of an older mark', async () => {
    const mine = at(5, 9, A, 5), other = at(6, 10, B, 4, { updated_at: ago(1) }), check = (from) => { assert.equal(says(from, [{ ...mine, updated_at: ago(1) }]), 'other'); assert.equal(says(from, [mine, other]), 'other'); assert.equal(says(from, [mine, { ...other, body: other.body.replace(B, 'x') }]), 'other'); assert.equal(says(from, [{ ...at(4, 10, B, 9), updated_at: ago(1) }, mine]), URL_OK, 'an older edited one'); }; check(CH);
    await assert.rejects(async () => check(mutant('change', ' && c.created_at !== c.updated_at', ' && false')), assert.AssertionError);
  });
  test('asked for: only by somebody of the project through our app, for a while, and until the project has answered', () => {
    const old = at(5, 10, B, 30); assert.equal(says(CH, [old, wish(1)]), 'asked'); assert.equal(says(CH, [old, wish(20)]), 'other', 'no answer: it can be asked again'); assert.equal(says(CH, [wish(3), at(9, 10, B, 2)]), 'other', 'another one came after the wish');
    assert.equal(says(CH, [old, wish(1, { performed_via_github_app: null })]), 'other'); assert.equal(says(CH, [old, wish(1, { author_association: 'NONE' })]), 'other');
  });
  test('the wish is what the project understands', () => {
    for (const lang of [0, 1]) { const { comment, ...asked } = askedFor({ action: 'created', issue: { number: 9, pull_request: {} }, comment: by(me, 8, CH.wishBody({ ...part, lang }), 1) }); assert.ok(comment); assert.deepEqual(asked, { number: 9, sha: A, wish: true }); }
  });
  test('a yes holds when the link is gone since, not when there is one that was not seen; that something else is there is no part of it', () => {
    const p = (trial) => ({ ...part, state: 'ready', text: [], trial }); for (const now of ['other', 'unsure', 'asked', '', undefined, URL_OK]) assert.equal(CH.same(p(now), p(URL_OK)), true, String(now)); for (const shown of ['other', 'unsure', '', undefined, URL_OK.replace('stock', 'shop')]) assert.equal(CH.same(p(URL_OK), p(shown)), false, String(shown)); assert.equal(CH.same(p('asked'), p('other')), true); assert.equal(CH.same(p(''), p(undefined)), true);
  });
  test('the card in every language; without a trial it is as it always was', () => {
    for (const l of LANGS) {
      const cat = json(`locales/${l}/wizard.json`), card = (trial, more = {}, p = {}) => CH.card({ ...part, state: 'ready', url: '', text: [], app: '', said: '', back: true, trial, ...p }, { esc: (x) => String(x), tr: (k, v = {}) => cat[k].replace(/\{(\w+)\}/g, (_, n) => v[n]), link: (u, c, t) => `<a class="${c}" href="${u}">${t}</a>`, github: (u) => u, names: '', want: '', ...more });
      assert.equal(card(''), card(undefined)); assert.ok(!card('').includes('change-trial'));
      const t = (k) => cat[`building.change.trial${k}`], here = card(URL_OK), other = card('other'), asked = card('asked');
      assert.ok(here.includes(`href="${URL_OK}">${t('')}<`) && here.includes(t('.wait')) && !here.includes('change-try'), l); assert.ok(other.includes(t('.other')) && other.includes(`data-action="change-try">${t('.put')}<`) && !other.includes(URL_OK), l); assert.ok(asked.includes(t('.asked')) && !asked.includes('change-try'), l);
      for (const out of [here, other, asked]) assert.ok(out.includes('data-action="change-yes"') && out.split('btn main').length === 2, l); assert.match(card('other', { busy: true }), /data-action="change-try" disabled/); assert.ok(!card('other', { again: '<b>x</b>' }).includes('change-try'), 'signed out');
      const late = card(URL_OK, {}, { trialLate: true }), unsure = card('unsure'), old = card('unsure', {}, { trialLate: true }); assert.ok(late.includes(t('.late')) && late.includes(t('.wait')) && late.includes(URL_OK) && !here.includes(t('.late')), l); assert.ok(unsure.includes(t('.unsure')) && !unsure.includes(URL_OK) && unsure.includes(`data-action="change-try">${t('.put')}<`) && !unsure.includes(t('.late')) && unsure.includes('data-action="change-yes"'), l);
      assert.ok(old.includes(t('.unsure')) && old.includes(t('.late')) && old.includes('change-try'), l); assert.ok(!card('unsure', { again: '<b>x</b>' }).includes('change-try'), 'signed out');
      assert.ok(!card('javascript:alert(1)').includes('javascript:'));
    }
  });
});

/** The browser of the person and a made-up GitHub. `under` = the comments under the change #9, `all` = of the whole project, the oldest first. */
function desk({ under, all = [], fail = false, held = A, hidden = 403, posted = TEAMWAIN_APP_ID, from = PD }) {
  const posts = [], reads = [], API = `/repos/${REPO}`, issue = (number, more) => ({ ...me, number, title: 'x', state: 'open', labels: [], html_url: `https://github.com/${REPO}/issues/${number}`, body: '', ...more });
  const change = issue(9, { pull_request: {}, body: 'Refs #6' }), step = issue(6, { body: 'x\n<!-- teamwain-idea-source: #5 -->', labels: [{ name: 'prompt' }, { name: 'prompt:review' }], updated_at: ago(1) }), done = by(me, 9_000_000, '<!-- teamwain-idea v1 done -->', 100, { issue_url: `x${API}/issues/5` });
  const fetch = async (url, init) => {
    const u = new URL(url), path = u.pathname.replace(API, ''), q = u.searchParams, say = (d, status = 200) => Response.json(d, { status });
    if (init.method === 'POST') { const c = by(me, 80, JSON.parse(init.body).body, 0, { performed_via_github_app: { id: posted } }); posts.push(c.body); under.push(c); return say(c, 201); }
    if (path === '/issues/comments') { reads.push(u.search); if (fail && (q.get('since') || !q.get('page') || (fail === 'later' && reads.length > 1))) return say({}, 500); const list = [done, ...all, ...under].filter((c) => !q.get('since') || c.updated_at >= q.get('since')).sort((a, b) => a.id - b.id); const page = Number(q.get('page') ?? 1); return say((q.get('direction') === 'desc' ? list.reverse() : list).slice((page - 1) * 100, page * 100)); }
    if (path === '/pulls/9') return say({}, 403);
    if (path === '/git/ref/heads/teamwain/zkouska') return held ? say({ object: { sha: held } }) : say({}, hidden);
    if (path === '/issues') return say(q.get('labels') === 'teamwain:idea' ? [] : q.get('labels') === 'prompt' ? [step] : q.get('direction') === 'asc' ? [issue(1, { title: '[teamwain:start] x' })] : [change, step]);
    if (path === '/issues/1/comments') return say([by(bot, 1, APPROVES_MARK, 100)]);
    if (path === '/issues/5/comments') return say([done]);
    if (path === '/issues/9') return say(change);
    if (path === '/issues/9/comments') return say(under);
    throw new Error(`unexpected ${path}`);
  };
  const d = from.createDesk({ api: () => ({ handover: async () => ({ token: 'lent' }), endHandover: async () => {} }), repo: () => REPO, login: () => 'jana', fetch, page: null });
  return { posts, reads, now: (more) => { ({ held = held, fail = fail } = more); }, look: async () => (await d.plan('proj')).steps.part, put: (shown) => d.answerChange('proj', { shown, note: '', trial: true }), yes: (shown) => d.answerChange('proj', { shown, note: '' }) };
}

describe('looking and pressing', () => {
  test('the newest mark of the whole project decides, not the one under this change', async () => {
    assert.equal((await desk({ under: [REVIEW, at(5, 9, A, 5)] }).look()).trial, URL_OK); assert.equal((await desk({ under: [REVIEW, at(5, 9, A, 5)], all: [at(4, 10, B, 10)] }).look()).trial, URL_OK, 'an older one of another change');
    assert.equal((await desk({ under: [REVIEW, at(5, 9, A, 5)], all: [at(6, 10, B, 4)] }).look()).trial, 'other'); assert.equal((await desk({ under: [REVIEW], all: [at(6, 10, B, 4)] }).look()).trial, 'other', 'this one never got there');
    assert.equal((await desk({ under: [REVIEW] }).look()).trial, '');
  });
  test('T259: the change A has the newest mark and the branch holds B: no link, "put this one there" instead, and the approval works', async () => {
    const d = desk({ under: [REVIEW, at(5, 9, A, 5)], held: B }), p = await d.look(); assert.equal(p.trial, 'other'); assert.equal((await d.put(p)).part.trial, 'asked'); assert.deepEqual(d.posts, [CH.wishBody(p)]);
    const y = desk({ under: [REVIEW, at(5, 9, A, 5)], held: B }); assert.equal((await y.yes(await y.look())).part.state, 'sent');
  });
  test('T259: a private project, where the branch cannot be read: no link, it says so, and the approval works', async () => {
    const d = desk({ under: [REVIEW, at(5, 9, A, 5)], held: '' }), p = await d.look(); assert.deepEqual([p.trial, p.trialLate, CH.valid(p)], ['unsure', false, true]); assert.equal((await d.yes(p)).part.state, 'sent');
  });
  test('T259: the card with the link is open and meanwhile another change went there, or the branch could not be read once: the yes goes through', async () => {
    for (const change of [{ held: B }, { held: '' }, { fail: true }]) { const under = [REVIEW, at(5, 9, A, 5)], d = desk({ under }), p = await d.look(); assert.equal(p.trial, URL_OK); d.now(change); const r = await d.yes(p); assert.deepEqual([r.note, r.part.state, d.posts], [undefined, 'sent', [CH.approveBody(p)]], JSON.stringify(change)); }
    const all = [], d = desk({ under: [REVIEW, at(5, 9, A, 5)], all }), p = await d.look(); all.push(at(6, 10, B, 1)); assert.equal((await d.yes(p)).part.state, 'sent');
  });
  test('T259: a link that came since and nobody saw stops the yes, once', async () => {
    const d = desk({ under: [REVIEW, at(5, 9, A, 5)], held: B }), p = await d.look(); d.now({ held: A }); const r = await d.yes(p); assert.deepEqual([r.note, r.part.trial, d.posts], ['changed', URL_OK, []]); assert.equal((await d.yes(r.part)).part.state, 'sent');
  });
  test('T259: where the branch cannot be read (GitHub says 403 or 404 there) the wish is really sent, once, and approves nothing; an old mark brings the sentence about a failed build', async () => {
    for (const hidden of [403, 404]) {
      const d = desk({ under: [REVIEW, at(5, 9, A, 16)], held: '', hidden }), p = await d.look(); assert.deepEqual([p.trial, p.trialLate], ['unsure', true]);
      const r = await d.put(p); assert.deepEqual([r.note, r.part.state, r.part.trial, r.part.trialLate, d.posts], [undefined, 'ready', 'asked', false, [CH.wishBody(p)]]); assert.equal((await d.put(p)).part.trial, 'asked'); assert.equal(d.posts.length, 1);
    }
  });
  test('T259: the sentence about a failed build comes after 15 minutes and does not change what is approved', async () => {
    const young = await desk({ under: [REVIEW, at(5, 9, A, 14)] }).look(), d = desk({ under: [REVIEW, at(5, 9, A, 16)] }), old = await d.look(); assert.deepEqual([young.trialLate, old.trialLate, old.trial], [false, true, URL_OK]); assert.equal((await d.yes({ ...old, trialLate: false })).part.state, 'sent');
  });
  test('the name of the branch is the one of the project', () => assert.equal(CH.TRIAL_BRANCH, TRIAL_BRANCH));
  test('GitHub that does not say what is there: no link, and the approval works', async () => {
    const d = desk({ under: [REVIEW, at(5, 9, A, 5)], fail: true }), p = await d.look(); assert.deepEqual([p.state, p.trial], ['ready', 'unknown']); assert.equal((await d.yes(p)).part.state, 'sent');
  });
  test('"put this one there" writes the wish and approves nothing; pressed twice it is one', async () => {
    const d = desk({ under: [REVIEW], all: [at(6, 10, B, 4)] }), p = await d.look(), r = await d.put(p); assert.deepEqual([r.part.state, r.part.trial, r.note], ['ready', 'asked', undefined]); assert.deepEqual(d.posts, [CH.wishBody(p)]);
    assert.equal((await d.put(p)).part.trial, 'asked'); assert.equal(d.posts.length, 1); assert.equal((await d.look()).trial, 'asked');
  });
  test('another version meanwhile: nothing is written; a wizard of somebody else says that it cannot', async () => {
    const under = [REVIEW], d = desk({ under, all: [at(6, 10, B, 4)] }), p = await d.look(); under.push(by(me, 7, `## RECENZE — schváleno (riziko A)\n<!-- recenzent:${B} -->`, 1)); const r = await d.put(p); assert.deepEqual([r.note, r.part.sha, d.posts], ['changed', B, []]);
    const own = desk({ under: [REVIEW], all: [at(6, 10, B, 4)], posted: 1 }); await assert.rejects(own.put(await own.look()), { code: 'plan-on-github' });
  });
  test('the page sends it only while something else is there or nobody can tell, once, and what is written about the change stays', async () => {
    const run = async (trial, answer) => {
      const sent = [], state = { plan: null, ai: { choice: 'claude' } }, p = { state: 'ready', number: 9, step: 6, sha: A, url: '', text: ['a'], app: '', said: '', back: true, lang: 0, trial }, steps = { at: 'review', why: '', change: '', list: [{ number: 6, title: 'x', text: '', url: '', since: 0, state: 'review' }], part: p };
      const g = PL.create({ state, api: () => ({ plan: async () => ({ state: 'done', number: 5, url: '', steps: structuredClone(steps) }), answerChange: async (ref, body) => { sent.push(body); return answer(p); } }), ref: () => 'proj', paint: () => {}, signedIn: () => true, signedOut: () => {}, login: () => {}, visible: () => true, everyMs: 1e6 });
      try { await g.look(); state.plan.want = 'Větší písmo'; await Promise.all([g.actions['change-try'](), g.actions['change-try']()]); await new Promise((r) => { setTimeout(r, 5); }); return { sent, plan: state.plan }; } finally { g.stop(); }
    };
    for (const trial of ['other', 'unsure']) { const ok = await run(trial, async (p) => ({ part: { ...p, trial: 'asked' } })); assert.equal(ok.sent.length, 1); assert.equal(ok.sent[0].trial, true); assert.deepEqual([ok.plan.steps.part.trial, ok.plan.want, ok.plan.busy, ok.plan.steps.part.state], ['asked', 'Větší písmo', false, 'ready']); }
    for (const trial of ['', undefined, 'asked', URL_OK]) assert.deepEqual((await run(trial, async () => assert.fail())).sent, []);
    const failed = await run('other', async () => { throw Object.assign(new Error('x'), { status: 0 }); }); assert.deepEqual([failed.plan.said, failed.plan.want, failed.plan.busy], ['failed', 'Větší písmo', false]);
  });
});

describe('T271 (#1619): what is not known is not "no trial", and a "no" has its reason', () => {
  const ON = mutant('plan-desk', 'const TRIALS_ON = false;', 'const TRIALS_ON = true;'), no = (id, why, min, more = {}, sha = A) => by(bot, id, `${refusalMark({ number: 9, sha, why })}\nx`, min, more), many = Array.from({ length: 150 }, (_, i) => by(me, 1000 + i, 'x', 3)), wish = (id, min) => by(me, id, CH.wishBody(part), min, { performed_via_github_app: { id: TEAMWAIN_APP_ID } });
  test('the switch of the page is the one of the project', () => assert.equal(PD.TRIALS_ON, TRIALS_ON));
  test('switched off: a project without a trace of a trial looks as always and is asked no more than before', async () => {
    for (const o of [{}, { fail: true }, { all: many }]) { const d = desk({ under: [REVIEW], ...o }), p = await d.look(); assert.equal(p.trial, ''); assert.equal(CH.valid(p), true); assert.equal(d.reads.filter((x) => !x.includes('&page=')).length, 1); }
  });
  test('an older mark behind the first page is found; no mark in all that is read = no trial, however many comments the project has; only a failed reading is not known', async () => {
    assert.equal((await desk({ under: [REVIEW], all: [at(6, 10, B, 60), ...many], from: ON }).look()).trial, 'other'); assert.equal((await desk({ under: [REVIEW], all: many, from: ON }).look()).trial, '');
    const long = Array.from({ length: 600 }, (_, i) => by(me, 1000 + i, 'x', 3)), p = await desk({ under: [REVIEW], all: long, from: ON }).look(); assert.equal(p.trial, ''); assert.equal(CH.valid(p), true);
    const down = desk({ under: [REVIEW], fail: 'later', from: ON }); assert.equal((await down.look()).trial, 'unknown');
  });
  test('GitHub does not answer: the press writes nothing and says so, and the approval goes through', async () => {
    const d = desk({ under: [REVIEW, at(5, 9, A, 5)], held: B }), p = await d.look(); assert.equal(p.trial, 'other'); d.now({ fail: true }); const r = await d.put(p);
    assert.deepEqual([r.part.trial, r.part.trialUnsent, CH.valid(r.part), d.posts], ['unknown', true, true, []]); assert.equal((await d.yes(r.part)).part.state, 'sent');
  });
  test('switched off, and the mark is of another change: a press that cannot be checked says that nothing was written', async () => {
    const all = [at(6, 10, B, 4)];
    for (const from of [PD, ON]) { const d = desk({ under: [REVIEW], all, from }), p = await d.look(); assert.equal(p.trial, 'other'); d.now({ fail: 'later' }); const r = await d.put(p); assert.deepEqual([r.part.trial, r.part.trialUnsent, r.note, d.posts], ['unknown', true, undefined, []]); }
    const gone = [...all], d = desk({ under: [REVIEW], all: gone }), p = await d.look(); gone.length = 0; const r = await d.put(p); assert.deepEqual([r.part.trial, r.part.trialUnsent, d.posts], ['unknown', true, []], 'the mark is not found any more');
  });
  test('switched off, and the project has refused this version before: a reading that fails is not known, not "no trial"', async () => {
    const down = desk({ under: [REVIEW, no(6, 'tests', 5)], fail: true }); assert.equal((await down.look()).trial, 'unknown'); assert.equal((await desk({ under: [REVIEW, no(6, 'tests', 5, {}, B)], fail: true }).look()).trial, '', 'a reason of another version is no trace');
  });
  test('a reason counts only for this change, and a wish only when it is newer than both the mark and the reason', async () => {
    const look = async (...more) => { const p = await desk({ under: [REVIEW, ...more], held: B }).look(); return [p.trial, p.trialWhy ?? '']; }, foreign = by(bot, 6, `${refusalMark({ number: 10, sha: A, why: 'tests' })}\nx`, 5);
    assert.deepEqual(await look(foreign), ['', '']); assert.deepEqual(await look(at(5, 9, A, 6), foreign), ['other', '']);
    assert.deepEqual(await look(no(5, 'tests', 6), wish(6, 5), at(7, 9, B, 4)), ['other', 'tests'], 'the mark came after the wish'); assert.deepEqual(await look(at(5, 9, B, 6), wish(6, 5), no(7, 'tests', 4)), ['other', 'tests'], 'the reason came after the wish'); assert.deepEqual(await look(at(5, 9, B, 6), no(6, 'tests', 5), wish(7, 1)), ['asked', '']);
  });
  test('the reason of the project: on the card until something newer speaks', async () => {
    const look = async (...more) => { const p = await desk({ under: [REVIEW, ...more], held: B }).look(); assert.equal(CH.valid(p), true); return [p.trial, p.trialWhy ?? '']; };
    assert.deepEqual(await look(no(6, 'tests', 5)), ['other', 'tests'], 'also in a project where nothing ever got to the trial'); assert.deepEqual(await look(no(6, 'tests', 5), no(7, 'review', 4)), ['other', 'review']); assert.deepEqual(await look(wish(6, 5), no(7, 'moved', 4)), ['other', 'moved'], 'it answers the wish at once');
    assert.deepEqual(await look(no(6, 'tests', 5), wish(7, 1)), ['asked', '']); assert.deepEqual(await look(no(6, 'tests', 5), at(7, 9, A, 4)), ['other', ''], 'it got there since'); assert.deepEqual(await look(at(5, 9, A, 6), no(6, 'tests', 5)), ['other', 'tests']);
    for (const c of [no(6, 'tests', 5, {}, B), no(6, 'tests', 5, me), no(6, 'tests', 5, { updated_at: ago(1) }), no(6, 'nonsense', 5)]) assert.deepEqual(await look(c), ['', ''], c.body);
  });
  test('asked again only where it can help', async () => {
    for (const why of CH.WHYS) { const d = desk({ under: [REVIEW, no(6, why, 5)] }), p = await d.look(), again = ['read', 'tests', 'review', 'moved', 'other'].includes(why); const r = await d.put(p); assert.deepEqual([r.part.trial, d.posts.length], again ? ['asked', 1] : ['other', 0], why); assert.equal(r.part.trialWhy, again ? '' : why); }
  });
  test('the card in every language, and the same sentences as under the change', () => {
    assert.deepEqual([...CH.WHYS].sort(), Object.keys(REFUSALS).sort());
    for (const l of LANGS) {
      const cat = json(`locales/${l}/wizard.json`), card = (p) => CH.card({ ...part, state: 'ready', url: '', text: [], app: '', said: '', back: true, ...p }, { esc: (x) => String(x), tr: (k) => cat[k] ?? assert.fail(k), link: (u, c, t) => `<a class="${c}" href="${u}">${t}</a>`, github: (u) => u, names: '', want: '' }), t = (k) => cat[`building.change.trial.${k}`];
      for (const why of CH.WHYS) { const out = card({ trial: 'other', trialWhy: why }); assert.ok(out.includes(t(`no.${why}`)) && !out.includes(t('other')) && out.includes('data-action="change-yes"'), `${l} ${why}`); assert.equal(out.includes('change-try'), !['settings', 'big', 'fork'].includes(why), why); const i = ['cs', 'en', 'de'].indexOf(l); if (i >= 0) assert.equal(t(`no.${why}`), REFUSALS[why][i]); }
      const unknown = card({ trial: 'unknown' }), unsent = card({ trial: 'unknown', trialUnsent: true }); assert.ok(unknown.includes(t('unknown')) && !unknown.includes(t('unsent')) && !unknown.includes('change-try') && unknown.includes('change-yes'), l); assert.ok(unsent.includes(t('unsent')), l);
    }
  });
});
