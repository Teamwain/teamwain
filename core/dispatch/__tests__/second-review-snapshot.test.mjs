// T255 (#1574): the snapshot reads the reviews of a change that waits for the second AI, of no other one, and asks GitHub nothing more while the add-on is off. Made-up data, no network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ADDONS } from '#core/addons/catalog.mjs';
import { SERVICES } from '#core/approval/second-review-accounts.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { keyBlocked, outcomeFromSnapshot, resolveResults } from '../dispatch-ledger.mjs';
import { projectSecond, recenzentCandidates, secondOf } from '../dispatch-recenzent.mjs';
import { loadSnapshot } from '../dispatcher-snapshot.mjs';
import { ACTORS, OWNER, REPO, gateRisk, labels, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const SHA = 'e'.repeat(40), OLD = 'c'.repeat(40), BOT = SERVICES.codex.account;
const T0 = Date.parse('2026-12-28T10:00:00Z');
const at = (min) => new Date(T0 + min * 60_000);
const by = (login, body, min) => ({ user: { login }, body, created_at: at(min).toISOString(), updated_at: at(min).toISOString() });
const REPORT = by(OWNER, '## REPORT pro Chat\n- hotovo', -10);
const ASK = by(OWNER, `@codex review\n<!-- teamwain-second-review v1 head=${SHA} -->`, 5);
const review = (min, over = {}) => ({ id: 1, user: { login: BOT }, commit_id: SHA, state: 'COMMENTED', submitted_at: at(min).toISOString(), body: 'Off by one', ...over });
const inline = { id: 2, pull_request_review_id: 1, user: { login: BOT }, body: 'Off by one', diff_hunk: '@@ -1 +1 @@ PATCH' };
const SECOND = { waitMinutes: 120, account: BOT, say: '@codex review' };
const CONFIG = { project: { repo: REPO, defaultBranch: 'main' }, files: {} };
const ASKED = ['/pulls/9/reviews', '/pulls/9/comments'];

/** The snapshot of one change in minute `min` and every read it made. `second` undefined = from the settings of the project, as the Dispatcher calls it. */
async function snapshot({ min = 40, comments = [REPORT, ASK], reviews = [], inlines = [], second, fail = [], pull = {} } = {}) {
  const reads = [];
  const until = (list, key) => list.filter((x) => Date.parse(x[key]) <= at(min).getTime());
  const lists = {
    '/pulls?state=open': [{ number: 9, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repo: { full_name: REPO } }, base: { sha: 'b'.repeat(40) }, ...pull }],
    '/pulls/9/files': [{ filename: 'docs/a.md' }], '/issues/9/comments': until(comments, 'created_at'), '/pulls/9/reviews': until(reviews, 'submitted_at'), '/pulls/9/comments': inlines,
  };
  const gh = {
    repo: REPO,
    paginate: async (p) => { reads.push(p); if (fail.includes(p)) throw new Error('HTTP 502'); return lists[p] ?? []; },
    call: async (m, p) => {
      reads.push(p);
      if (p.endsWith('/status')) return { statuses: [] };
      return p.startsWith('/commits/') ? { sha: SHA, commit: { committer: { date: at(-60).toISOString() } }, parents: [] } : [];
    },
    raw: async (m, p) => { reads.push(p); return { status: 404, ok: false }; },
  };
  const snap = await loadSnapshot(gh, { cfg: { ...loadDispatch(), revize: undefined, repo: REPO }, wq, train: trainConfig(), riskCfg: loadRisk(FIXTURE_PROJECT), runtimeSa: null, repair, releaseLabels,
    config: CONFIG, root: FIXTURE_PROJECT, defaultBranch: 'main', actors: ACTORS, now: at(min), ...(second === undefined ? {} : { second }) });
  return { snap, reads, asked: reads.filter((p) => ASKED.includes(p)) };
}
const chosen = (snap, second = SECOND) => recenzentCandidates(snap, { repair, labels, train: { riskB: { mode: 'tap' } }, gateRisk, actors: ACTORS, secondWait: second }).candidates;
/** The Dispatcher every 10 minutes, a run started in minute 0; the minutes of the next starts. */
async function starts(until, about) {
  let entries = [{ ts: at(0).toISOString(), mode: 'live', druh: 'recenzent', target: 9, key: `recenzent:9:${SHA}:x`, vysledek: 'ceka' }];
  const out = [];
  for (let min = 10; min <= until && !out.length; min += 10) {
    const { snap } = await snapshot({ min, second: SECOND, ...about });
    entries = resolveResults(entries, snap, { now: at(min), inFlightTimeoutMin: 90, outcome: (e, s) => outcomeFromSnapshot(e, s, { actors: ACTORS, second: SECOND }) });
    entries = entries.map((e) => ({ ...e, key: chosen(snap)[0] ? `recenzent:9:${chosen(snap)[0].keyPart}` : e.key })); // the same impulse as the first run
    if (chosen(snap).some((c) => !keyBlocked(entries, `recenzent:9:${c.keyPart}`, { now: at(min), cooldownMin: 30, mode: 'live' }))) out.push(min);
  }
  return out;
}

describe('the answer written as a review', () => {
  test('in minute 10: the review starts in the first round after the cooldown, not after the time to wait', async () => {
    assert.deepEqual(await starts(300, { reviews: [review(10)] }), [30]);
    assert.deepEqual(await starts(300, { reviews: [review(10, { body: '' })], inlines: [inline] }), [30], 'only comments on lines');
    assert.deepEqual(await starts(300, {}), [130], 'no answer: the time runs out');
  });
  test('a review of an older version or of somebody else is no answer', async () => {
    for (const over of [{ commit_id: OLD }, { user: { login: 'stranger' } }, { user: null }]) assert.equal(chosen((await snapshot({ second: SECOND, reviews: [review(10, over)] })).snap).length, 0);
  });
  test('the patch in a comment on a line does not get into the snapshot', async () => {
    const { snap } = await snapshot({ second: SECOND, reviews: [review(10)], inlines: [inline] });
    assert.equal(snap.prs[0].reviewComments.length, 1);
    assert.ok(!JSON.stringify(snap).includes('PATCH'));
  });
  test('reviews that cannot be read: it waits until the time runs out, the snapshot is there', async () => {
    for (const path of ASKED) {
      const about = { fail: [path], reviews: [review(10)] };
      const { snap } = await snapshot({ second: SECOND, ...about });
      assert.deepEqual([snap.prs[0].reviews, snap.prs[0].reviewComments, chosen(snap).length], [undefined, undefined, 0], path);
      assert.deepEqual(await starts(300, about), [130], path);
    }
  });
});

describe('who is asked about', () => {
  test('only a change that waits: a request for this version, no answer and no review yet, the time still runs', async () => {
    assert.deepEqual((await snapshot({ second: SECOND })).asked, ASKED);
    const reviewed = by(OWNER, `## RECENZE — oprav\n<!-- recenzent:${SHA} -->`, 20);
    const not = {
      'nobody asked': { comments: [REPORT] },
      'asked about an older version': { comments: [REPORT, by(OWNER, ASK.body.replace(SHA, OLD), 5)] },
      'asked by a stranger': { comments: [REPORT, by('stranger', ASK.body, 5)] },
      'answered by a comment': { comments: [REPORT, ASK, by(BOT, 'Off by one', 9)] },
      'reviewed already': { comments: [REPORT, ASK, reviewed] },
      'the time ran out': { min: 126 },
      'no draft': { pull: { draft: false } },
    };
    for (const [why, about] of Object.entries(not)) assert.deepEqual((await snapshot({ second: SECOND, ...about })).asked, [], why);
  });
  test('switched off: exactly the reads of today, the same as when nobody asked', async () => {
    const off = (await snapshot({ second: null })).reads;
    assert.deepEqual([off.length, off.filter((p) => p.includes('/9/'))], [11, ['/issues/9/comments', '/pulls/9/files']], 'measured on the Dispatcher before T255');
    assert.deepEqual((await snapshot()).reads, off, 'the settings of the project: the add-on does not run');
    assert.equal((await snapshot({ second: SECOND })).reads.length, off.length + 2);
  });
  test('the settings: the real catalog keeps the add-on off, settings that cannot be read = off', () => {
    const config = { addons: { 'second-ai-review': true }, trust: { actors: ACTORS }, review: { second: { provider: 'codex' } } };
    assert.equal(projectSecond(() => config), null);
    assert.equal(projectSecond(() => { throw new Error('x'); }), null);
    assert.deepEqual(secondOf(config, ADDONS.map((a) => (a.id === 'second-ai-review' ? { ...a, state: 'zkouska' } : a))), SECOND);
  });
});
