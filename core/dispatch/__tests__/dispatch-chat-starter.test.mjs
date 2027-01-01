// T238 (#1536): 48 hours of real ticks (runTick) of a project as `teamwain init` leaves it: the data of the starter, no Chat watch, and the same project with one watch switched on.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { runTick } from '../dispatcher-tick.mjs';
import { fireVia } from '../dispatcher-io.mjs';
import { loadDispatcherContext } from '../dispatcher-context.mjs';
import { opusPaths, tellModel } from '../dispatch-model.mjs';
import { TELL_TRIES, chatWatchOf } from '../dispatch-chat.mjs';
import { tellPeopleStep } from '#core/ops/stopped-message.mjs';
import { initIn, tmp } from '#core/init/__tests__/helpers.mjs';

const START = Date.parse('2026-11-12T12:00:00Z');
const at = (min) => new Date(START + min * 60_000);
const SHA = 'a'.repeat(40);
let ctx; let OWNER; let REPO;
before(() => {
  const dir = tmp();
  const r = initIn(dir, '--dispatch', 'actions');
  assert.equal(r.code, 0, r.lines.join('\n'));
  ctx = loadDispatcherContext(dir, { env: {} });
  [OWNER] = ctx.actors; REPO = ctx.cfg.repo;
});

const own = (body, min, id) => ({ id, user: { login: OWNER }, body, created_at: at(min).toISOString(), html_url: `https://github.com/x/pull/1#c${id}` });
const draft = (number, risk, comments) => ({ number, draft: true, user: OWNER, title: 'T', body: 'Refs #1', labels: [], files: ['src/a.ts'], head: { sha: SHA, repoFull: REPO }, headDate: at(-300).toISOString(), docsVerifyDone: true, prTestsDone: true, risk, comments });
const stopped = (n, min = -120) => draft(n, 'A', [own(`## REVIEW — needs Chat\n<!-- recenzent:${SHA} -->\n| works | not verified |`, min, n * 10)]);
const waitingB = (n) => draft(n, 'B', [own('## REPORT for Chat\nx', -200, n * 10)]);
const stopIssue = () => ({ number: 50, labels: ['prompt', ctx.wq.labels.state.navrh], comments: [{ ...own('## DAY — STOP\nx', -60, 500), performed_via_github_app: { slug: 'claude' } }] });

/** The dispatch data with the Chat watches switched on for `models`. */
const withWatch = (...models) => ({ ...ctx.cfg, routines: { ...ctx.cfg.routines, ...Object.fromEntries(models.map((m) => [`chat-${m}`, { druh: 'chat', model: m, enabled: true }])) } });

/** 48 hours by 15 minutes: runTick, then the step without an AI over the same snapshot. `works(n, nth, pr)` = what a started watch writes; `starts(n)` = does the provider take the start? `token(routine)` = has the Routine its token? `known: false` = the tick gets no `snap.chatWatch`. */
async function simulate({ cfg = ctx.cfg, prs, issues = [], works = () => {}, starts = () => true, login = OWNER, label = true, write = true, token = () => true, known = true, stage = '🟢' }) {
  const fired = []; const minutes = []; const tried = []; const posts = []; const lines = [];
  let entries = [];
  for (let minute = 0; minute <= 48 * 60; minute += 15) {
    const now = at(minute);
    const sessions = { fire: async ({ routine, payload }) => {
      const n = Number(payload.slice(1));
      const { druh, model } = cfg.routines[routine];
      tried.push([druh, n]);
      if (!starts(n)) return { fired: false, http: 500, error: 'x' };
      fired.push([druh, model, n]); minutes.push(minute);
      const target = [...prs, ...issues].find((x) => x.number === n);
      if (druh === 'chat') works(n, fired.filter((f) => f[0] === 'chat' && f[2] === n).length, target, minute);
      if (druh === 'recenzent') target.comments.push(own(`## REVIEW — approved (risk A)\n<!-- recenzent:${SHA} -->`, minute + 1, 900));
      return { fired: true, http: 200 };
    } };
    const snap = { now, repo: REPO, issues, closedOrMerged: new Set(), prs, recentPrs: [], captain: { readyCount: 0, lastRunAt: now.toISOString() } };
    const client = {
      call: async (method, path, body) => {
        const pr = prs.find((p) => path.includes(`/${p.number}`));
        if (method === 'GET' && path.startsWith('/labels/')) { if (label) return {}; throw Object.assign(new Error('x'), { status: 404 }); }
        if (method === 'GET') return { state: 'open', draft: pr.draft, head: { sha: pr.head.sha }, labels: pr.labels, html_url: 'https://github.com/x/pull/1' };
        if (path.endsWith('/comments')) { posts.push([pr.number, minute, body.body]); pr.comments.push({ ...own(body.body, minute + 1, 800), user: { login } }); } else pr.labels.push(...body.labels);
        return {};
      },
      paginate: async (path) => prs.find((p) => path.includes(`/${p.number}/`)).comments,
    };
    const common = { cfg, wq: ctx.wq, now, repair: ctx.repair, actors: ctx.actors, lang: 'en' };
    const readSecret = (r) => (token(r) ? { ok: true, tokenMtime: null } : { ok: false, reason: 'no token' });
    const watchNow = () => chatWatchOf({ readSecret, entries, now });
    if (known) snap.chatWatch = watchNow();
    const tick = await runTick({ ...common, snap, entries, mode: 'live', paths: opusPaths(cfg, ctx.wq), readSecret, fire: (r, _s, n, extra) => fireVia(sessions, r, n, extra), releaseLabels: ctx.releaseLabels, stage, train: ctx.train });
    ({ entries } = tick);
    lines.push(...tick.lines, ...(await tellPeopleStep({ ...common, client, snap, entries, write, stage, watch: watchNow(), labels: ctx.train.labels })).lines);
  }
  return { fired, tried, posts, entries, lines, minutes, chat: fired.filter((f) => f[0] === 'chat').map((f) => [f[1], f[2]]) };
}
const tells = (_n, _nth, target, minute) => { if (target.risk) target.comments.push(own(`🖐️ x\n<!-- hlidka-clovek:${SHA} -->`, minute + 1, 901)); };
const count = (list, n) => list.filter((x) => x[1] === n).length;

describe('T238: the real starter, no Chat watch', () => {
  test('one message, never a second one, and the other changes go on', async () => {
    const review = draft(9, 'A', [own('## REPORT for Chat\nx', -30, 90)]);
    const r = await simulate({ prs: [stopped(7), waitingB(8), review], issues: [stopIssue()] });
    assert.equal(tellModel(ctx.cfg, ctx.wq), null, 'the starter has no watch switched on');
    assert.deepEqual(r.posts.map(([n, minute]) => [n, minute]), [[7, 0]]);
    assert.match(r.posts[0][2], /works · not verified/);
    assert.deepEqual(r.fired, [['recenzent', 'sonnet', 9]]);
    assert.deepEqual(r.entries.filter((e) => e.mode === 'live').length, 1, 'the message is no start of an AI');
  });
  test('two stopped changes: one message each in the same tick', async () => {
    const r = await simulate({ prs: [stopped(7), stopped(8)] });
    assert.deepEqual(r.posts.map(([n, minute]) => [n, minute]), [[7, 0], [8, 0]]);
  });
  test('a repo without the label and a token whose login is no actor: still only once', async () => {
    const r = await simulate({ prs: [stopped(7)], label: false, login: 'someone-else' });
    assert.equal(r.posts.length, 1);
  });
  test('without the right to write nothing is written, only a line', async () => {
    const r = await simulate({ prs: [stopped(7)], write: false });
    assert.equal(r.posts.length, 0);
    assert.ok(r.lines.some((l) => l.includes('#7') && l.startsWith('stín')));
  });
});

describe('T238: a project whose only Chat watch is on Sonnet', () => {
  test('Sonnet writes the message; risk B and a STOP never go to it and do not hold the message back', async () => {
    const r = await simulate({ cfg: withWatch('sonnet'), prs: [stopped(7), waitingB(8)], issues: [stopIssue()], works: tells });
    assert.deepEqual(r.chat, [['sonnet', 7]]);
    assert.equal(r.posts.length, 0, 'the watch writes, not the script');
  });
  test('a run that wrote nothing is tried again although a STOP nobody can take waits', async () => {
    const r = await simulate({ cfg: withWatch('sonnet'), prs: [stopped(7)], issues: [stopIssue()] });
    assert.deepEqual(r.chat, Array(TELL_TRIES).fill(['sonnet', 7]));
    assert.equal(r.posts.length, 1, 'the tries are used up: the script writes');
    assert.ok(r.posts[0][1] > r.minutes.at(-1) + 60, 'only after the last run ended');
  });
});

describe('T238: a project with the Chat watch on Opus', () => {
  test('the message stays on Opus also when Sonnet is switched on', async () => {
    const r = await simulate({ cfg: withWatch('sonnet', 'opus'), prs: [stopped(7)], works: tells });
    assert.deepEqual(r.chat, [['opus', 7]]);
    assert.equal(r.posts.length, 0);
  });
  test('a risk B cue without a result goes first, then lets the stopped change and the STOP pass; it is repeated as often as alone', async () => {
    const cfg = withWatch('opus');
    const works = (n, nth, target, minute) => { if (n === 7) tells(n, nth, target, minute); if (n === 50) target.comments.push(own('## Queue revision\nx', minute + 1, 902)); };
    const alone = await simulate({ cfg, prs: [waitingB(8)] });
    const r = await simulate({ cfg, prs: [stopped(7), waitingB(8)], issues: [stopIssue()], works });
    assert.deepEqual(r.chat.slice(0, 3), [['opus', 8], ['opus', 7], ['opus', 50]]);
    assert.deepEqual([count(r.chat, 7), count(r.chat, 50)], [1, 1]);
    assert.equal(count(r.chat, 8), alone.chat.length);
  });
  test('a risk B cue that never starts does not hold the others back', async () => {
    const cfg = { ...withWatch('opus'), chat: { waitMin: 5, minIntervalMin: 30 } };
    const r = await simulate({ cfg, prs: [stopped(7), waitingB(8)], issues: [stopIssue()], works: tells, starts: (n) => n !== 8 });
    assert.ok(count(r.tried, 8) > 1);
    assert.equal(count(r.chat, 7), 1);
    assert.ok(count(r.chat, 50) >= 1);
  });
});

describe('T238: a watch that is switched on but cannot work', () => {
  const plainB = (n) => ({ ...waitingB(n), reviewOpus: false });
  const both = () => withWatch('sonnet', 'opus');
  const noOpus = (routine) => routine !== 'chat-opus';
  test('Opus without a token: a plain risk B change on Sonnet is repeated exactly as if nothing else waited', async () => {
    const alone = await simulate({ cfg: both(), prs: [plainB(8)], token: noOpus });
    assert.equal(alone.chat.length, 2);
    for (const known of [true, false]) {
      for (const other of [{ prs: [plainB(8)], issues: [stopIssue()] }, { prs: [stopped(7), plainB(8)] }]) {
        const r = await simulate({ cfg: both(), token: noOpus, known, ...other });
        assert.deepEqual([r.chat, r.minutes], [alone.chat, alone.minutes]);
      }
    }
  });
  test('a risk B start that fails is tried on although the STOP waits for an Opus without a token', async () => {
    const o = { cfg: both(), token: noOpus, starts: () => false };
    const alone = await simulate({ ...o, prs: [plainB(8)] });
    const r = await simulate({ ...o, prs: [plainB(8)], issues: [stopIssue()] });
    assert.ok(alone.tried.length > 10);
    assert.deepEqual(r.tried, alone.tried);
  });
  test('the same when the provider refuses the Opus Routine; one that only rests is told apart', async () => {
    const now = at(0);
    const row = (http, more = {}) => ({ ts: at(-5).toISOString(), mode: 'live', routine: 'chat-opus', http, tokenMtime: 'm', ...more });
    const state = (entries, mtime = 'm', accounts) => chatWatchOf({ readSecret: () => ({ ok: true, tokenMtime: mtime }), entries, now, accounts }).state('chat-opus');
    assert.equal(state([]), 'ready');
    assert.equal(state([row(401)]), 'refused');
    assert.equal(state([row(401)], 'new'), 'ready', 'a new token');
    assert.equal(state([row(429, { retryAfterTs: at(60).toISOString() })]), 'resting');
    assert.equal(state([row(401, { ucet: 'a' })], 'm', [{ id: 'a' }, { id: 'b' }]), 'ready', 'the second account works');
    assert.equal(chatWatchOf({ readSecret: () => { throw new Error('x'); }, entries: [], now }).state('chat-opus'), 'refused');
  });
  test('the watch has no token: the script writes the message at once, once', async () => {
    for (const cfg of [withWatch('opus'), both(), withWatch('sonnet')]) {
      const r = await simulate({ cfg, prs: [stopped(7)], token: () => false });
      assert.deepEqual([r.posts.map(([n, minute]) => [n, minute]), r.chat], [[[7, 0]], []]);
    }
  });
  test('its starts are never taken: the script writes after the same number of tries', async () => {
    const r = await simulate({ cfg: withWatch('opus'), prs: [stopped(7)], starts: () => false });
    assert.equal(r.posts.length, 1);
    assert.equal(count(r.tried, 7), TELL_TRIES);
  });
  test('Opus used up its tries: one message, and the watch is not woken again even when GitHub hides who wrote it', async () => {
    const r = await simulate({ cfg: withWatch('opus'), prs: [stopped(7)], label: false, login: 'someone-else' });
    assert.deepEqual([r.chat.length, r.posts.length], [TELL_TRIES, 1]);
    const failing = await simulate({ cfg: withWatch('opus'), prs: [stopped(7)], label: false, login: 'someone-else', starts: () => false });
    assert.deepEqual([failing.tried.length, failing.posts.length], [TELL_TRIES, 1]);
  });
  test('the stage ⛔ (also a pause): nothing is written', async () => {
    const r = await simulate({ prs: [stopped(7)], stage: '⛔' });
    assert.equal(r.posts.length, 0);
    assert.ok(r.lines.includes('zpráva člověku: stupeň ⛔ — nic'));
  });
});
