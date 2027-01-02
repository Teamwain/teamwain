// T258 (#1581): the one message about a change no AI may review stays one while the note of the tick comes and goes, and it is told only when it really went out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { t } from '#core/i18n/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { runTick } from '../dispatcher-tick.mjs';
import { detectStalls, watchesTick } from '../stall-watch.mjs';
import { flowTick } from '../flow-report.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const T0 = Date.parse('2026-11-13T09:00:00Z');
const at = (min) => new Date(T0 + min * 60_000).toISOString();
const H = 'd'.repeat(40);
const base = loadDispatch();
const train = trainConfig();
const labels = { ready: train.labels.ready, blocked: train.labels.blocked, needsHuman: repair.labels.needsHuman, needsRebase: repair.labels.needsRebase, pripraveno: wq.labels.state.pripraveno, bezi: wq.labels.state.bezi, navrh: wq.labels.state.navrh, slouceno: wq.labels.state.slouceno };
const comment = (id, body, min) => ({ id, user: { login: OWNER }, body, created_at: at(min) });
const REPORT = comment(1, '## REPORT pro Chat — Issue #7\n…', -60);
const prOf = (over = {}) => ({ number: 20, draft: true, title: 'T', body: 'Refs #7', user: OWNER, labels: [], head: { sha: H, repoFull: REPO }, risk: 'B', statuses: [], files: ['src/x.ts'], issueReports: [], acceptShas: [H], headDate: at(-120), created_at: at(-180), comments: [REPORT], ...over });
const reason = (n) => t('dispatch.account.nobodyReviews', { n }, 'cs');
const LIVE = { stallWatch: { enabled: true, minQueue: 0 }, flowWatch: { enabled: true, live: true } };
const accounts = [{ id: 'copilot', adapter: 'github-copilot', secretEnv: 'C_KEY' }, { id: 'claude', adapter: 'claude-routines', secretEnv: 'A_KEY' }];

/** The real tick and both watches, every 20 minutes; `crashAt` = minutes when the process dies after the stall watch, so only what it saved on the way is left; `chatRuns` = minutes of unrelated runs of the Chat watch (each silences its candidates for a while). `reply(min)` = the answer of the notify adapter. */
async function run({ watches = LIVE, until = 400, chatRuns = [], prsAt = () => [prOf()], reply = () => ({ sent: true }), ok = true, crashAt = [] }) {
  const files = { w: {} }; const sent = []; const lines = []; const sections = {}; const noted = [];
  const read = (f) => files[f]; const write = (f, o) => { files[f] = structuredClone(o); };
  const wrote = { ts: at(-180), mode: 'live', druh: 'implementator', target: 7, key: 'implementator:7:x', ucet: 'claude', vysledek: 'uspech', http: 200 };
  const cfg = { ...base, repo: REPO, accounts, roles: undefined, ...watches };
  for (let min = 0; min <= until; min += 20) {
    const now = new Date(T0 + min * 60_000);
    const snap = { now, repo: REPO, issues: [], closedOrMerged: new Set(), prs: prsAt(min), recentPrs: [], captain: { readyCount: 0, lastRunAt: now.toISOString() } };
    const entries = [wrote, ...chatRuns.filter((m) => m <= min).map((m) => ({ ts: at(m), mode: 'live', druh: 'chat', target: 99, key: `chat:99:${m}`, ucet: 'claude', vysledek: 'uspech', http: 200, started: true }))];
    const tick = await runTick({ snap, entries, cfg, wq, mode: 'live', now, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire: async () => ({ http: 200, vysledek: 'ceka', started: true }), releaseLabels, stage: '🟢', train, repair, actors: ACTORS, models: base.models, lang: 'cs', main: 'github-copilot' });
    noted.push(tick.notes.some((n) => n.kind === 'recenze-clovek'));
    const notify = { ok, send: async (text, o) => { const r = reply(min); if (/#2\d\b/u.test(text)) sent.push({ min, text, alert: o.alert, r }); return r; } };
    const sw = await watchesTick({ client: {}, entries, now, watchFile: 'w', read, write, snap, tick, cfg, wq, train, repair, notify, live: true, actors: ACTORS });
    if (crashAt.includes(min)) continue;
    const fl = await flowTick({ snap, tick, stalls: () => detectStalls({ snap, tick, entries, labels, cap: 5, minQueue: 0, actors: ACTORS }), now, prev: read('w').flowWatch, cfg, wq, labels, notify, live: true, actors: ACTORS, save: (st) => write('w', { ...read('w'), flowWatch: st }) });
    lines.push(...sw.lines); sections[min] = fl.section;
    write('w', { ...sw.state, ...(fl.state ? { flowWatch: fl.state } : {}) });
  }
  return { sent, lines, sections, noted, state: files.w };
}
const minutesOf = (r) => r.sent.map((s) => s.min);

test('runs of the Chat watch in between take the note away, the message still comes once and no other row about the change appears', async () => {
  for (const [name, watches] of Object.entries({ live: LIVE, shadow: { ...LIVE, flowWatch: { enabled: true, live: false } }, stallOff: { ...LIVE, stallWatch: { enabled: false } } })) {
    const r = await run({ watches, chatRuns: [100, 200] });
    assert.ok(r.noted.includes(false) && r.noted.at(-1), `${name}: the note went away and came back`);
    assert.deepEqual(minutesOf(r), [20], `${name}: ${JSON.stringify(r.sent)}`);
    assert.ok(r.sent[0].text.includes(reason(20)), name);
    assert.ok(!Object.values(r.sections).some((s) => s.includes('#20')), name);
  }
});

test('the note is gone when the limit passes: the message comes on time and with the reason', async () => {
  const r = await run({ chatRuns: [10], until: 60, prsAt: () => [prOf()] });
  assert.deepEqual(r.noted.slice(0, 2), [true, false]);
  assert.deepEqual(minutesOf(r), [20]);
  assert.ok(r.sent[0].text.includes(reason(20)));
});

test('a held change is let go by a review, a chat-ok, a new head, a blocking label, ready and a merge; an older review or a stranger does not do it', async () => {
  const heldAt = async (over) => { const r = await run({ chatRuns: [30], until: 40, prsAt: (min) => (min < 40 ? [prOf()] : over ? [prOf(over)] : []) }); assert.equal(r.noted.at(-1), false); return Object.keys(r.state.stallWatch.person ?? {}).length === 1; };
  assert.equal(await heldAt({}), true);
  assert.equal(await heldAt({ comments: [REPORT, comment(2, '## RECENZE — oprav (Chat)', -90)] }), true);
  assert.equal(await heldAt({ comments: [REPORT, { ...comment(2, '## RECENZE — OK', 35), user: { login: 'stranger' } }] }), true);
  assert.equal(await heldAt({ comments: [REPORT, comment(2, '## RECENZE — oprav (Chat)', 35)] }), false);
  for (const wait of ['## RECENZE (Chat) — čeká na nezávislou kontrolu', '## RECENZE — čeká na review-sha (Dispečer)', '## REVIEW — waiting for review-sha']) assert.equal(await heldAt({ comments: [REPORT, comment(2, `${wait}\n\ntext`, 35)] }), true, wait);
  assert.equal(await heldAt({ comments: [REPORT, comment(2, '## RECENZE (Chat) — čeká na nezávislou kontrolu', 34), comment(3, '## RECENZE — oprav (Chat)', 35)] }), false);
  assert.equal(await heldAt({ comments: [REPORT, comment(2, '## RECENZE — oprav (Chat)\n\n## RECENZE — čeká na review-sha', 35)] }), false, 'only the first line decides');
  assert.equal(await heldAt({ docsVerifyDone: false, prTestsDone: false, comments: [REPORT, comment(2, `## RECENZE — OK (Chat, riziko B)\n\n<!-- chat-ok:${H} -->`, 35)] }), false);
  assert.equal(await heldAt({ head: { sha: 'e'.repeat(40), repoFull: REPO } }), false);
  assert.equal(await heldAt({ labels: [labels.blocked] }), false);
  assert.equal(await heldAt({ labels: [labels.ready] }), false);
  assert.equal(await heldAt(null), false);
});

test('a returned error is not a sent message: it is tried again until it goes out; a partly delivered one is not repeated', async () => {
  const failed = await run({ until: 200, reply: (min) => (min < 60 ? { sent: false, error: 'HTTP 502' } : { sent: true }) });
  assert.deepEqual(minutesOf(failed), [20, 40, 60]);
  assert.equal(failed.lines.filter((l) => l.includes('HTTP 502')).length, 2);
  assert.deepEqual(minutesOf(await run({ until: 200, reply: () => ({ sent: false, error: 'target 2 (slack): HTTP 502', delivered: 0 }) })), [20, 40, 60, 80, 100, 120, 140, 160, 180, 200]);
  assert.deepEqual(minutesOf(await run({ until: 200, reply: () => ({ sent: false, error: 'target 2 (slack): HTTP 502', delivered: 1 }) })), [20]);
});

test('the flow watch leaves the change out only when the stall watch reports it', async () => {
  const shadow = { stallWatch: { enabled: false }, flowWatch: { enabled: true, live: false } };
  const r = await run({ watches: shadow, until: 100 });
  assert.deepEqual(r.sent, []);
  assert.match(r.sections[100], /#20/);
  const noChannel = await run({ until: 100, ok: false });
  assert.match(noChannel.sections[100], /#20/);
  assert.doesNotMatch((await run({ until: 100 })).sections[100], /#20/);
});

test('more changes than rows: everyone is told once with its number and reason, the rest in the next message', async () => {
  const numbers = Array.from({ length: 10 }, (_, i) => 20 + i);
  const r = await run({ until: 200, chatRuns: [30], prsAt: () => numbers.map((number) => prOf({ number })) });
  assert.deepEqual(minutesOf(r), [20, 40]);
  for (const n of numbers) assert.equal(r.sent.filter((s) => s.text.includes(reason(n))).length, 1, `#${n}`);
});

test('an error of the stall watch leaves the change to the flow watch', async () => {
  const tick = { candidates: [], notes: [{ kind: 'recenze-clovek', target: 20, text: reason(20) }] };
  const args = { client: {}, entries: [], now: new Date(T0), watchFile: 'w', read: () => ({}), write: () => {}, snap: { issues: [], prs: [prOf()] }, tick, cfg: LIVE, train, repair, notify: { ok: true, send: async () => ({ sent: true }) }, live: true, actors: ACTORS };
  await watchesTick({ ...args, wq });
  assert.deepEqual([...tick.person.keys()], [20]);
  const r = await watchesTick({ ...args, wq: { ...wq, limits: undefined } });
  assert.ok(r.lines.some((l) => l.includes('chyba')));
  assert.equal(tick.person.size, 0);
});

test('T270: a review that only waits for an independent check comes before the message: the person still gets the real reason, once', async () => {
  const waiting = comment(2, '## RECENZE (Chat) — čeká na nezávislou kontrolu\n\ntext', 10);
  const r = await run({ until: 200, prsAt: (min) => [min < 10 ? prOf() : prOf({ comments: [REPORT, waiting] })] });
  assert.deepEqual(r.noted.slice(0, 2), [true, true], 'the review leaves the note of the tick in place');
  assert.deepEqual(minutesOf(r), [20]);
  assert.ok(r.sent[0].text.includes(reason(20)));
});

test('T270: the waiting review comes before the first run of the Dispatcher: the same message, with the reason and not as a wait for chat-ok', async () => {
  const waiting = comment(2, '## RECENZE (Chat) — čeká na nezávislou kontrolu\n\ntext', -30);
  const r = await run({ until: 200, prsAt: () => [prOf({ comments: [REPORT, waiting] })] });
  assert.equal(r.noted[0], true);
  assert.deepEqual(minutesOf(r), [20], JSON.stringify(r.sent));
  assert.ok(r.sent[0].text.includes(reason(20)));
  assert.ok(!Object.values(r.sections).some((s) => s.includes('#20')), 'no other row about the change');
});

test('T270: our own heading that hands risk B to the Chat decides nothing: the person gets the real reason once, before and after the first run', async () => {
  for (const id of ['cs', 'en'].map((l) => emit('review.riskB', l))) for (const [when, min] of [['before', -30], ['after', 10]]) {
    const handed = comment(2, `${id}\n<!-- recenzent:${H} -->\n\ntext`, min);
    const r = await run({ until: 200, prsAt: (m) => [prOf({ comments: m < min ? [REPORT] : [REPORT, handed] })] });
    assert.deepEqual(r.noted.slice(0, 2), [true, true], `${id}, ${when}`);
    assert.deepEqual(minutesOf(r), [20], `${id}, ${when}: ${JSON.stringify(r.sent)}`);
    assert.ok(r.sent[0].text.includes(reason(20)), `${id}, ${when}`);
    assert.ok(!Object.values(r.sections).some((s) => s.includes('#20')), `${id}, ${when}: no other row about the change`);
  }
});

test('T270: the process dies after a save on the way (of the person rows, of the other rows): the held change is not forgotten and nobody gets a second message', async () => {
  const other = prOf({ number: 30, draft: false, labels: [labels.ready] });
  // the person rows are saved at 20 (the message); the other rows at 40 (#30 is new there). The note is missing right after the crash.
  for (const [name, args] of Object.entries({
    person: { crashAt: [20], chatRuns: [30] },
    others: { crashAt: [40], chatRuns: [50], prsAt: (min) => (min < 40 ? [prOf()] : [prOf(), other]) },
  })) {
    const r = await run({ until: 200, ...args });
    const after = args.crashAt[0] / 20 + 1;
    assert.deepEqual([r.noted[after], r.noted.at(-1)], [false, true], name);
    assert.deepEqual(minutesOf(r), [20], `${name}: ${JSON.stringify(r.sent)}`);
  }
});
