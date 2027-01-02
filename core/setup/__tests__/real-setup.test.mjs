// Review of #1620, round 2: the answers of a person are on GitHub, or the setup says that they are not. Every case goes through the real `runSetup` (real-setup.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BRANCH, CONFIG, DAY, within } from './real-setup.mjs';

const NEXT = '2026-12-11', PRAGUE = 'Europe/Prague', NEW = { sessions: 'codex', approvers: 'second-user' };
const isIn = (w, branch, sessions = 'codex') => { const c = w.sent(branch); assert.equal(c?.adapters.sessions, sessions); return c; };

test('1: the first push failed; the same setup again sends what is saved, the next day too', () => within({}, async (w) => {
  w.pushFails = true; const first = await w.setup(); assert.deepEqual([first.code, first.files, w.onGithub(BRANCH)], [3, 'failed', null]);
  w.pushFails = false; const again = await w.setup({}, { date: NEXT });
  assert.deepEqual([again.code, again.files, w.prs.length, w.prs[0]?.head.ref, w.prs[0]?.draft], [0, 'done', 1, BRANCH, true], again.text); isIn(w, BRANCH, 'claude-routines');
  const third = await w.setup(); assert.deepEqual([third.code, third.files, w.prs.length], [0, 'nochange', 1]);
}));

test('1: the push into an open PR failed; the next run sends it, never "already open"', () => within({}, async (w) => {
  await w.setup(); w.zone(PRAGUE); w.pushFails = true; assert.equal((await w.setup()).files, 'failed'); w.pushFails = false;
  assert.equal(w.sent().project.timezone, 'UTC'); const r = await w.setup(); assert.deepEqual([r.code, r.files], [0, 'done'], r.text); assert.doesNotMatch(r.said, /holds/); assert.equal(w.sent().project.timezone, PRAGUE);
}));

test('2: other answers from the main branch: the advice goes through and they really get into the open PR', () => within({}, async (w) => {
  await w.setup(); w.git('switch', '-q', 'main'); w.write('mine', 'notes.txt');
  const r = await w.setup(NEW); assert.deepEqual([r.code, r.files], [3, 'failed']); assert.match(r.said, /not in the open PR/);
  w.follow(r); const again = await w.setup(NEW); assert.deepEqual([again.code, again.files, w.prs.length], [0, 'done', 1], again.text);
  assert.deepEqual(isIn(w, BRANCH).trust.actors, ['acme-owner', 'second-user']); assert.match(w.git('show', 'stash@{0}^3:notes.txt'), /mine/, 'what else was here is kept');
}));

test('2: other answers on the branch of the PR are not used: it says which and how to change them, and that works', () => within({}, async (w) => {
  await w.setup(); w.zone(PRAGUE); const r = await w.setup(NEW); assert.deepEqual([r.code, r.files], [3, 'done'], r.text); assert.doesNotMatch(r.manual.join(), /pull\/1/, 'nobody is told to merge it yet'); isIn(w, BRANCH, 'claude-routines');
  const said = r.manual.find((l) => /not used/.test(l)); assert.match(said, /sessions[^.]*"codex"[^.]*"claude-routines"/); assert.match(said, /approvers[^.]*second-user/); assert.doesNotMatch(r.text, /has the new answers/);
  const edits = [...said.matchAll(/`([\w.-]+): ([^`]+)`/g)].map((m) => [m[1].split('.'), JSON.parse(m[2])]); assert.equal(edits.length, 2);
  w.edit((c) => { for (const [path, value] of edits) path.slice(0, -1).reduce((o, k) => o[k], c)[path.at(-1)] = value; });
  const role = '.claude/routines/implementator.md', before = w.onGithub(BRANCH, role); assert.ok(before);
  const again = await w.setup(NEW); assert.deepEqual([again.code, again.files], [0, 'done'], again.text); assert.notEqual(w.onGithub(BRANCH, role), before, 'the roles are written for the other AI'); assert.deepEqual(isIn(w, BRANCH).trust.actors, ['acme-owner', 'second-user']);
}));

test('3: nothing ever goes to the main branch, also when git would send it there', () => within({}, async (w) => {
  const before = w.head('main'); w.git('config', 'push.default', 'upstream'); w.git('switch', '-q', '-c', BRANCH, 'origin/main');
  const r = await w.setup(); assert.deepEqual([r.code, r.files], [0, 'done'], r.text); assert.equal(w.head('main'), before); isIn(w, BRANCH, 'claude-routines');
  assert.ok(w.pushed.length && w.pushed.every((a) => a.at(-1) === `refs/heads/${BRANCH}:refs/heads/${BRANCH}` && !a.some((x) => /^(-f|--force.*|\+.*)$/.test(x))));
}));

for (const merge of [true, false]) test(`4: the PR was ${merge ? 'merged' : 'closed'} without the last answers: it is said, and the advice sends them in a new PR`, () => within({}, async (w) => {
  await w.setup(); w.zone(PRAGUE); w.pushFails = true; await w.setup(); w.pushFails = false; w.close(w.prs[0], { merge });
  const r = await w.setup(); assert.deepEqual([r.code, r.files], [3, 'failed'], r.text); assert.match(r.said, /not on GitHub/);
  w.follow(r); assert.notEqual(w.raw('config', `branch.${w.git('branch', '--show-current')}.merge`).status, 0, 'a plain push of the person must not end in the main branch');
  const again = await w.setup(); assert.deepEqual([again.code, again.files, w.prs.length], [0, 'done', 2], again.text); assert.equal(w.sent(w.prs[0].head.ref).project.timezone, PRAGUE);
}));

test('4: a merged or closed PR that had everything is quiet, also when the main branch went on', () => within({}, async (w) => {
  await w.setup(); w.close(w.prs[0]); w.other('main', CONFIG, w.here().replace('"UTC"', '"Asia/Tokyo"'));
  const r = await w.setup({}, { date: NEXT }); assert.deepEqual([r.code, r.files, w.prs.length], [0, 'nochange', 1], r.text);
}));

for (const local of [false, true]) test(`6: a copy of one branch: the advice goes through (${local ? 'after a push that failed' : 'the branch was never here'})`, () => within({}, async (w) => {
  await w.setup(); w.clone('small', '--single-branch', '--depth', '1');
  const r = await w.setup(NEW); assert.match(r.said, /not in the open PR/); if (local) w.pushFails = true;
  w.git('update-ref', '-d', `refs/remotes/origin/${BRANCH}`); // the advice stands on its own, whatever the setup looked up meanwhile
  w.follow(r); let again = await w.setup(NEW); if (local) { assert.equal(again.files, 'failed'); w.pushFails = false; again = await w.setup(NEW); }
  assert.deepEqual([again.code, again.files, w.prs.length], [0, 'done', 1], again.text); isIn(w, BRANCH);
}));

test('6: a copy of one branch, and that branch is not the main one', () => within({}, async (w) => {
  w.git('push', '-q', 'origin', 'main:work'); w.clone('small', '--single-branch', '-b', 'work'); w.write('y', 'own.txt'); w.commit('own', 'own.txt');
  const r = await w.setup(); assert.match(r.said, /1 commit\(s\) here are not in origin\/main/); w.follow(r);
  const again = await w.setup(); assert.deepEqual([again.code, again.files], [0, 'done'], again.text); assert.equal(w.onGithub(w.prs[0].head.ref, 'own.txt'), null);
}));

test('7: the same answers from the main branch: they are in the open PR, nothing is wrong', () => within({}, async (w) => {
  await w.setup(); w.git('switch', '-q', 'main'); const r = await w.setup();
  assert.deepEqual([r.code, r.files, w.prs.length], [0, 'nochange', 1], r.text); assert.match(r.said, /PR already open/);
}));

test('8: two open installation PRs: what was not sent into the older one is said from the main branch', () => within({}, async (w) => {
  await w.setup(); w.git('switch', '-q', 'main'); w.git('switch', '-q', '-c', `teamwain/setup-${NEXT}`); w.prs[0].state = 'hidden'; await w.setup({}, { date: NEXT }); w.prs.find((p) => p.state === 'hidden').state = 'open'; assert.equal(w.prs.length, 2);
  w.git('switch', '-q', BRANCH); w.zone(PRAGUE); w.pushFails = true; await w.setup(); w.pushFails = false; w.git('switch', '-q', 'main');
  const r = await w.setup(); assert.deepEqual([r.code, r.files], [3, 'failed'], r.text); assert.match(r.said, new RegExp(`${BRANCH}.*not on GitHub`));
  w.follow(r); const again = await w.setup(); assert.deepEqual([again.code, again.files], [0, 'done'], again.text); assert.equal(w.sent().project.timezone, PRAGUE);
}));

test('8: settings saved only in a branch of one\'s own that nobody sent', () => within({}, async (w) => {
  w.confirms = false; await w.setup(); w.confirms = true; w.git('switch', '-q', '-c', 'feature/x'); w.git('add', '.'); w.git('commit', '-qm', 'by hand');
  const r = await w.setup(); assert.deepEqual([r.code, r.files], [3, 'failed'], r.text); assert.match(r.said, /not on GitHub/); assert.doesNotMatch(r.advice, /checkout/, 'the setup writes them again, no long list');
  w.follow(r); const again = await w.setup(); assert.deepEqual([again.code, again.files, w.prs[0].head.ref], [0, 'done', BRANCH], again.text); isIn(w, BRANCH, 'claude-routines');
  w.git('switch', '-q', 'feature/x'); w.git('push', '-q', 'origin', 'feature/x'); assert.equal((await w.setup()).files, 'nochange', 'now it is on GitHub');
}));

test('9: in the middle of a rebase or a merge: finish it, nothing else, and nothing is written', () => within({}, async (w) => {
  await w.setup(); w.other(BRANCH, 'x.txt', 'theirs'); w.write('mine', 'x.txt'); w.commit('mine', 'x.txt');
  for (const how of ['--rebase', '--no-rebase']) {
    assert.notEqual(w.raw('pull', '-q', how, 'origin', BRANCH).status, 0); const before = w.git('status', '--porcelain'), r = await w.setup();
    assert.equal(r.code, 2, r.text); assert.match(r.text, /unfinished/); assert.doesNotMatch(r.text, /git (stash|switch|pull)/); assert.equal(w.git('status', '--porcelain'), before); w.git(how === '--rebase' ? 'rebase' : 'merge', '--abort');
  }
  assert.notEqual((await w.setup()).code, 2);
}));
