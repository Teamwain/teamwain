// T257 (#1580): the REPORT of the Fixer written by the workflow of a session (Codex, agent-cli) ends that review; only a review by an actor ever starts the Fixer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDEA_ASK_MARK } from '#core/human/constants.mjs';
import { keyBlocked, outcomeFromSnapshot, resolveResults, resolveUnclaimed } from '../dispatch-ledger.mjs';
import { opravarCandidates, recenzentCandidates } from '../dispatch-work.mjs';
import { REPAIR_NO_MARK } from '../session-bots.mjs';
import { ACTORS, OWNER, REPO, labels, repair, wq } from './work-helpers.mjs';

const SHA = 'e'.repeat(40), BOT = 'github-actions[bot]', FILE = 'src/a.ts', OUT = 'src/x.mjs';
const note = (login, body, hour, id) => ({ id, user: { login }, body, created_at: `2026-11-21T${hour}:00:00Z` });
const fix = (hour, id, { login = OWNER, file = FILE } = {}) => note(login, `## RECENZE — oprav\n1. ❌ \`${file}:3\`\n<!-- recenzent:${SHA} -->`, hour, id);
const report = (login, more = '- Commit: žádný') => note(login, `## REPORT pro Chat — Opravář\n\n${more}\n`, '10', 50);
const issue = (touches) => ({ number: 5, state: 'open', labels: ['prompt', 'prompt:review'], updated_at: '2026-11-21T10:30:00Z', comments: [], body: `<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 2\nrisk: B\ntouches: ${touches}\nbudget: 60\n-->` });
const started = (sessionBots, comments, { prLabels = [], touches = FILE } = {}) => opravarCandidates({
  now: new Date('2026-11-21T12:00:00Z'), repo: REPO, closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0 }, issues: [issue(touches)],
  prs: [{ number: 9, draft: true, title: 'T', body: 'Refs #5', labels: prLabels, head: { sha: SHA, repoFull: REPO }, acceptShas: [SHA], headDate: '2026-11-21T08:00:00Z', files: [FILE], risk: 'B', statuses: [], comments }],
}, { repair, labels, wq, fileExists: () => true, actors: ACTORS, sessionBots }).candidates.length;

test('a REPORT of a session bot ends the review, a new review starts the next repair, a bot named nowhere counts for nothing', () => {
  assert.equal(started([BOT], [fix('09', 1)]), 1);
  assert.equal(started([BOT], [fix('09', 1), report(BOT)]), 0);
  assert.equal(started([], [fix('09', 1), report(BOT)]), 1);
  assert.equal(started([BOT], [fix('09', 1), report(BOT), fix('11', 60)]), 1);
});
test('a review written by the bot never starts the Fixer', () => assert.equal(started([BOT], [fix('09', 1, { login: BOT })]), 0));
test('"needs Chat" from the bot is let go under the same conditions as from an actor', () => {
  const talk = (login) => [fix('09', 1, { file: OUT }), report(login, `💬 Potřebuje Chat\n- mimo-touches: ${OUT}`), fix('11', 60, { file: OUT })];
  for (const [touches, want] of [[`${FILE}, ${OUT}`, 1], [FILE, 0]]) for (const login of [OWNER, BOT]) assert.equal(started([BOT], talk(login), { prLabels: ['needs-chat'], touches }), want, `${login}: ${touches}`);
});

// ── review round 1 of #1594 ──
const NOW = new Date('2026-11-21T12:00:00Z');
const change = (comments, over = {}) => ({ number: 9, draft: true, title: 'T', body: 'Refs #5', user: BOT, labels: [], head: { sha: SHA, ref: 'codex/issue-5-77', repoFull: REPO }, acceptShas: [SHA], headDate: '2026-11-21T08:00:00Z', files: [FILE], risk: 'A', statuses: [], comments, ...over });
const snapOf = (pr) => ({ now: NOW, repo: REPO, closedOrMerged: new Set(), recentPrs: [], captain: { readyCount: 0 }, issues: [issue(FILE)], prs: [pr] });
const fixers = (pr) => opravarCandidates(snapOf(pr), { repair, labels, wq, fileExists: () => true, actors: ACTORS, sessionBots: [BOT] });
const reviewers = (pr) => recenzentCandidates(snapOf(pr), { repair, labels, train: {}, actors: ACTORS, sessionBots: [BOT], secondWait: null }).candidates.length;

test('a risk A change does not stand after a repair without a commit: the Fixer is done, the Reviewer looks again', () => {
  const pr = change([fix('09', 1), report(BOT)]);
  assert.equal(fixers(pr).candidates.length, 0); assert.equal(reviewers(pr), 1);
  assert.equal(reviewers(change([fix('09', 1), report('other[bot]')])), 0);
});
test('an AI that did not start leaves the review open: a person first, then the repair again, never the Reviewer', () => {
  const said = note(BOT, '🖐️ Potřebuje člověka (štítek `needs-human`): oprava **se nezapsala**, protože je vyčerpaný limit.', '10', 50), e = { druh: 'opravar', target: 9, ts: '2026-11-21T09:30:00Z' };
  const held = change([fix('09', 1), said], { labels: ['needs-human'] }), free = change([fix('09', 1), said]);
  assert.equal(outcomeFromSnapshot(e, snapOf(held), { actors: ACTORS, sessionBots: [BOT] }), 'neuspech');
  assert.deepEqual([fixers(held).candidates.length, reviewers(held), fixers(free).candidates.length, reviewers(free)], [0, 0, 1, 0]);
});
test('an edited review is skipped with a note only on a change of a session workflow', () => {
  const edited = { ...fix('09', 1), updated_at: '2026-11-21T09:30:00Z' };
  const r = fixers(change([edited])); assert.equal(r.candidates.length, 0); assert.deepEqual(r.notes.map((n) => n.kind), ['recenze-upravena']);
  for (const over of [{ user: OWNER }, { head: { sha: SHA, ref: 'claude/x', repoFull: REPO } }]) assert.equal(fixers(change([edited], over)).candidates.length, 1);
  assert.equal(fixers(change([edited, fix('11', 60)])).candidates.length, 1);
});
test('a refusal of the workflow ends the run and holds the key until a new review; the words of a stranger do not', () => {
  const e = { druh: 'opravar', target: 9, ts: '2026-11-21T09:30:00Z' }, no = (login) => outcomeFromSnapshot(e, snapOf(change([fix('09', 1), note(login, `${REPAIR_NO_MARK}${SHA}:1 -->\nOprava **nezačala**: x`, '10', 50)])), { actors: ACTORS, sessionBots: [BOT] });
  assert.equal(no(BOT), 'beze-zmeny'); assert.equal(no('stranger'), null);
});
test('two questions and two answers within 24 hours: the task starts a third time', () => {
  const T = (min) => new Date(Date.parse('2026-11-21T09:00:00Z') + min * 60_000), key = 'implementator:5:x', state = { bezi: 'prompt:bezi', pripraveno: 'prompt:pripraveno' };
  const said = (login, body, min) => ({ id: min, user: { login }, body, created_at: T(min).toISOString() });
  const run = (asker) => {
    let entries = []; const comments = [];
    for (const start of [0, 100]) {
      entries = [...entries, { ts: T(start).toISOString(), mode: 'live', http: 200, druh: 'implementator', target: 5, key, vysledek: 'ceka' }];
      comments.push(said(asker, `${IDEA_ASK_MARK}\nPro koho?`, start + 15));
      const snap = { issues: [{ ...issue(FILE), labels: ['prompt', 'prompt:pripraveno'], comments }], prs: [] }, now = T(start + 30);
      entries = resolveUnclaimed(resolveResults(entries, snap, { now, inFlightTimeoutMin: 180, outcome: (x, s) => outcomeFromSnapshot(x, s, { actors: ACTORS, sessionBots: [BOT] }) }), snap, { now, ...state });
      comments.push(said(OWNER, 'Pro účetní.', start + 40));
    }
    return { entries, blocked: keyBlocked(entries, key, { now: T(200), cooldownMin: 60, mode: 'live' }) };
  };
  const ok = run(BOT); assert.deepEqual(ok.entries.map((x) => x.vysledek), ['otazka', 'otazka']); assert.equal(ok.blocked, null);
  const stranger = run('stranger'); assert.deepEqual(stranger.entries.map((x) => x.vysledek), ['neprevzato', 'neprevzato']); assert.match(stranger.blocked, /nepřevzato 2×/);
});
