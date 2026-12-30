// CH17: the setup files could not go into the default branch: `progress` tells the wizard where they wait. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_CONNECTED_MARK, START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { harness, signIn } from './worker-harness.mjs';

const install = () => ({ number: 1, title: `${START_TITLE_PREFIX} Install teamwain`, user: { login: 'alice' }, body: '### AI mode\n\nchat-task\n' });

const answer = async (what, comments, over = {}) => { const h = harness({ gh: { configExists: true, issues: [install()], comments, ...over }, env: { HANDOVER: 'on' } }); return { body: await (await h.req('GET', `/api/projects/proj/${what}`, { token: (await signIn(h)).token })).json(), calls: h.github.calls }; };
const says = async (...o) => (await answer('progress', ...o)).body.filesUrl;
const by = (login, body) => ({ user: { login }, body }), bot = (n) => by('github-actions[bot]', `## x\n<!-- teamwain-files-wait v1 #${n} -->`), isIn = by('github-actions[bot]', '## x\n<!-- teamwain-files-in v1 -->'), mark = by('alice', AI_CONNECTED_MARK);
const PULL = 'https://github.com/alice/proj/pull/7', ISSUE = 'https://github.com/alice/proj/issues/1';

test('CH17: the setup files wait for the person: progress and lookup say where, from the comment of the installation only', async () => {
  assert.equal(await says([bot(7)]), PULL); assert.equal((await answer('lookup', [bot(7)])).body.filesUrl, PULL);
  assert.equal(await says([bot(0)]), ISSUE, 'no PR: the comment there says what to do');
  for (const [name, comments, over] of [['nothing waits', []], ['written by somebody else', [by('mallory', bot(7).body), by('alice', bot(7).body)]], ['not installed yet', [bot(7)], { configExists: false }], ['a broken mark', [bot('7/../x')]]]) assert.equal(await says(comments, over), undefined, name);
});

test('M4: only the newest installation counts: a newer PR, none, or the files are in', async () => {
  assert.equal(await says([bot(7), bot(9)]), 'https://github.com/alice/proj/pull/9'); assert.equal(await says([bot(7), bot(0)]), ISSUE, 'never back to the old PR');
  for (const what of ['progress', 'lookup']) assert.equal((await answer(what, [bot(7), isIn])).body.filesUrl, undefined);
  assert.equal(await says([isIn, bot(7), by('github-actions[bot]', 'something else')]), PULL);
});

test('M5: it is said also once Claude is connected, until the merge is proven; without the right to the changes nobody claims it', async () => {
  for (const what of ['progress', 'lookup']) {
    assert.equal((await answer(what, [bot(7), mark])).body.filesUrl, PULL, `${what}: the right is missing`);
    assert.equal((await answer(what, [bot(7), mark], { pull: { merged: false, state: 'open' } })).body.filesUrl, PULL, `${what}: open`);
    assert.equal((await answer(what, [bot(7), mark], { pull: { merged: true, state: 'closed' } })).body.filesUrl, undefined, `${what}: merged`);
    assert.equal((await answer(what, [bot(7), mark], { pull: { merged: false, state: 'closed' } })).body.filesUrl, ISSUE, `${what}: closed without a merge brings nothing in`);
  }
  const { body, calls } = await answer('progress', [bot(7), mark], { pull: { merged: true, state: 'closed' } }); assert.ok(body.steps.every((s) => s.state === 'done'));
  assert.deepEqual(calls.filter((c) => c.url.endsWith('/access_tokens')).map((c) => JSON.parse(c.body)).at(-1), { repositories: ['proj'], permissions: { pull_requests: 'read' } }, 'one project, read only');
  assert.ok(!(await answer('progress', [mark])).calls.some((c) => /pull_requests/.test(c.body ?? '')), 'nothing waits = not asked');
});
