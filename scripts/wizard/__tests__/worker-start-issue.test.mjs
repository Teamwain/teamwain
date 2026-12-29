// Wizard backend (T88j, #889): WHOSE installation issue makes POST /api/projects answer `already-started` = only that of a person the bootstrap starts for
// (core/setup/ci.mjs CI_ASSOCIATIONS), what happens when the query for the oldest issues fails,
// and WHOSE bootstrap run decides the step `install` of the progress (T88k, #891). No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CI_ASSOCIATIONS } from '#core/setup/ci.mjs';
import { issueBody, START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { harness, signIn } from './worker-harness.mjs';

const install = (login, association, over = {}) => ({ number: 1, state: 'open', title: `${START_TITLE_PREFIX} Install teamwain`, user: { login }, author_association: association, body: issueBody({}), ...over });
const others = (n) => Array.from({ length: n }, (_, i) => ({ number: 1000 - i, title: `Change ${i}`, user: { login: 'alice' }, author_association: 'OWNER', body: '' }));
const issueLists = (calls) => calls.filter((c) => c.method === 'GET' && /\/issues\?/.test(c.url));

/** One request of the signed-in owner (alice): the answer, the calls it made and the issues it opened. */
async function ask(gh, method, path, body, env) {
  const h = harness({ gh, env });
  const { token } = await signIn(h);
  const before = h.github.calls.length;
  const res = await h.req(method, path, { token, body });
  const calls = h.github.calls.slice(before);
  return { status: res.status, body: await res.json(), calls, opened: calls.filter((c) => c.method === 'POST' && c.url.endsWith('/issues')).length };
}
const start = (gh) => ask(gh, 'POST', '/api/projects', { repo: 'proj', answers: {} });

test('T88j (#889): an issue of a stranger with the title of the installation does not block the owner, and costs no extra call', async () => {
  const plain = (await start({ issues: [] })).calls.length;
  for (const association of ['NONE', 'CONTRIBUTOR', 'FIRST_TIMER', 'FIRST_TIME_CONTRIBUTOR', 'MANNEQUIN', undefined]) {
    for (const state of ['open', 'closed']) {
      const r = await start({ issues: [install('mallory', association, { state })] });
      assert.deepEqual([r.status, r.opened, r.calls.length], [201, 1, plain], `${association} ${state}`);
    }
  }
  const far = await start({ issues: [...others(40), install('mallory', 'NONE')] });
  assert.deepEqual([far.status, far.opened, issueLists(far.calls).length], [201, 1, 3], 'among the oldest ones; the third list is the one after the claim (T100i)');
});

test('T88j (#889): the issue of the owner blocks, open or closed, also with an issue of a stranger in front of it', async () => {
  const stranger = install('mallory', 'NONE', { number: 9 });
  for (const state of ['open', 'closed']) {
    for (const own of [install('alice', 'OWNER', { state }), install('Alice', undefined, { state })]) {
      for (const [issues, lists] of [[[own], 1], [[stranger, own], 1], [[stranger, ...others(40), own], 2]]) {
        const r = await start({ issues });
        assert.deepEqual([r.status, r.body, r.opened, issueLists(r.calls).length], [409, { error: 'already-started' }, 0, lists], `${state}, ${issues.length} issues`);
      }
    }
  }
});

test('T88j (#889): the installation of anybody the bootstrap starts for (a collaborator too) is not started a second time', async () => {
  for (const association of CI_ASSOCIATIONS) {
    for (const state of ['open', 'closed']) {
      for (const issues of [[install('bob', association, { state })], [...others(40), install('bob', association, { state })], [install('mallory', 'NONE', { number: 9 }), install('bob', association, { state })]]) {
        const r = await start({ issues });
        assert.deepEqual([r.status, r.body, r.opened], [409, { error: 'already-started' }, 0], `${association} ${state}, ${issues.length} issues`);
      }
    }
  }
});

test('T88j (#889): when the query for the oldest issues fails, nothing is opened and the lookup promises no connected AI', async () => {
  for (const [oldestFails, status] of [[500, 502], ['network', 500]]) {
    const gh = { issues: others(40), oldestFails };
    const r = await start(gh);
    assert.deepEqual([r.status, r.opened, issueLists(r.calls).length], [status, 0, 2], String(oldestFails));
    // the secret is there, so an answer built from the first page alone would say `aiConnected: true`
    const l = await ask({ ...gh, configExists: true, secretExists: true }, 'GET', '/api/projects/proj/lookup', undefined, { HANDOVER: 'on' });
    assert.deepEqual([l.status, l.body.installed, l.body.aiConnected, issueLists(l.calls).length], [200, true, false, 2], String(oldestFails));
  }
});

test('T88j (#889): the query for the oldest issues asks for 100 on a page, so an installation issue that is the 100th still blocks', async () => {
  const r = await start({ issues: [...others(40), install('alice', 'OWNER'), ...others(99)] });
  assert.deepEqual([r.status, r.opened], [409, 0]);
  assert.deepEqual(issueLists(r.calls).map((c) => new URL(c.url).searchParams.get('per_page')), ['30', '100']);
});

test('T88k (#891): a failed run older than the installation issue of the owner (a stranger started it) leaves the step running; a failed run of the owner is a failure', async () => {
  const issues = [install('alice', 'OWNER', { number: 2, created_at: '2026-12-23T20:00:10Z' }), install('mallory', 'NONE', { created_at: '2026-12-23T19:59:00Z' })];
  const progress = (run) => ask({ issues, run }, 'GET', '/api/projects/proj/progress');
  const plain = (await progress(null)).calls.length;
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'startup_failure']) {
    for (const [created_at, state] of [['2026-12-23T19:59:02Z', 'running'], ['2026-12-23T20:00:09Z', 'running'], ['2026-12-23T20:00:10Z', 'failed'], ['2026-12-23T20:00:13Z', 'failed']]) {
      const r = await progress({ status: 'completed', conclusion, created_at });
      assert.deepEqual([r.status, r.body.steps.map((s) => `${s.id} ${s.state}`), r.calls.length], [200, ['repo done', 'issue done', `install ${state}`, 'secret pending'], plain], `${conclusion} ${created_at}`);
    }
  }
});
