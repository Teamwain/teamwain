// T194 (#1400): the optional question about the time never holds the build and never touches the plan: it stands behind the "yes", under the comment that the building has started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ideaState } from '#core/dispatch/dispatch-zadavatel.mjs';
import { hourInWindow, windowOfConfig } from '#core/dispatch/ai-mode.mjs';
import { LOOK_HOUR, TIME_MARKS, timeQuestion } from '#core/story/saved.mjs';
import { CONFIG, askAfter, askBefore, at, clientFor, person, plan as storyPlan, smooth } from '../../story/__tests__/fixtures.mjs';
import { main } from '../bin/connections.mjs';
import { connectionState, mayBuild } from '../state.mjs';
import { ACTORS, comment, idea, question } from './fixture.mjs';

const PLAN = { does: ['Eviduje zakázky'], who: 'Jen já.', data: 'Názvy.', undo: 'Koš.', check: 'Zkusím to.', flows: 'Nic nečte ani neposílá.', steps: ['Seznam'], not: [] };
const IDEA = idea({ body: 'Chci appku na zakázky' }), config = { plan: { first: true }, project: { language: 'cs' }, trust: { actors: ACTORS } };
const asked = question(1, {}, { plan: PLAN }), YES = comment(2, 'Ano, postavit'), DONE = comment(3, `<!-- teamwain-idea v1 done -->\nRozdělil jsem to.\n\n${timeQuestion('before', 'cs')}\n`);
const state = (comments) => connectionState(IDEA, comments, ACTORS, { plan: true });

async function time(comments, project = config, { world = smooth(), refuse, repo = ['--repo', CONFIG.project.repo] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'time-')), out = [], file = (name, data) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(data)); return p; };
  try { const code = await main(['time', ...repo, '--issue', file('i.json', IDEA), '--comments', file('c.json', comments)], { write: (s) => out.push(s), config: project, wq: { labels: { prompt: 'prompt' } }, client: clientFor(world, { refuse }) }); return [code, ...out]; } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('asked once, only behind the "yes" to a plan', async () => {
  for (const lang of ['cs', 'en', 'de']) assert.deepEqual(await time([asked, YES], { ...config, project: { language: lang } }), [0, timeQuestion('before', lang)]);
  for (const comments of [[], [asked], [asked, comment(2, 'Má to být jinak')], [asked, YES, DONE]]) assert.deepEqual(await time(comments), [0]);
  assert.deepEqual(await time([asked, YES], { ...config, plan: undefined }), [0], 'a project that builds without a plan');
});

test('a further idea is not asked again, and nobody is asked when that is not known', async () => {
  const world = smooth(); world.comments[5].push(askBefore(41));
  assert.deepEqual(await time([asked, YES], { ...config, trust: { actors: [...ACTORS, ...CONFIG.trust.actors] } }, { world }), [0]);
  assert.deepEqual(await time([asked, YES], config, { refuse: (p) => p === '/issues' }), [0]);
  const [code, said] = await time([asked, YES], config, { repo: [] }); assert.equal(code, 1); assert.match(said, /^CHYBA:/);
});

test('no answer, a number or any other word: the build goes on, the plan and its print are the same', () => {
  const before = state([asked, YES, comment(3, '<!-- teamwain-idea v1 done -->')]);
  assert.equal(mayBuild(before), true);
  for (const more of [[], ['3 hodiny týdně'], ['nevím'], ['hodně, a chci to jinak']]) {
    const comments = [asked, YES, DONE, ...more.map((x, i) => comment(4 + i, x))];
    assert.deepEqual(state(comments), before, String(more));
    assert.equal(ideaState({ ...IDEA, comments }, ACTORS).state, 'done');
  }
  assert.equal(state([asked, YES, comment(3, '3 hodiny týdně')]).state, 'changed', 'why the question must not stand under the plan');
  assert.ok(!asked.body.includes('teamwain-time'));
});

test('the month: `none`, or the idea and the whole comment; read once a day and only where a plan is confirmed first', async () => {
  const w = smooth(); w.comments[5] = [storyPlan(10), person(30, 'ano'), askBefore(40)];
  const month = async (now, { project = { ...CONFIG, plan: { first: true } }, argv = ['month', '--repo', CONFIG.project.repo], ...o } = {}) => { const out = [], client = clientFor(w, o), code = await main(argv, { write: (s) => out.push(s), config: project, train: {}, wq: { labels: { prompt: 'prompt' } }, client, now }); return { code, out, calls: client.calls.length }; };
  const day = new Date(Date.parse(at(130)) + 31 * 86_400_000).setUTCHours(LOOK_HOUR, 5), early = new Date(Date.parse(at(130)) + 20 * 86_400_000).setUTCHours(LOOK_HOUR);
  const due = await month(day);
  assert.deepEqual([due.code, due.out], [0, [`ask 5\n${TIME_MARKS.after}\nAppka běží měsíc. Jak dlouho to trvá teď? Stačí jedno číslo a za jak dlouho (denně, týdně, měsíčně).`]]);
  assert.ok(due.calls <= 6, `few requests: ${due.calls}`);
  assert.deepEqual((await month(early)).out, ['none']);
  for (const quiet of [await month(day + 3_600_000), await month(day, { project: CONFIG })]) assert.deepEqual([quiet.out, quiet.calls], [['none'], 0]);
  w.comments[5].push(askAfter(50_000)); const settled = await month(day); assert.deepEqual([settled.out, settled.calls], [['none'], 2], 'asked already: only the ideas and the comments are read');
  for (const argv of [['month'], ['month', '--repo', 'x'], ['month', '--idea', 'a/b']]) { const bad = await month(day, { argv }); assert.equal(bad.code, 1); assert.match(bad.out[0], /^CHYBA:/); }
});

test('the month is looked at exactly once a day of the project, in an hour in which the hourly task runs', async () => {
  const HOUR = 3_600_000, w = smooth(); w.comments[5] = [storyPlan(10), person(30, 'ano'), askBefore(40)];
  // [time zone, ai.window, the local hour, the first hour (UTC) of a local day, hours of that day]
  const cases = [
    ['Europe/Prague', undefined, 9, '2027-02-09T23:00:00Z', 24], ['Europe/Prague', 'always', 9, '2027-02-09T23:00:00Z', 24],
    ['America/New_York', { from: 7, to: 22 }, 9, '2027-02-10T05:00:00Z', 24], ['America/Los_Angeles', { from: 7, to: 22 }, 9, '2027-02-10T08:00:00Z', 24],
    ['Europe/Prague', { from: 22, to: 7 }, 22, '2027-02-09T23:00:00Z', 24], ['Europe/Prague', { from: 18, to: 6 }, 18, '2027-02-09T23:00:00Z', 24],
    ['Asia/Kolkata', { from: 7, to: 22 }, 9, '2027-02-09T18:30:00Z', 24], ['Asia/Kolkata', { from: 22, to: 7 }, 22, '2027-02-09T18:30:00Z', 24],
    ['Europe/Prague', 'always', 9, '2027-03-27T23:00:00Z', 23], ['Europe/Prague', { from: 22, to: 7 }, 22, '2027-03-27T23:00:00Z', 23], // the clock goes forward
    ['Europe/Prague', 'always', 9, '2027-10-30T22:00:00Z', 25], ['America/New_York', { from: 7, to: 22 }, 9, '2027-03-14T05:00:00Z', 23],
  ];
  for (const [timezone, window, hour, start, hours] of cases) for (const minute of [0, 17, 59]) {
    const project = { ...CONFIG, plan: { first: true }, project: { ...CONFIG.project, timezone }, ...(window && { ai: { mode: 'chat-task', window } }) }, asks = [];
    for (let i = 0; i < hours; i++) {
      const now = Date.parse(start) + i * HOUR + minute * 60_000, out = [];
      await main(['month', '--repo', CONFIG.project.repo], { write: (s) => out.push(s), config: project, train: {}, wq: { labels: { prompt: 'prompt' } }, client: clientFor(w), now });
      if (out[0].startsWith('ask 5')) asks.push(Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: timezone }).format(now)));
    }
    assert.deepEqual(asks, [hour], `${timezone} ${JSON.stringify(window)} ${start} :${minute}`);
    assert.ok(hourInWindow(asks[0], windowOfConfig(project)));
  }
});
