// T258 (#1581): a change no AI may review gives a person exactly one message with the reason, whichever watch owns the notify channel. Both watches run in a row as in dispatcher.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t } from '#core/i18n/index.mjs';
import { detectStalls, watchesTick } from '../stall-watch.mjs';
import { flowTick } from '../flow-report.mjs';

const ACTORS = ['OwnerBot'];
const T0 = Date.parse('2026-11-13T09:00:00Z'); // 10:00 in Prague
const SHA = 'abcdef1234567';
const REASON = t('dispatch.account.nobodyReviews', { n: 20 }, 'cs');
const labels = { ready: 'ready-to-ship', blocked: 'ship-blocked', needsHuman: 'needs-human', needsRebase: 'needs-rebase', pripraveno: 'prompt:pripraveno', bezi: 'prompt:bezi', navrh: 'prompt:navrh', slouceno: 'prompt:slouceno' };
const wq = { labels: { state: { bezi: labels.bezi, pripraveno: labels.pripraveno, navrh: labels.navrh } }, limits: { maxParallelSessions: 5 } };
const ready = Array.from({ length: 5 }, (_, i) => ({ number: 100 + i, labels: ['prompt', labels.pripraveno] }));
const chatOk = { user: { login: 'OwnerBot' }, body: `## RECENZE — OK\n<!-- chat-ok:${SHA} -->`, created_at: new Date(T0 - 3600_000).toISOString() };
const pr = (over = {}) => ({ number: 20, labels: [], draft: true, head: { sha: SHA }, comments: [chatOk], created_at: new Date(T0 - 3600_000).toISOString(), ...over });
const NOTES = [{ kind: 'recenze-clovek', target: 20, text: REASON }, { kind: 'ceka-na-chat', target: 20 }];

/** The two watches at the given minutes; returns what went to the notify channel about change #20 (the queue of the fixture stands too, that is another message) and what watch.json held at that moment. */
async function run({ cfg, minutes, prAt = () => pr(), notesAt = () => NOTES, routing, fail = () => false }) {
  const files = { w: {} }; const sent = [];
  const read = (f) => files[f]; const write = (f, o) => { files[f] = o; };
  for (const min of minutes) {
    const now = new Date(T0 + min * 60_000);
    const notify = { ok: true, send: async (text, o) => { if (fail(min)) throw new Error('down'); if (/#20\b/u.test(text)) sent.push({ min, text, alert: o.alert, saved: read('w').stallWatch }); } };
    const snap = { issues: ready, prs: [prAt(min)] };
    const tick = { candidates: [{ druh: 'implementator', target: 100 }], notes: notesAt(min) };
    const w = { ...wq, ...(routing ? { notifyRouting: routing } : {}) };
    const sw = await watchesTick({ client: {}, entries: [], now, watchFile: 'w', read, write, snap, tick, cfg, wq: w, train: { labels }, repair: { labels }, notify, live: true, actors: ACTORS });
    const fl = await flowTick({ snap, tick, stalls: () => detectStalls({ snap, tick, entries: [], labels, cap: 5, actors: ACTORS }), now, prev: read('w').flowWatch, cfg, wq: w, labels, notify, live: true, actors: ACTORS, save: (st) => write('w', { ...read('w'), flowWatch: st }) });
    write('w', { ...sw.state, ...(fl.state ? { flowWatch: fl.state } : {}) }); // as dispatcher.mjs writes watch.json
  }
  return { sent, state: files.w };
}
const MINUTES = [0, 15, 30, 45, 61, 90, 121, 240, 400, 1500, 2900];
const stallWatch = { enabled: true, minQueue: 5, limits: {} };

test('exactly one message with the reason: flow watch live, off, in shadow, stall watch off, state-issue routing', async () => {
  const live = { enabled: true, live: true };
  const cases = {
    live: { cfg: { stallWatch, flowWatch: live } },
    shadow: { cfg: { stallWatch, flowWatch: { enabled: true, live: false } } },
    flowOff: { cfg: { stallWatch, flowWatch: { enabled: false, live: true } } },
    stallOff: { cfg: { stallWatch: { enabled: false }, flowWatch: live } },
    noStallSection: { cfg: { flowWatch: live } },
    stateIssue: { cfg: { stallWatch, flowWatch: live }, routing: { watches: 'state-issue', escalateAfterMin: 60 } },
    stateIssueShadow: { cfg: { stallWatch, flowWatch: { enabled: true, live: false } }, routing: { watches: 'state-issue', escalateAfterMin: 60 } },
  };
  for (const [name, c] of Object.entries(cases)) {
    const { sent } = await run({ ...c, minutes: MINUTES });
    assert.equal(sent.length, 1, `${name}: ${JSON.stringify(sent)}`);
    assert.equal(sent[0].min, 30, name);
    assert.ok(sent[0].text.includes(REASON), name);
    assert.equal(sent[0].alert, 'ceka-na-vlastnika', name);
  }
});

test('both watches off = no message; a failed sending is repeated once', async () => {
  assert.deepEqual((await run({ cfg: { stallWatch: { enabled: false }, flowWatch: { enabled: false } }, minutes: MINUTES })).sent, []);
  const { sent } = await run({ cfg: { stallWatch, flowWatch: { enabled: true, live: true } }, minutes: MINUTES, fail: (min) => min === 30 });
  assert.deepEqual(sent.map((s) => s.min), [45]);
});

test('a new head is a new message; a label for a person already on the change leaves it to the ordinary report', async () => {
  const cfg = { stallWatch, flowWatch: { enabled: true, live: true } };
  const heads = await run({ cfg, minutes: [0, 30, 60, 90, 120], prAt: (min) => pr({ head: { sha: min < 60 ? SHA : 'fedcba7654321' } }) });
  assert.deepEqual(heads.sent.map((s) => s.min), [30, 90]);
  const labelled = await run({ cfg, minutes: [0, 31], prAt: () => pr({ labels: [labels.needsHuman] }) });
  assert.equal(labelled.sent.length, 1);
  assert.ok(!labelled.sent[0].text.includes(REASON));
});

test('the state of other stalls survives next to the person row, and nothing stays after the review', async () => {
  const cfg = { stallWatch, flowWatch: { enabled: true, live: false } };
  const snapPr = (min) => (min < 60 ? pr() : pr({ comments: [{ ...chatOk, body: '## RECENZE — oprav', created_at: new Date(T0 + 50 * 60_000).toISOString() }] })); // a review came
  const { state, sent } = await run({ cfg, minutes: [0, 30, 60, 90], prAt: snapPr, notesAt: (min) => (min < 60 ? NOTES : [{ kind: 'ceka-na-chat', target: 20 }]) });
  assert.deepEqual(sent.map((s) => [s.min, s.alert]), [[30, 'ceka-na-vlastnika'], [90, null]]);
  assert.deepEqual(state.stallWatch.notified, ['ceka-na-chat:20:abcdef12']);
});

test('the state saved before each of the two messages of one tick holds both parts (a crash in between repeats nothing)', async () => {
  const files = { w: {} }; const saved = [];
  const read = (f) => files[f]; const write = (f, o) => { files[f] = o; };
  const snap = { issues: ready, prs: [pr(), pr({ number: 21, comments: [], labels: [labels.blocked] })] };
  const cfg = { stallWatch, flowWatch: { enabled: false } };
  const at = (min, prs = snap.prs) => watchesTick({ client: {}, entries: [], now: new Date(T0 + min * 60_000), watchFile: 'w', read, write, snap: { ...snap, prs }, tick: { candidates: [{ druh: 'implementator' }], notes: NOTES }, cfg, wq, train: { labels }, repair: { labels }, notify: { ok: true, send: async () => { saved.push(read('w').stallWatch); } }, live: true, actors: ACTORS });
  await at(0); await at(25); await at(31);
  const [person, blocked] = ['recenze-clovek:20:abcdef12', 'blokovane:21:abcdef12'];
  assert.deepEqual(saved.map((s) => [Object.keys(s.first).sort(), [...s.notified].sort()]), [[[blocked, person], [person]], [[blocked, person], [blocked, person]]]);
});
