// T154: the hourly task waits for the person instead of ending. What counts as "the person did their part", how long it waits, and that a silent GitHub never keeps it for ever.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ackBody, ackMarker } from '#core/dispatch/ack.mjs';
import { IDEA_ASK_MARK, IDEA_DONE_MARK, LISTENS_MARK } from '#core/human/constants.mjs';
import { BLIND_MAX, CHUNK_MS, LOOK_MS, changeLook, ideaLook, isListening, taskLook, waitFor, waitUntil } from '../wait.mjs';
import { main } from '../bin/wait.mjs';
import { renderQuestion } from '../format.mjs';

const ACTORS = ['alice'], ASKED = '2026-12-28T08:07:00Z';
const by = (login, body, more = {}) => ({ id: 1, user: { login, type: 'User' }, created_at: ASKED, updated_at: ASKED, body, ...more });
const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
const idea = (...comments) => ({ issue: { number: 4, state: 'open', labels: [] }, comments });
const ask = by('alice', `${IDEA_ASK_MARK}\nWho will see it?`);
const later = { id: 2, created_at: '2026-12-28T08:09:00Z', updated_at: '2026-12-28T08:09:00Z' };

describe('what the project says', () => {
  test('a question: waiting until a trusted person answers; a stranger, a bot and another question of the AI are no answer', () => {
    assert.deepEqual(ideaLook(idea(ask), ACTORS), { state: 'waiting', since: ASKED, asked: ask });
    assert.equal(ideaLook(idea(ask, by('alice', 'only the team', later)), ACTORS).state, 'done');
    for (const c of [by('mallory', 'yes', later), by('github-actions[bot]', 'yes', { ...later, user: { login: 'github-actions[bot]', type: 'Bot' } })]) assert.equal(ideaLook(idea(ask, c), ACTORS).state, 'waiting', c.user.login);
    assert.equal(ideaLook(idea(ask, by('mallory', `${IDEA_ASK_MARK}\nmine`, later)), ACTORS).since, ASKED, 'the question of a stranger does not make the wait longer');
    const again = by('alice', `${IDEA_ASK_MARK}\nAnd who else?`, later);
    assert.deepEqual(ideaLook(idea(ask, again), ACTORS), { state: 'waiting', since: later.created_at, asked: again });
  });
  test('a plan: only the word of the person counts, thanks or a comment of the AI under their name do not', () => {
    const plan = by('alice', `${IDEA_ASK_MARK}\n<!-- teamwain-connections v1 -->\n<!-- teamwain-plan v1 -->\n**We will build this**`);
    assert.equal(ideaLook(idea(plan), ACTORS).state, 'waiting');
    assert.equal(ideaLook(idea(plan, by('alice', 'Thanks!', later)), ACTORS).state, 'waiting');
    assert.equal(ideaLook(idea(plan, by('alice', 'yes', { ...later, performed_via_github_app: { id: 1, slug: 'claude' } })), ACTORS).state, 'waiting');
    assert.equal(ideaLook(idea(plan, by('alice', 'yes', later)), ACTORS).state, 'done');
  });
  test('nothing to wait for: never asked, the tasks are made, closed, gone, moved', () => {
    for (const got of [idea(), idea(by('mallory', `${IDEA_ASK_MARK}\n?`)), idea(ask, by('alice', `${IDEA_DONE_MARK}\n5 steps`, later)), { ...idea(ask), issue: { number: 4, state: 'closed' } }, { issue: { number: 4, gone: true }, comments: [] }, { issue: { number: 4, moved: true }, comments: [] }]) assert.equal(ideaLook(got, ACTORS).state, 'nothing');
  });
  test('a change: waits after the review let it through, done when it is merged or returned with words, in both languages of the heading', () => {
    const pr = (state, ...comments) => ({ issue: { number: 9, state, pull_request: {} }, comments });
    for (const [ok, fix] of [['## RECENZE — schváleno', '## RECENZE — oprav'], ['## REVIEW — approved', '## REVIEW — changes requested']]) {
      assert.deepEqual(changeLook(pr('open', by('alice', ok)), ACTORS), { state: 'waiting', since: ASKED });
      assert.equal(changeLook(pr('closed', by('alice', ok)), ACTORS).state, 'done');
      assert.equal(changeLook(pr('open', by('alice', ok), by('alice', `${fix}\nbigger letters`, later)), ACTORS).state, 'done');
      assert.equal(changeLook(pr('open', by('alice', ok), by('mallory', `${fix}\nno`, later)), ACTORS).state, 'waiting');
    }
    assert.equal(changeLook(pr('open'), ACTORS).state, 'nothing');
    assert.equal(changeLook(idea(by('alice', '## REVIEW — approved')), ACTORS).state, 'nothing', 'an issue is no change');
  });
  test('a task: waits for the consent to its start', () => {
    const states = { navrh: 'prompt:draft', pripraveno: 'prompt:ready' }, task = (state, ...labels) => ({ issue: { number: 5, state, created_at: ASKED, labels: labels.map((name) => ({ name })) }, comments: [] });
    assert.deepEqual(['prompt:draft', 'prompt:ready', 'prompt:running'].map((l) => taskLook(task('open', l), states).state), ['waiting', 'done', 'nothing']);
    assert.equal(taskLook(task('closed', 'prompt:draft'), states).state, 'nothing');
  });
});

describe('how long', () => {
  test('ten minutes before the next run; a run started by hand does not cut the wait short; nothing known = an hour', () => {
    const cases = [['08:07', [4], '08:54'], ['08:07', [4, 12], '08:54'], ['08:16', [12, 4], '08:54'], ['08:44', [4], '08:54'], ['08:07', [], '08:57'], ['08:07', [NaN, 60, -1], '08:57'], ['23:50', [5], '23:55']];
    for (const [at, minutes, until] of cases) assert.equal(hhmm(waitUntil(`2026-12-28T${at}:00Z`, minutes)), until, `${at} ${minutes}`);
  });
  /** A clock that only moves when the command sleeps; `looks` = what the project says, the last one stays. */
  const run = async (looks, { from = '2026-12-28T08:08:00Z', minutes = [4], slow = 0 } = {}) => {
    let at = Date.parse(from), n = 0;
    const word = await waitFor({ minutes, now: () => at, sleep: async (ms) => { at += ms; }, look: async () => { at += slow; return [looks[Math.min(n++, looks.length - 1)]].flat(); } });
    return { word, looks: n, took: at - Date.parse(from) };
  };
  const waiting = { state: 'waiting', since: ASKED };
  test('go within one look after the answer; one call never outlives its limit; end before the next run', async () => {
    assert.deepEqual(await run([waiting, waiting, { state: 'done', since: ASKED }]), { word: 'go', looks: 3, took: 2 * LOOK_MS });
    const idle = await run([waiting]);
    assert.equal(idle.word, 'again');
    assert.ok(idle.took <= CHUNK_MS && idle.took > CHUNK_MS - 2 * LOOK_MS, String(idle.took));
    assert.ok(CHUNK_MS + 20_000 < 5 * 60_000, 'fits into the five minutes the routine gives the command');
    assert.deepEqual(await run([waiting], { from: '2026-12-28T08:54:00Z' }), { word: 'end', looks: 1, took: 0 });
    assert.equal((await run([{ state: 'nothing', since: null }])).word, 'end');
  });
  test('more than one question: the first answer is enough, one that is settled or too old does not end the wait for the others', async () => {
    const done = { state: 'done', since: ASKED }, none = { state: 'nothing', since: null }, old = { state: 'waiting', since: '2026-12-28T06:00:00Z' };
    assert.deepEqual(await run([[waiting, waiting], [waiting, done]]), { word: 'go', looks: 2, took: LOOK_MS });
    assert.equal((await run([[none, old, waiting]])).word, 'again');
    assert.equal((await run([[none, old]])).word, 'end');
    assert.equal((await run([[null, waiting]])).word, 'again', 'one that cannot be read does not blind the others');
  });
  test('GitHub that does not answer: one gap is no end, a row of them is', async () => {
    assert.equal((await run([null, waiting, null, { state: 'done', since: ASKED }])).word, 'go');
    assert.deepEqual(await run([null]), { word: 'end', looks: BLIND_MAX, took: (BLIND_MAX - 1) * LOOK_MS });
    const hangs = await run([null], { slow: 60_000 }); assert.equal(hangs.word, 'end', 'it hangs: not one word in the whole call'); assert.ok(hangs.looks < BLIND_MAX);
    assert.equal((await run([waiting, null], { slow: 60_000 })).word, 'again', 'it said something at least once');
  });
});

describe('the command', () => {
  const call = async (argv, got) => {
    const lines = [], seen = [];
    const code = await main(argv, { write: (s) => lines.push(s), config: { trust: { actors: ACTORS } }, states: { navrh: 'd', pripraveno: 'r' }, fetch: async (...a) => { seen.push(a); return got; }, now: () => Date.parse('2026-12-28T08:10:00Z'), sleep: async () => { throw new Error('no sleep here'); } });
    return { code, lines, seen };
  };
  test('prints one word and reads only the issue it was given', async () => {
    assert.deepEqual(await call(['--repo', 'acme/demo', '--minutes', '4,12', '--idea', '4'], idea(ask, by('alice', 'the team', later))), { code: 0, lines: ['go'], seen: [['acme/demo', 4]] });
    assert.deepEqual((await call(['--repo', 'acme/demo', '--minutes', '4,', '--change', '4'], idea(ask))).lines, ['end']);
    assert.deepEqual((await call(['--repo', 'acme/demo', '--task', '4'], { issue: { state: 'open', created_at: ASKED, labels: ['r'] }, comments: [] })).lines, ['go']);
  });
  test('everything the run waits for in one command', async () => {
    const seen = [], lines = [];
    assert.equal(await main(['--repo', 'acme/demo', '--minutes', '4', '--idea', '4', '--idea', '7', '--change', '9'], { write: (s) => lines.push(s), config: { trust: { actors: ACTORS } }, fetch: async (_, n) => { seen.push(n); return n === 7 ? idea(ask, by('alice', 'the team', later)) : idea(ask); }, now: () => Date.parse('2026-12-28T08:10:00Z'), sleep: async () => { throw new Error('one answer is enough'); } }), 0);
    assert.deepEqual([lines, seen], [['go'], [4, 7, 9]]);
    const many = await call(['--repo', 'acme/demo', ...Array.from({ length: 12 }, (_, n) => ['--idea', String(n + 1)]).flat()], idea(ask, by('alice', 'the team', later))); assert.deepEqual([many.code, many.lines, many.seen.length], [0, ['go'], 10], 'the rest waits for the next run');
  });
  test('a project that cannot be read = one line and 1, never a crash', async () => {
    const lines = [];
    assert.equal(await main(['--repo', 'acme/demo', '--idea', '4'], { write: (s) => lines.push(s), config: { trust: { actors: ACTORS } }, fetch: async () => { throw new Error('no network\nstack'); } }), 1);
    assert.deepEqual(lines, ['CHYBA: no network']);
  });
  test('wrong arguments = 2 and nothing is read', async () => {
    for (const argv of [[], ['--repo', 'acme/demo'], ['--repo', 'acme/demo', '--idea', 'x'], ['--repo', 'acme', '--idea', '4'], ['--repo', 'acme/demo', '--idea', '4', '--forever', '1']]) {
      const r = await call(argv, idea(ask));
      assert.deepEqual([r.code, r.seen.length], [2, 0], argv.join(' '));
    }
  });
});

describe('the instant confirmation promises a start only while somebody listens', () => {
  const listens = by('alice', `${IDEA_ASK_MARK}\nWho will see it?\n\n${LISTENS_MARK}\nI am waiting for your answer now.`), answer = by('alice', 'the team', later);
  const at = (now, comments, labels = ['teamwain:idea', 'teamwain:ceka-na-info']) => isListening({ issue: { number: 4, state: 'open', labels: labels.map((name) => ({ name })) }, comments, actors: ACTORS, minute: 4, now: new Date(now) });
  const SOON = '2026-12-28T08:30:00Z';
  test('from the question to ten minutes before the next run', () => {
    assert.equal(at(SOON, [listens, answer]), true);
    for (const late of ['2026-12-28T08:54:00Z', '2026-12-28T12:00:00Z']) assert.equal(at(late, [listens, answer]), false, late);
  });
  test('no promise: a task of an older version asked (no mark), nothing was answered, a stranger, a question in a task', () => {
    const older = by('alice', `${IDEA_ASK_MARK}\nWho?\n\nWhen you answer, I continue at 09:04 at the latest. Want it now? https://claude.ai/code/routines → task teamwain-demo → Run now.`);
    assert.equal(at(SOON, [older, answer]), false);
    assert.equal(at(SOON, [listens]), false);
    assert.equal(at(SOON, [listens, by('mallory', 'the team', later)]), false);
    assert.equal(at(SOON, [listens, answer], ['prompt', 'teamwain:ceka-na-info']), false);
    assert.equal(at(SOON, [older, by('alice', `mine ${LISTENS_MARK}`, later)]), false, 'the mark counts only in the question');
  });
  test('thanks under a plan are no answer, also here', () => {
    const plan = by('alice', `${renderQuestion({ links: [], questions: [], plan: { does: ['Days off'], who: 'you', data: 'names', undo: 'a trash', check: 'made-up names', flows: 'Reads nothing from elsewhere and sends nothing.', steps: ['a list'], not: [] } }, { files: 0, lang: 'en' })}\n\n${LISTENS_MARK}\nI am waiting for your answer now and start right after it. If you answer later, I continue within the hour.`);
    assert.equal(at(SOON, [plan, by('alice', 'Thanks!', later)]), false);
    assert.equal(at(SOON, [plan, by('alice', 'Yes, build it', later)]), true, 'the two lines behind the plan change nothing about it');
  });
  test('the words: no time and nobody is sent anywhere', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const text = ackBody({ key: 'comment:2', now: new Date(ASKED), minute: 4, lang, listening: true });
      assert.ok(text.startsWith(`${ackMarker('comment:2')}\n✓ `), lang);
      assert.doesNotMatch(text, /Run now|\d\d:\d\d|https/);
    }
  });
});
