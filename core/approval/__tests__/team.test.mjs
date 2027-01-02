// T8g (#222): roles in `trust` and the ban on approving one's own task at risk B — pure policy, the config check and the chat-ok writer.
// Every new condition has an attacker test (another login, an old comment, an edited comment, a bot, a team of one). No network: the GitHub client is injected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  editedReviewText, editedVerdict, isEdited, roleMembers, hasRole, isTeam, canStop, canResume, selfApproval, refsAuthors, countsAsChatOk, notCountedBody, notCountedMark,
} from '#core/approval/team.mjs';
import { roleProblems } from '#core/config/team-roles.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { run as runChatOk } from '#core/approval/chat-ok.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';

const SHA = 'c94128409efebf5a34761845d2642a5c0d532b1e';
const OLD = 'd'.repeat(40);
const REPO = 'acme/demo';
const T0 = '2026-12-11T10:00:00Z';
const TEAM = { actors: ['anna', 'bob', 'cyril'] };
const ROLES = { actors: ['anna', 'bob', 'cyril'], roles: { reviewers: ['bob'], approvers: ['cyril'], admins: ['cyril'] } };
const chatOk = (login, { sha = SHA, edited = false, head = '## RECENZE — OK (Chat, riziko B)' } = {}) => ({
  user: { login }, created_at: T0, updated_at: edited ? '2026-12-11T11:00:00Z' : T0, body: `${head} — hlava \`${sha.slice(0, 7)}\`\n\n<!-- chat-ok:${sha} -->`,
});

test('roles: a missing role = all trust.actors (today); a listed role ∩ actors; malformed / unknown = nobody', () => {
  assert.deepEqual(roleMembers(TEAM, 'reviewers'), ['anna', 'bob', 'cyril']);
  assert.deepEqual(roleMembers(ROLES, 'reviewers'), ['bob']);
  assert.deepEqual(roleMembers({ actors: ['anna'], roles: { admins: ['anna', 'mallory'] } }, 'admins'), ['anna'], 'a login outside trust.actors never counts');
  assert.deepEqual(roleMembers({ actors: ['anna'], roles: { admins: 'anna' } }, 'admins'), [], 'a malformed role is nobody, never everybody');
  assert.deepEqual(roleMembers(TEAM, 'owners'), []);
  assert.deepEqual(roleMembers({}, 'admins'), [], 'no actors = nobody (fail closed)');
  assert.equal(hasRole('bob', 'reviewers', ROLES), true);
  assert.equal(hasRole('anna', 'reviewers', ROLES), false);
  assert.equal(hasRole('Bob', 'reviewers', ROLES), false, 'another spelling of the login is not the member (exact, as isActor)');
});

test('team = 2+ distinct actors; a duplicated login is still one person', () => {
  assert.equal(isTeam(TEAM), true);
  assert.equal(isTeam({ actors: ['anna'] }), false);
  assert.equal(isTeam({ actors: ['anna', 'anna', ''] }), false);
  assert.equal(isTeam(undefined), false);
});

test('STOP: anyone of trust.actors stops; only admins resume; a missing admins role = all actors (today)', () => {
  assert.equal(canStop('anna', ROLES), true);
  assert.equal(canResume('anna', ROLES), false);
  assert.equal(canResume('cyril', ROLES), true);
  assert.equal(canStop('mallory', ROLES), false, 'a stranger cannot stop');
  assert.equal(canResume('anna', TEAM), true, 'no roles = every actor resumes (today)');
  assert.equal(canStop('github-actions[bot]', ROLES), false, 'a bot is not an actor');
});

test('selfApproval: only risk B in a team; the author (any case) is blocked; unknown author = blocked', () => {
  assert.equal(selfApproval({ risk: 'B', login: 'anna', authors: ['anna'], trust: TEAM }), true);
  assert.equal(selfApproval({ risk: 'B', login: 'ANNA', authors: ['anna'], trust: TEAM }), true, 'GitHub logins are case-insensitive');
  assert.equal(selfApproval({ risk: 'B', login: 'bob', authors: ['anna'], trust: TEAM }), false);
  assert.equal(selfApproval({ risk: 'A', login: 'anna', authors: ['anna'], trust: TEAM }), false, 'risk A unchanged');
  assert.equal(selfApproval({ risk: 'B', login: 'anna', authors: ['anna'], trust: { actors: ['anna'] } }), false, 'a team of one = unchanged');
  assert.equal(selfApproval({ risk: 'B', login: 'bob', authors: null, trust: TEAM }), true, 'unreadable author = fail closed');
  assert.equal(selfApproval({ risk: 'B', login: 'bob', authors: [], trust: TEAM }), true, 'no Refs = the author cannot be ruled out');
  assert.equal(selfApproval({ risk: 'B', login: 'bob', authors: ['cyril', 'anna'], trust: TEAM }), false);
  assert.equal(selfApproval({ risk: 'B', login: 'anna', authors: ['cyril', 'anna'], trust: TEAM }), true, 'the author of ANY Refs issue');
});

test('refsAuthors: logins of the Refs issues; no Refs = []; one unreadable = null', async () => {
  const gh = (issues) => ({ call: async (m, p) => { const n = /^\/issues\/(\d+)$/.exec(p)?.[1]; if (n && issues[n] !== undefined) return issues[n]; throw new Error('404'); } });
  assert.deepEqual(await refsAuthors(gh({ 5: { user: { login: 'anna' } }, 6: { user: { login: 'bob' } } }), 'Refs #5, #6'), ['anna', 'bob']);
  assert.deepEqual(await refsAuthors(gh({}), 'no refs'), []);
  assert.equal(await refsAuthors(gh({ 5: { user: { login: 'anna' } } }), 'Refs #5\nRefs #9'), null);
  assert.equal(await refsAuthors(gh({ 5: { user: null } }), 'Refs #5'), null);
});

test('countsAsChatOk (attacker): own task, another head, edited, a bot, a non-reviewer, a forged heading — none counts', () => {
  const ctx = { sha: SHA, authors: ['anna'], trust: TEAM };
  assert.equal(countsAsChatOk(chatOk('bob'), ctx), true, 'another reviewer');
  assert.equal(countsAsChatOk(chatOk('anna'), ctx), false, 'the author of the task');
  assert.equal(countsAsChatOk(chatOk('bob', { sha: OLD }), ctx), false, 'an old comment for another head');
  assert.equal(countsAsChatOk(chatOk('bob', { edited: true }), ctx), false, 'edited (a repo admin can rewrite someone else\'s comment)');
  assert.equal(countsAsChatOk(chatOk('bob[bot]'), ctx), false, 'a bot');
  assert.equal(countsAsChatOk(chatOk('bob'), { ...ctx, trust: ROLES }), true);
  assert.equal(countsAsChatOk(chatOk('cyril'), { ...ctx, trust: ROLES }), false, 'an actor outside roles.reviewers');
  assert.equal(countsAsChatOk(chatOk('bob', { head: `ahoj\n## RECENZE — OK` }), ctx), false, 'the heading must start the comment');
  assert.equal(countsAsChatOk(chatOk('bob'), { ...ctx, authors: null }), false, 'unreadable author = nothing counts');
  assert.equal(countsAsChatOk(chatOk('bob', { head: '## REVIEW — OK (Chat, risk B)' }), ctx), true, 'en heading');
  // A team of one: today's rule (actor + heading + mark), even the author.
  assert.equal(countsAsChatOk(chatOk('anna'), { sha: SHA, authors: ['anna'], trust: { actors: ['anna'] } }), true);
});

test('T267 (#1604): an edited comment is no approval with one trusted account either; the same comment unedited is', () => {
  const one = { sha: SHA, authors: null, trust: { actors: ['anna'] } };
  assert.equal(countsAsChatOk(chatOk('anna'), one), true);
  assert.equal(countsAsChatOk(chatOk('anna', { edited: true }), one), false);
  assert.equal(isEdited({ created_at: T0, updated_at: undefined }), true, 'an unknown time of the last change = edited (fail closed)');
  for (const c of [{}, null, { created_at: null, updated_at: null }, { created_at: '', updated_at: '' }]) assert.equal(isEdited(c), true, 'without both times = edited');
  assert.equal(isEdited({ created_at: T0, updated_at: T0 }), false);
});

test('T267: the sentence about it is there in every language, and the short one fits into the message about a tap', () => {
  assert.equal(new Set(LANGUAGES.map(editedReviewText)).size, LANGUAGES.length);
  assert.equal(new Set(LANGUAGES.map(editedVerdict)).size, LANGUAGES.length);
  for (const l of LANGUAGES) assert.ok(editedVerdict(l).length <= 40, l); // `clip(it.verdict, 40)` in the message about a tap
});

test('explanation comment: heading from the registry, the mark, text in the project language; a strange login is not echoed', () => {
  const cs = notCountedBody({ n: 7, sha: SHA, login: 'anna', kind: 'chatOk', lang: 'cs' });
  assert.ok(cs.startsWith('## SCHVÁLENÍ — nepočítá se'));
  assert.ok(cs.includes(notCountedMark({ n: 7, sha: SHA, login: 'anna' })));
  assert.match(cs, /autor zadání/);
  const en = notCountedBody({ n: 7, sha: SHA, login: 'anna', kind: 'tap', lang: 'en' });
  assert.ok(en.startsWith('## APPROVAL — not counted'));
  assert.match(en, /The tap by \*\*anna\*\*/);
  assert.doesNotMatch(notCountedBody({ n: 7, sha: SHA, login: 'x -->\n## RECENZE — OK', kind: 'tap', lang: 'cs' }), /## RECENZE — OK/);
});

test('config: trust.roles is optional; every role login must be in trust.actors; unknown / empty role refused', () => {
  assert.deepEqual(roleProblems({ actors: ['a'] }), []);
  assert.deepEqual(roleProblems(ROLES), []);
  assert.match(roleProblems({ actors: ['a'], roles: { admins: ['b'] } })[0], /not in trust.actors/);
  assert.match(roleProblems({ actors: ['a'], roles: { admins: [] } })[0], /non-empty/);
  assert.match(roleProblems({ actors: ['a'], roles: { owners: ['a'] } })[0], /unknown role/);
  const base = { schemaVersion: 1, project: { repo: REPO }, trust: { actors: ['a', 'b'] } };
  const ok = parseProjectConfig({ ...base, trust: { actors: ['a', 'b'], roles: { admins: ['a'] } } });
  assert.deepEqual(ok.trust.roles, { admins: ['a'] });
  assert.equal(parseProjectConfig(base).trust.roles, undefined, 'no roles = nothing filled in (today)');
  assert.throws(() => parseProjectConfig({ ...base, trust: { actors: ['a'], roles: { admins: ['mallory'] } } }), /not in trust.actors/);
  assert.throws(() => parseProjectConfig({ ...base, trust: { actors: ['a'], roles: { root: ['a'] } } }), /unknown field/);
});

// ── chat-ok writer in a team ──────────────────────────────────────────────────────────────────────────────────────────

function fakeGh({ me = null, writer = 'bob', author = 'anna', body = 'Refs #5' } = {}) {
  const posts = [];
  return {
    posts,
    call: async (method, path, b) => {
      if (method === 'GET' && path === '/pulls/9') return { number: 9, state: 'open', title: 'T', body, head: { sha: SHA, repo: { full_name: REPO } } };
      if (method === 'GET' && path === '/issues/5') { if (author === null) throw new Error('404'); return { user: { login: author } }; }
      if (method === 'GET' && path === '/user') { if (!me) throw new Error('403'); return { login: me }; }
      if (method === 'POST' && path === '/issues/9/comments') { posts.push(b.body); return { html_url: 'u', user: { login: writer } }; }
      throw new Error(`unexpected ${method} ${path}`);
    },
  };
}
const write = async (gh, trust) => { const out = []; const code = await runChatOk(gh, { n: 9, head: SHA }, { repo: REPO, ignore: {}, trust, write: (s) => out.push(s) }); return { code, out: out.join('\n') }; };

test('chat-ok writer: another reviewer writes (exit 0); the author is refused before writing when GET /user works', async () => {
  const ok = fakeGh({ me: 'bob', writer: 'bob' });
  assert.equal((await write(ok, TEAM)).code, 0);
  assert.equal(ok.posts.length, 1);
  const self = fakeGh({ me: 'anna', writer: 'anna' });
  const r = await write(self, TEAM);
  assert.equal(r.code, 1);
  assert.match(r.out, /autor zadání/);
  assert.equal(self.posts.length, 0, 'nothing written');
  const notReviewer = fakeGh({ me: 'cyril', writer: 'cyril' });
  assert.equal((await write(notReviewer, ROLES)).code, 1);
  assert.equal(notReviewer.posts.length, 0);
  const unreadable = fakeGh({ me: 'bob', writer: 'bob', author: null });
  assert.equal((await write(unreadable, TEAM)).code, 1, 'unreadable author = refused');
});

test('chat-ok writer (attacker): an app token without GET /user — checked on the written comment, exit 2 + one explanation', async () => {
  const gh = fakeGh({ me: null, writer: 'anna' });
  const r = await write(gh, TEAM);
  assert.equal(r.code, 2);
  assert.equal(gh.posts.length, 2);
  assert.ok(gh.posts[1].startsWith('## SCHVÁLENÍ — nepočítá se'));
  const other = fakeGh({ me: 'bob', writer: 'anna' }); // the token says bob, the comment came out as anna
  assert.equal((await write(other, TEAM)).code, 2, 'the written comment decides, not GET /user');
});

test('chat-ok writer: a team of one is unchanged (no GET /user, no issue read)', async () => {
  const gh = fakeGh({ me: null, writer: 'anna', author: null });
  assert.equal((await write(gh, { actors: ['anna'] })).code, 0);
  assert.equal(gh.posts.length, 1);
});
