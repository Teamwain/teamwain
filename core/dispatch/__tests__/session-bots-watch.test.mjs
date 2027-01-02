// T5a3 (issue #168): a PR of a session bot is SELECTED for the Chat watch and the bulk listing (selection only).
// Negative: a comment of a bot on such a PR is never a cue / STOP / chat-ok; a person-shaped or unlisted author is never selected.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBotShaped, isSessionBot, isWatchedAuthor, KNOWN_BOT_LOGINS } from '../session-bots.mjs';
import { chatCandidates } from '../dispatch-chat.mjs';
import { chatOksForHead } from '../head-facts.mjs';
import { isOwnDraft } from '../bin/hlidka-fakta.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, repair, sha } from './work-helpers.mjs';

const MARK = '## REPORT pro Chat';
const GHA = 'github-actions[bot]';
const COP = 'copilot-swe-agent[bot]';
const COP2 = 'Copilot';
const H = sha('1');
const NOW = new Date('2026-12-10T12:00:00Z');
const cm = (login, body, at = '2026-12-10T09:00:00Z', id = 1) => ({ id, user: { login }, body, created_at: at, updated_at: at });
const rec = `## RECENZE — oprav\n<!-- recenzent:${H} -->`;
const pr = (user, comments, over = {}) => ({ number: 7, draft: true, user, title: 'T', body: 'Refs #1', labels: [], head: { sha: H, repoFull: REPO }, headDate: '2026-12-10T08:00:00Z', acceptShas: [H], risk: 'B', comments, ...over });
const run = (prs, bots, issues = []) => chatCandidates({ now: NOW, repo: REPO, prs, issues }, { cfg: loadDispatch(), repair, now: NOW, actors: ACTORS, sessionBots: bots }).candidates.map((c) => c.druh);

describe('allowed bot logins: `name[bot]` or an exact known login (never a pattern)', () => {
  test('isBotShaped / isSessionBot', () => {
    assert.deepEqual([...KNOWN_BOT_LOGINS], ['Copilot']);
    for (const ok of [GHA, COP, COP2]) assert.equal(isBotShaped(ok), true, ok);
    for (const bad of ['copilot', 'COPILOT', 'Copilot[bot]x', 'Copilot ', 'Copilo', 'mallory', '', undefined, null, 5, ['Copilot']]) assert.equal(isBotShaped(bad), false, String(bad));
    assert.equal(isSessionBot(COP2, [COP2], ACTORS), true);
    assert.equal(isSessionBot(COP2, [COP], ACTORS), false, 'listing the other form does not help');
    assert.equal(isSessionBot(COP2, [], ACTORS), false);
    assert.equal(isSessionBot(COP2, [COP2], [COP2]), false, 'an actor goes the actor path');
  });
  test('isWatchedAuthor: an actor or a listed session bot, nobody else', () => {
    assert.equal(isWatchedAuthor(OWNER, ACTORS, []), true);
    assert.equal(isWatchedAuthor(GHA, ACTORS, [GHA]), true);
    assert.equal(isWatchedAuthor(COP2, ACTORS, [COP, COP2]), true);
    assert.equal(isWatchedAuthor(GHA, ACTORS, []), false);
    assert.equal(isWatchedAuthor(GHA, ACTORS, undefined), false);
    assert.equal(isWatchedAuthor('mallory', ACTORS, ['mallory']), false, 'a person-shaped login is never a session bot');
    assert.equal(isWatchedAuthor(undefined, ACTORS, [GHA]), false);
  });
});

describe('Chat watch: the PR of a session bot is selected', () => {
  const report = (login) => cm(login, `${MARK}\nx`, '2026-12-10T09:00:00Z', 4);
  test('PR by github-actions[bot] / copilot-swe-agent[bot] / Copilot with a REPORT → cue only when the author is listed', () => {
    for (const author of [GHA, COP, COP2]) {
      assert.deepEqual(run([pr(author, [report(author)])], [author]), ['chat'], author);
      assert.deepEqual(run([pr(author, [report(author)])], []), [], `${author} not listed: PR not selected`);
    }
    assert.deepEqual(run([pr(COP2, [report(COP2)])], [COP]), [], 'the other login form is not enough');
    assert.deepEqual(run([pr(OWNER, [report(OWNER)])], []), ['chat'], 'control: an actor PR as before');
  });
  test('negative: a bot comment on such a PR is never a cue / STOP / chat-ok', () => {
    const bots = [GHA, COP, COP2];
    assert.deepEqual(run([pr(GHA, [cm(GHA, rec, '2026-12-10T09:00:00Z', 3)])], bots), [], 'a bot "RECENZE — oprav" is no fix cue');
    const stopIssue = [{ number: 1, labels: ['prompt:navrh'], comments: [{ ...cm(GHA, '## DEN — STOP\nx', '2026-12-10T09:00:00Z', 5), performed_via_github_app: { slug: 'claude' } }] }];
    assert.deepEqual(run([pr(GHA, [])], bots, stopIssue), [], 'a bot STOP is no cue');
    const okBot = cm(COP2, `## RECENZE — OK\n<!-- chat-ok:${H} -->`, '2026-12-10T10:00:00Z', 6);
    assert.deepEqual(chatOksForHead(pr(COP2, [okBot]), ACTORS, bots), [], 'a bot chat-ok is not counted');
    assert.deepEqual(run([pr(COP2, [report(COP2), okBot])], bots), ['chat'], 'a bot chat-ok does not silence the REPORT cue');
    assert.deepEqual(run([pr(COP2, [okBot])], bots), [], 'a bot chat-ok alone gives no cue');
  });
  test('draft, same repo, needs-human: the other selection conditions stay', () => {
    const r = report(GHA);
    assert.deepEqual(run([pr(GHA, [r], { draft: false })], [GHA]), []);
    assert.deepEqual(run([pr(GHA, [r], { head: { sha: H, repoFull: 'o/fork' } })], [GHA]), []);
    assert.deepEqual(run([pr(GHA, [r], { labels: [repair.labels.needsHuman] })], [GHA]), []);
  });
});

describe('hlidka-fakta bulk listing: isOwnDraft', () => {
  const p = (login, over = {}) => ({ draft: true, user: { login }, head: { repo: { full_name: 'o/r' } }, ...over });
  test('actor as before; a listed session bot too; unlisted / person-shaped / fork / non-draft never', () => {
    assert.equal(isOwnDraft(p(OWNER), 'o/r', ACTORS), true);
    assert.equal(isOwnDraft(p(GHA), 'o/r', ACTORS), false, 'default = no session bots');
    assert.equal(isOwnDraft(p(GHA), 'o/r', ACTORS, [GHA]), true);
    assert.equal(isOwnDraft(p(COP2), 'o/r', ACTORS, [COP, COP2]), true);
    assert.equal(isOwnDraft(p(COP2), 'o/r', ACTORS, [COP]), false);
    assert.equal(isOwnDraft(p('mallory'), 'o/r', ACTORS, ['mallory']), false);
    assert.equal(isOwnDraft(p(GHA), 'o/other', ACTORS, [GHA]), false);
    assert.equal(isOwnDraft(p(GHA, { draft: false }), 'o/r', ACTORS, [GHA]), false);
  });
});

describe('structural: `isWatchedAuthor` selects PRs only', () => {
  const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
  const walk = (d) => readdirSync(d).flatMap((n) => (n === 'node_modules' || n === '__tests__' || n === 'import' || n.startsWith('.') ? [] : statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.mjs$/.test(n) ? [join(d, n)] : []));
  test('only the two PR selections (and its definition) call it', () => {
    const users = walk(ROOT).map((f) => relative(ROOT, f)).filter((f) => /isWatchedAuthor/.test(readFileSync(join(ROOT, f), 'utf8')));
    assert.deepEqual(users.sort(), ['core/dispatch/bin/hlidka-fakta.mjs', 'core/dispatch/dispatch-chat.mjs', 'core/dispatch/session-bots.mjs']);
  });
});
