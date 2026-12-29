// T233 (#1505): stopped risk A changes over 48 hours of real ticks (runTick, the result of every run computed by the ledger, never invented by the test).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runTick } from '../dispatcher-tick.mjs';
import { fireVia } from '../dispatcher-io.mjs';
import { TELL_RETRY_MIN, TELL_TRIES } from '../dispatch-chat.mjs';
import { opusPaths } from '../dispatch-model.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const live = loadDispatch();
const cfg = { ...live, repo: REPO, chat: { ...live.chat, waitMin: 15, minIntervalMin: 30 } };
const paths = opusPaths(cfg, wq);
const START = Date.parse('2026-11-12T12:00:00Z');
const SHA = 'a'.repeat(40);
const at = (min) => new Date(START + min * 60_000);
const own = (body, min, id) => ({ id, user: { login: OWNER }, body, created_at: at(min).toISOString() });
const stoppedPr = (number, min) => ({
  number, draft: true, user: OWNER, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: at(-300).toISOString(), risk: 'A',
  comments: [own(`## RECENZE — potřebuje Chat\n<!-- recenzent:${SHA} -->`, min, number * 10)],
});
const stopIssue = () => ({ number: 50, labels: ['prompt', 'prompt:navrh'], comments: [{ ...own('## DEN — STOP\nx', -60, 500), performed_via_github_app: { slug: 'claude' } }] });

/** 48 hours, one tick per 15 minutes (the default cron). `tells(n, nth)` = the nth taken run on a stopped change writes the message for a person (T236); `answers` = it answers the STOP. `starts(n, minute)` = does the provider take the start? Returns the accepted starts, all starts and the ledger. */
async function simulate({ prs, issues, answers = true, starts = () => true, tells = () => true }) {
  const woken = []; const tried = []; const firedAt = [];
  let entries = [];
  for (let minute = 0; minute <= 48 * 60; minute += 15) {
    const now = at(minute);
    const sessions = { fire: async ({ payload }) => {
      const n = Number(payload.slice(1));
      tried.push(n);
      if (!starts(n, minute)) return { fired: false, http: 500, error: 'x' };
      woken.push(n); firedAt.push(minute);
      const pr = prs.find((p) => p.number === n);
      if (pr && tells(n, times(woken, n))) pr.comments.push(own(`🖐️ x\n<!-- hlidka-clovek:${SHA} -->`, minute + 1, 901));
      const issue = issues.find((i) => i.number === n);
      if (issue && answers) issue.comments.push(own('## Revize fronty\nx', minute + 1, 900));
      return { fired: true, http: 200 };
    } };
    const snap = { now, repo: REPO, issues, closedOrMerged: new Set(), prs, recentPrs: [], captain: { readyCount: 0, lastRunAt: now.toISOString() } };
    ({ entries } = await runTick({ snap, entries, cfg, wq, mode: 'live', now, paths, readSecret: () => ({ ok: true, tokenMtime: null }), fire: (r, _s, n, extra) => fireVia(sessions, r, n, extra), releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS }));
  }
  return { woken, tried, entries, minutes: (n) => firedAt.filter((_, i) => woken[i] === n) };
}
const two = () => [stoppedPr(7, -120), stoppedPr(8, -90)];
const times = (list, n) => list.filter((x) => x === n).length;

describe('T233 (#1505): 48 hodin ticků se zastavenými změnami', () => {
  test('dvě zastavené změny a STOP → každé se probudí právě jednou, když člověk zprávu dostal', async () => {
    const r = await simulate({ prs: two(), issues: [stopIssue()] });
    assert.deepEqual(r.woken, [7, 8, 50]);
    assert.deepEqual(r.entries.map((e) => [e.target, e.vysledek]), [[7, 'uspech'], [8, 'uspech'], [50, 'uspech']]);
  });
  test('STOP bez odpovědi se opakuje stejně často jako bez zastavených změn', async () => {
    const alone = await simulate({ prs: [], issues: [stopIssue()], answers: false });
    const r = await simulate({ prs: two(), issues: [stopIssue()], answers: false });
    assert.ok(alone.woken.length > 0);
    assert.deepEqual(r.woken, [7, 8, ...alone.woken]);
  });
  test('nespuštěný běh smí jít znovu a ostatní pustí; po přijatém spuštění už nic', async () => {
    const r = await simulate({ prs: two(), issues: [stopIssue()], starts: (n, minute) => n !== 7 || minute >= 600 });
    assert.deepEqual(r.woken, [8, 50, 7]);
    assert.ok(times(r.tried, 7) > 1);
  });
  test('změna, která se nespustí nikdy, nezastaví ostatní', async () => {
    const r = await simulate({ prs: two(), issues: [stopIssue()], starts: (n) => n !== 7 });
    assert.deepEqual(r.woken, [8, 50]);
  });
  test('nespuštěná změna přijde na řadu, i když STOP zůstal bez odpovědi', async () => {
    const r = await simulate({ prs: two(), issues: [stopIssue()], answers: false, starts: (n, minute) => n !== 7 || minute >= 600 });
    assert.equal(times(r.woken, 7), 1);
    assert.equal(times(r.woken, 8), 1);
  });
});

describe('T236 (#1520): přijatý běh bez zprávy člověku', () => {
  test('nic nenapsal → další pokus s rozestupem; jakmile zpráva existuje, konec', async () => {
    const r = await simulate({ prs: [stoppedPr(7, -120)], issues: [], tells: (_n, nth) => nth === 2 });
    assert.deepEqual(r.entries.map((e) => e.vysledek), ['bez-vysledku', 'uspech']);
    const [first, second] = r.minutes(7);
    assert.ok(second - first >= TELL_RETRY_MIN, `${first} → ${second}`);
  });
  test('nenapíše nikdy → pevný strop pokusů, každý s rozestupem, a ostatní pustí', async () => {
    const r = await simulate({ prs: two(), issues: [stopIssue()], tells: () => false });
    assert.deepEqual([7, 8, 50].map((n) => times(r.woken, n)), [TELL_TRIES, TELL_TRIES, 1]);
    assert.deepEqual(r.woken.slice(0, 3), [7, 8, 50], 'první pokusy všech před druhým pokusem kohokoli');
    for (const n of [7, 8]) r.minutes(n).slice(1).forEach((m, i) => assert.ok(m - r.minutes(n)[i] >= TELL_RETRY_MIN, `#${n}: ${r.minutes(n)}`));
  });
  test('nepřijaté spuštění pokus nestojí', async () => {
    const r = await simulate({ prs: [stoppedPr(7, -120)], issues: [], tells: () => false, starts: (_n, minute) => minute >= 600 });
    assert.ok(r.tried.length > r.woken.length);
    assert.equal(r.woken.length, TELL_TRIES);
  });
});
