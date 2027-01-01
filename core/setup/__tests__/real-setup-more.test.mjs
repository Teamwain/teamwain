// More orders of events for the step "files" through the real `runSetup` (review of #1620, round 2): each condition of the step has a case that needs it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { SESSIONS } from '../answers.mjs';
import { moveAnswers } from '../move-answers.mjs';
import { pushOf } from '../steps/files.mjs';
import { unusedAnswers } from '../unused-answers.mjs';
import { BRANCH, CONFIG, commandsIn, within } from './real-setup.mjs';

const NEXT = '2026-12-11', PRAGUE = 'Europe/Prague', CODEX = { sessions: 'codex' };
const ends = (r, code, files) => assert.deepEqual([r.code, r.files], [code, files], r.text);
const isMain = (w) => assert.equal(w.onGithub('main'), null, 'nothing got into the main branch');
const zone = (w, branch) => w.sent(branch).project.timezone;

test('the only push there is: never the default branch, never another one, never by force', () => {
  assert.deepEqual(pushOf(BRANCH, 'main'), ['push', '-u', 'origin', `refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
  for (const [branch, def] of [['main', 'main'], [BRANCH, BRANCH], ['feature/x', 'main'], [null, 'main']]) assert.throws(() => pushOf(branch, def), /refusing/);
});

test('a name with a space can be copied from the advice', () => {
  const g = { isClean: () => false, hasSettings: () => true, otherIn: (from, files) => files, current: () => 'main', has: () => false };
  assert.deepEqual(commandsIn(moveAnswers(g, { def: 'main', branch: BRANCH, isNew: true, changed: ['a b.json', 'c.json'] }).commands).at(-1), ['checkout', 'stash', '--', 'a b.json', 'c.json']);
});

test('a default branch that is called like ours is still the default branch', async () => {
  for (const def of [BRANCH, 'teamwain/setup-base']) await within({ def }, async (w) => {
    const before = w.head(def); w.prs.push({ html_url: 'release', state: 'open', head: { ref: def, repo: { full_name: 'acme/demo' } } }); // its own PR into a release is no installation
    const first = await w.setup(); ends(first, 3, 'failed'); assert.match(first.text, /GitHub has no branch main[^\n]*project\.defaultBranch/); w.edit((c) => { c.project.defaultBranch = def; });
    const r = await w.setup(); ends(r, 0, 'done'); const name = def === BRANCH ? `${BRANCH}-2` : BRANCH;
    assert.deepEqual([w.head(def), w.prs[0].head.ref, w.prs[0].base], [before, name, def]); w.prs[0].state = 'hidden'; w.git('switch', '-q', def); ends(await w.setup({}, { date: NEXT }), 3, 'failed'); assert.equal(w.head(def), before);
  });
});

test('merged, but this copy is old: new answers start from what GitHub has, and the PR can be merged', () => within({}, async (w) => {
  await w.setup(); w.close(w.prs[0]); w.git('switch', '-q', 'main');
  const r = await w.setup(CODEX, { date: NEXT }); ends(r, 3, 'failed'); assert.match(r.said, /newer installation than this copy/); assert.equal(w.prs.length, 1);
  w.follow(r); ends(await w.setup(CODEX, { date: NEXT }), 0, 'done'); const name = w.prs[0].head.ref; assert.equal(w.sent(name).adapters.sessions, 'codex'); assert.equal(w.git('merge-base', name, 'origin/main'), w.head('main'));
}));

test('settings changed by hand after the merge go into a new PR; work on the project does not', () => within({}, async (w) => {
  await w.setup(); w.close(w.prs[0]); w.git('switch', '-q', 'main'); w.git('pull', '-q', 'origin', 'main');
  w.write('{ "name": "mine", "version": "2.0.0" }\n', 'package.json');
  ends(await w.setup({}, { date: NEXT }), 0, 'nochange'); assert.equal(w.prs.length, 1);
  w.commit('my package', 'package.json'); w.git('switch', '-q', '-c', 'feature/y'); ends(await w.setup({}, { date: NEXT }), 0, 'nochange');
  w.git('switch', '-q', 'main'); w.git('reset', '-q', '--hard', 'origin/main'); w.zone(PRAGUE); w.asked.length = 0;
  ends(await w.setup({}, { date: NEXT }), 0, 'done'); assert.match(w.asked.join(), /commit 1 files/); assert.equal(zone(w, w.prs[0].head.ref), PRAGUE);
}));

test('own commits and unsaved settings over an installation that is on GitHub: the advice takes only the settings', () => within({}, async (w) => {
  await w.setup(); w.close(w.prs[0]); w.git('switch', '-q', 'main'); w.git('pull', '-q', 'origin', 'main'); w.git('switch', '-q', '-c', 'feature/z'); w.write('z', 'my file.txt'); w.commit('z', 'my file.txt'); w.zone(PRAGUE);
  const r = await w.setup(); ends(r, 3, 'failed'); assert.match(r.said, /1 commit\(s\) here/); assert.doesNotMatch(r.advice, /kept-/); w.follow(r); ends(await w.setup(), 0, 'done');
  const name = w.prs[0].head.ref; assert.deepEqual([zone(w, name), w.onGithub(name, 'my file.txt'), w.git('show', 'feature/z:my file.txt')], [PRAGUE, null, 'z']);
}));

test('answers in commits and newer ones not saved: both come along, the newer ones win', () => within({}, async (w) => {
  await w.setup(); w.git('switch', '-q', '-c', 'feature/both'); w.zone('Asia/Tokyo'); w.commit('tokyo', CONFIG); w.zone(PRAGUE);
  const r = await w.setup(); ends(r, 3, 'failed'); assert.match(r.said, /not in the open PR/); w.follow(r); ends(await w.setup(), 0, 'done'); assert.equal(zone(w), PRAGUE);
}));

test('no branch at all (detached): commits get a name first, then the advice goes through', () => within({}, async (w) => {
  await w.setup(); w.git('switch', '-q', '--detach'); ends(await w.setup(), 0, 'nochange');
  w.zone(PRAGUE); w.commit('loose', CONFIG); const loose = w.git('rev-parse', 'HEAD'), r = await w.setup(); ends(r, 3, 'failed');
  const [first] = w.follow(r); assert.equal(first[0], 'switch'); assert.match(first[2], /^teamwain\/kept-/); assert.equal(w.git('rev-parse', first[2]), loose); ends(await w.setup(), 0, 'done'); assert.equal(zone(w), PRAGUE);
}));

test('no branch at all, and new files: they get a branch of the installation', () => within({}, async (w) => { w.git('switch', '-q', '--detach'); ends(await w.setup(), 0, 'done'); assert.equal(w.prs[0].head.ref, BRANCH);
  w.git('switch', '-q', '--detach', 'main'); assert.doesNotMatch((await w.setup(CODEX)).advice, /kept-/, 'there is nothing to keep'); }));

test('the branch here is older than the PR: the advice brings it up to date first', () => within({}, async (w) => {
  await w.setup(); w.git('switch', '-q', 'main'); w.other(BRANCH, 'x.txt', 'theirs'); const r = await w.setup(CODEX); w.follow(r); ends(await w.setup(CODEX), 0, 'done');
  assert.deepEqual([w.sent().adapters.sessions, w.onGithub(BRANCH, 'x.txt')], ['codex', 'theirs']);
}));

test('somebody else added to our branch, and we have other work open: the advice after the refused push goes through', () => within({}, async (w) => {
  await w.setup(); w.other(BRANCH, 'x.txt', 'theirs'); w.zone(PRAGUE); w.write('open work', 'README.md'); const r = await w.setup(); ends(r, 3, 'failed'); assert.match(r.said, /git push failed/);
  assert.equal(w.follow(r)[0][0], 'pull'); ends(await w.setup(), 0, 'done'); assert.deepEqual([zone(w), w.onGithub(BRANCH, 'x.txt'), w.here('README.md'), w.onGithub(BRANCH, 'README.md')], [PRAGUE, 'theirs', 'open work', 'x']);
}));

test('a PR from a copy of somebody else, called like ours, is not the installation', () => within({}, async (w) => {
  w.prs.push({ html_url: 'fork', state: 'open', head: { ref: BRANCH, sha: 'e'.repeat(40), repo: { full_name: 'stranger/demo' } } }); ends(await w.setup(), 0, 'done'); assert.equal(w.prs.length, 2); isMain(w);
}));

test('somebody corrected a file in the PR: new answers from elsewhere do not undo it', () => within({}, async (w) => {
  await w.setup(); w.git('switch', '-q', 'main'); const role = w.git('ls-tree', '-r', '--name-only', BRANCH).split('\n').find((f) => /^\.claude\/.*\.md$/.test(f));
  assert.ok(role); w.git('switch', '-q', BRANCH); w.write('corrected\n', role); w.commit('corrected', role); w.git('push', '-q', 'origin', BRANCH); w.git('switch', '-q', 'main');
  w.confirms = false; const r = await w.setup({ notify: 'webhook', format: 'slack' }); assert.match(r.said, /not in the open PR/); assert.ok(!r.advice.includes(role), r.advice);
  w.follow(r); w.confirms = true; ends(await w.setup({ notify: 'webhook', format: 'slack' }), 0, 'done'); assert.equal(w.onGithub(BRANCH, role), 'corrected\n'); assert.equal(w.sent().adapters.notify, 'webhook');
  w.git('switch', '-q', 'main'); w.confirms = false; await w.setup({ build: 'eas' }); w.git('switch', '-q', '-c', 'feature/c'); w.git('add', '.'); w.git('commit', '-qm', 'by hand'); const c = await w.setup({ build: 'eas' }); assert.match(c.advice, /checkout feature\/c -- /); assert.ok(!c.advice.includes(role), c.advice);
}));

test('the push went through and the PR did not: from elsewhere it is said, on the branch the PR is made', () => within({}, async (w) => {
  w.prFails = true; ends(await w.setup(), 3, 'failed'); w.prFails = false; w.git('switch', '-q', 'main'); w.confirms = false; assert.match((await w.setup()).text, /declined/); w.git('stash', '-q', '-u'); w.git('switch', '-q', '--detach', BRANCH);
  const r = await w.setup(); ends(r, 3, 'failed'); assert.match(r.said, /not on GitHub in any PR/); w.confirms = true; w.follow(r); ends(await w.setup(), 0, 'done'); assert.equal(w.prs[0].head.ref, BRANCH);
}));

test('declined, and the next day yes: all the files go, not only what the second run wrote', () => within({}, async (w) => {
  w.confirms = false; ends(await w.setup(), 0, 'skipped'); const count = w.git('status', '--porcelain', '-uall').split('\n').length; w.confirms = true; w.asked.length = 0;
  ends(await w.setup({}, { date: NEXT }), 0, 'done'); assert.match(w.asked.join(), new RegExp(`commit ${count} files`)); assert.equal(w.git('status', '--porcelain'), '');
}));

test('what GitHub has cannot be told: nothing is saved, nothing is claimed', () => within({}, async (w) => {
  for (const off of [() => { w.lsFails = true; }, () => { w.lsFails = false; w.fetchFails = () => true; }]) { off(); const r = await w.setup(); ends(r, 3, 'failed'); assert.match(r.said, /cannot/); assert.match(r.text, /nothing was saved or sent/); assert.equal(w.git('branch', '--list', 'teamwain/*'), ''); }
}));

test('the end of a closed PR is not known here: "cannot be told", never that it has everything', () => within({}, async (w) => {
  await w.setup(); w.close(w.prs[0]); w.prs[0].head.sha = 'f'.repeat(40);
  for (const branch of [BRANCH, 'main']) { w.git('switch', '-q', branch); if (branch === 'main') w.git('pull', '-q', 'origin', 'main'); const r = await w.setup(); ends(r, 0, 'nochange'); assert.match(r.said, /cannot be told/, branch); }
}));

test('the PR went on after our last push, was merged and its branch deleted: GitHub is asked for its end, and all is well', () => within({}, async (w) => {
  await w.setup(); w.other(BRANCH, 'x.txt', 'theirs'); w.close(w.prs[0]); w.other('main', CONFIG, w.here().replace('"UTC"', '"Asia/Tokyo"')); w.keep(BRANCH);
  const r = await w.setup(); ends(r, 0, 'nochange'); assert.doesNotMatch(r.said, /cannot be told/);
}));

test('an older state of the PR here is no news: the PR went on with other settings', () => within({}, async (w) => {
  await w.setup(); w.other(BRANCH, CONFIG, w.here().replace('"UTC"', '"Asia/Tokyo"')); w.git('switch', '-q', '--detach'); ends(await w.setup(), 0, 'nochange');
}));

test('the last answers for a closed PR, seen from the main branch: they go into a new PR, not into the closed one', () => within({}, async (w) => {
  await w.setup(); w.zone(PRAGUE); w.pushFails = true; await w.setup(); w.pushFails = false; w.close(w.prs[0]); w.git('switch', '-q', 'main'); w.git('pull', '-q', 'origin', 'main');
  const r = await w.setup(); ends(r, 3, 'failed'); w.follow(r); ends(await w.setup(), 0, 'done'); assert.deepEqual([w.prs.length, w.prs[0].head.ref, zone(w, `${BRANCH}-2`)], [2, `${BRANCH}-2`, PRAGUE]);
}));

test('a push that failed, then other answers from the main branch: a PR of their own, and the older ones are mentioned', () => within({}, async (w) => {
  w.pushFails = true; await w.setup(); w.pushFails = false; w.git('switch', '-q', 'main'); const r = await w.setup(CODEX); ends(r, 0, 'done'); assert.equal(w.sent(`${BRANCH}-2`).adapters.sessions, 'codex'); assert.match(r.said, new RegExp(`${BRANCH} holds`));
}));

test('answers that one of two open PRs has are fine from the main branch', () => within({}, async (w) => {
  await w.setup(); w.prs[0].state = 'hidden'; w.git('switch', '-q', 'main'); await w.setup(CODEX, { date: NEXT }); w.prs[1].state = 'open'; w.git('switch', '-q', 'main');
  for (const answers of [CODEX, {}]) { const r = await w.setup(answers); ends(r, 0, 'nochange'); w.git('clean', '-qfd'); }
  w.confirms = false; await w.setup(); w.git('switch', '-q', '-c', 'feature/same'); w.git('add', '.'); w.git('commit', '-qm', 'by hand'); ends(await w.setup(), 0, 'nochange');
}));

test('a branch of the installation with nothing of it: work of the person makes no PR', () => within({}, async (w) => {
  await w.setup(); w.close(w.prs[0]); w.git('fetch', '-q', 'origin'); w.git('switch', '-q', '-c', `teamwain/setup-${NEXT}`, 'origin/main', '--no-track'); w.write('o', 'own.txt'); w.commit('own', 'own.txt'); ends(await w.setup(), 0, 'nochange'); assert.equal(w.prs.length, 1);
}));

test('a file of ours that the person deleted stays deleted, and is not sent', () => within({}, async (w) => {
  await w.setup(); w.close(w.prs[0]); w.git('switch', '-q', 'main'); w.git('pull', '-q', 'origin', 'main'); const gone = w.git('ls-files', '.claude').split('\n')[0]; rmSync(join(w.root, gone)); const r = await w.setup({}, { date: NEXT }); ends(r, 0, 'nochange'); assert.equal(w.git('status', '--porcelain').trim(), `D ${gone}`);
}));

test('a file the person edited before it was ever sent goes along', () => within({}, async (w) => {
  w.confirms = false; await w.setup(); w.confirms = true; const text = w.here('package.json').replace('"private"', '"license": "MIT", "private"'); assert.notEqual(text, w.here('package.json')); w.write(text, 'package.json'); ends(await w.setup(), 0, 'done'); assert.equal(w.onGithub(BRANCH, 'package.json'), text);
}));

test('what this run wrote into a file the person had edited goes along too', () => within({ github: { ownerType: 'Organization' } }, async (w) => {
  const queue = 'deploy/work-queue.json'; await w.setup(); const q = JSON.parse(w.here(queue)); q.nightShift.authorAssociations = ['OWNER', 'COLLABORATOR']; w.write(`${JSON.stringify(q, null, 1)}\n`, queue); w.commit('helpers too', queue); w.git('push', '-q', 'origin', `HEAD:${BRANCH}`);
  ends(await w.setup(), 0, 'done'); assert.deepEqual(JSON.parse(w.onGithub(BRANCH, queue)).nightShift.authorAssociations, ['OWNER', 'COLLABORATOR', 'MEMBER']);
}));

test('our own later change of the queue is sent by the run after a declined one', async () => {
  const github = {}, queue = 'deploy/work-queue.json'; await within({ github }, async (w) => {
    await w.setup(); github.ownerType = 'Organization'; w.confirms = false; ends(await w.setup(), 0, 'skipped'); w.confirms = true; ends(await w.setup(), 0, 'done'); assert.deepEqual(JSON.parse(w.onGithub(BRANCH, queue)).nightShift.authorAssociations, ['OWNER', 'MEMBER']);
  });
});

test('a branch that never got to GitHub, seen from the main branch: switch there, that is all', () => within({}, async (w) => {
  await w.setup(); w.close(w.prs[0]); w.git('switch', '-q', 'main'); w.git('pull', '-q', 'origin', 'main'); w.zone(PRAGUE); w.pushFails = true; await w.setup({}, { date: NEXT }); w.pushFails = false; w.git('switch', '-q', 'main');
  const r = await w.setup(); ends(r, 3, 'failed'); assert.deepEqual(w.follow(r), [['switch', `teamwain/setup-${NEXT}`]]); ends(await w.setup(), 0, 'done'); assert.equal(zone(w, `teamwain/setup-${NEXT}`), PRAGUE);
}));

test('git does not say what is new on our own branch: it is not "already open"', () => within({}, async (w) => {
  await w.setup(); w.git('push', '-q', 'origin', `:${BRANCH}`); w.git('update-ref', '-d', `refs/remotes/origin/${BRANCH}`); const r = await w.setup(); ends(r, 3, 'failed'); assert.match(r.said, /cannot tell/);
}));

test('the PR of the branch we stand on comes first, not the newest one', () => within({}, async (w) => {
  await w.setup(); w.prs.unshift({ html_url: 'newer', state: 'open', head: { ref: `teamwain/setup-${NEXT}`, repo: { full_name: 'acme/demo' } } }); w.git('push', '-q', 'origin', `main:teamwain/setup-${NEXT}`);
  w.zone(PRAGUE); const r = await w.setup(); ends(r, 0, 'done'); assert.match(r.said, /pull\/1/); assert.equal(zone(w), PRAGUE);
}));

test('files kept out by .gitignore are named', () => within({}, async (w) => {
  w.write('docs/\n', '.gitignore'); w.commit('ignore', '.gitignore'); w.git('push', '-q'); const first = await w.setup(); ends(first, 3, 'failed'); assert.match(first.said, /git add failed/);
  const r = await w.setup(); ends(r, 0, 'done'); assert.match(r.said, /kept out by \.gitignore[^\n]*docs\/instalace\.md/);
}));

test('a second PR on the same day gets a name of its own, also when the first one is only on GitHub', () => within({}, async (w) => {
  await w.setup(); w.close(w.prs[0], { merge: false }); w.clone('second'); ends(await w.setup(), 0, 'done'); assert.equal(w.prs[0].head.ref, `${BRANCH}-2`);
}));

test('the same answers again are never "not used", whatever they are; an answer nobody gave is not one', () => within({}, async (w) => {
  for (const more of [...SESSIONS.map((sessions) => ({ sessions, ...(sessions === 'agent-cli' ? { agent: 'gemini' } : {}) })), { run: 'server' }, { run: 'manual' }, { notify: 'none', build: 'none', deploy: 'none', projectLanguage: 'de' }, { notify: 'webhook', format: 'teams', deploy: 'command', build: 'eas', approvers: 'Second-User' }, { packageJson: 'own', installCommand: 'a', buildCommand: 'b', checkCommand: 'c', checkFullCommand: 'd' }]) {
    w.confirms = false; const first = await w.setup(more); assert.notEqual(first.code, 2, first.text); delete more.packageJson; const own = more.installCommand ? { ...more, packageJson: 'own' } : more, r = await w.setup(own); assert.doesNotMatch(r.manual.join('\n'), /not used|nicht übernommen/, JSON.stringify(more));
    w.git('clean', '-qfd');
  }
  await w.setup({ projectLanguage: 'cs' }); assert.equal((await w.setup()).code, 0);
}));

test('an owner nobody named is no answer, one that was named is', () => {
  const config = { project: {}, adapters: {}, trust: { actors: ['Jana'] } }, a = { owner: 'acme' };
  assert.deepEqual(unusedAnswers({ raw: {}, a, config }), []); assert.deepEqual(unusedAnswers({ raw: a, a, config }).map((u) => [u.path, u.write]), [['trust.actors', ['Jana', 'acme']]]); assert.deepEqual(unusedAnswers({ raw: { owner: 'jana' }, a: { owner: 'jana' }, config }), []);
});

for (const [answers, change] of [[{ run: 'server' }, 'dispatch.mode'], [{ sessions: 'agent-cli', agent: 'gemini' }, 'adapters.sessions'], [{ notify: 'webhook', format: 'teams' }, 'adapters.notify'], [{ projectLanguage: 'de' }, 'project.language']]) test(`an answer that differs is named and the way to change it works: ${change}`, () => within({}, async (w) => {
  await w.setup({ notify: 'webhook', format: 'slack', ...(answers.format ? { notify: 'none', format: undefined } : {}) }); const mine = answers.notify ? answers : { notify: 'webhook', format: 'slack', ...answers };
  let r = await w.setup(mine); assert.equal(r.code, 3, r.text);
  for (let i = 0; i < 2 && r.code === 3; i += 1) { const edits = [...r.manual[0].matchAll(/`([\w.-]+): ([^`]+)`/g)]; assert.ok(edits.length, r.text); if (!i) assert.ok(edits.some((e) => e[1] === change)); w.edit((c) => { for (const [, path, value] of edits) { const p = path.split('.'), last = p.pop(); p.reduce((o, k) => (o[k] ??= {}), c)[last] = JSON.parse(value); } }); r = await w.setup(mine); }
  ends(r, 0, 'done'); assert.equal(commandsIn(r.advice).length, 0);
}));
