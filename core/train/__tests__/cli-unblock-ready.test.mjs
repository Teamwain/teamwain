// T2g2b: the two CLIs that replace the inline `node -e` of upstream release-unblock-on-push.yml (jobs unblock / ready). Injected client and project data, no network.
// Checks: an invalid PR number = exit 0 without any API call (as upstream); the project config and the default branch come from the DEFAULT BRANCH data; values from the event only through env.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main as unblockMain } from '#core/train/cli/unblock-on-push.mjs';
import { main as readyMain } from '#core/train/cli/ready-on-push.mjs';
import { BLOCKED_MARK } from '#core/train/captain.mjs';
import { project, scripted, jobEnv, quiet, REPO } from './cli-helpers.mjs';

const sha = (c) => c.repeat(40);
const OLD = sha('a');
const NEW = sha('b');
const run = async (main, { env = {}, routes = [], p = project() } = {}) => {
  const s = scripted(routes);
  const j = jobEnv(env);
  try {
    const { result: code, lines } = await quiet(() => main({ argv: [], env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh } }));
    return { code, lines, s };
  } finally { j.cleanup(); p.cleanup(); }
};
const pullOf = (labels, head) => ({ number: 7, state: 'open', head: { sha: head, repo: { full_name: REPO } }, labels: labels.map((name) => ({ name })) });

test('unblock: an invalid PR number (empty, 0, -1, 1.5, text) -> exit 0 and no API call', async () => {
  for (const PR of ['', '0', '-1', '1.5', 'abc', '7; rm -rf /']) {
    const r = await run(unblockMain, { env: { PR } });
    assert.equal(r.code, 0, PR);
    assert.match(r.lines.join('\n'), /Neplatné číslo PR/);
    assert.equal(r.s.calls.length, 0, PR);
  }
});

test('unblock: ship-blocked by the captain + a new head -> the label is removed; nothing else is written', async () => {
  const r = await run(unblockMain, {
    env: { PR: '7' },
    routes: [
      ['GET', '/pulls/7', pullOf(['ship-blocked'], NEW)],
      ['GET', '/issues/7/events', [{ event: 'labeled', label: { name: 'ship-blocked' }, actor: { login: 'github-actions[bot]' }, created_at: '2026-12-01T10:00:00Z' }]],
      ['GET', '/issues/7/comments', [{ user: { login: 'github-actions[bot]' }, body: `${BLOCKED_MARK}${OLD} -->\nblocked`, created_at: '2026-12-01T10:00:05Z' }]],
      ['DELETE', '/issues/7/labels/ship-blocked', { status: 200, data: [] }],
    ],
  });
  assert.equal(r.code, 0);
  assert.match(r.lines.join('\n'), /ship-blocked sundán/);
  assert.deepEqual(r.s.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`), ['DELETE /issues/7/labels/ship-blocked']);
  assert.deepEqual(r.s.unexpected, []);
});

test('unblock: the same head as the blocked one -> no change, nothing written', async () => {
  const r = await run(unblockMain, {
    env: { PR: '7' },
    routes: [
      ['GET', '/pulls/7', pullOf(['ship-blocked'], OLD)],
      ['GET', '/issues/7/events', [{ event: 'labeled', label: { name: 'ship-blocked' }, actor: { login: 'github-actions[bot]' }, created_at: '2026-12-01T10:00:00Z' }]],
      ['GET', '/issues/7/comments', [{ user: { login: 'github-actions[bot]' }, body: `${BLOCKED_MARK}${OLD} -->\nblocked`, created_at: '2026-12-01T10:00:05Z' }]],
    ],
  });
  assert.match(r.lines.join('\n'), /beze změny/);
  assert.equal(r.s.calls.filter((c) => c.method !== 'GET').length, 0);
});

test('ready: an invalid PR number -> exit 0 and no API call', async () => {
  for (const PR of ['', '0', 'x']) {
    const r = await run(readyMain, { env: { PR, SENDER: 'repairer-user', BEFORE: OLD } });
    assert.equal(r.code, 0);
    assert.equal(r.s.calls.length, 0);
  }
});

test('ready: a push of a person with a new head -> ready-to-ship removed + one comment; the default branch comes from the project data', async () => {
  const r = await run(readyMain, {
    env: { PR: '7', SENDER: 'acme-dev', BEFORE: OLD },
    routes: [
      ['GET', '/pulls/7', pullOf(['ready-to-ship'], NEW)],
      ['GET', new RegExp(`^/commits/${NEW}/statuses$`), []], // #2113: no captain marker on the head
      ['GET', new RegExp(`^/commits/${NEW}$`), { sha: NEW, parents: [{ sha: OLD }], commit: { committer: { date: '2026-12-01T10:00:00Z' } } }],
      ['DELETE', '/issues/7/labels/ready-to-ship', { status: 200, data: [] }],
      ['POST', '/issues/7/comments', {}],
    ],
  });
  assert.equal(r.code, 0);
  assert.match(r.lines.join('\n'), /ready-to-ship sundán/);
  assert.deepEqual(r.s.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`), ['DELETE /issues/7/labels/ready-to-ship', 'POST /issues/7/comments']);
  assert.deepEqual(r.s.unexpected, []);
});

test('ready: a push of github-actions[bot] (SENDER from the event) -> no change, nothing written', async () => {
  const r = await run(readyMain, { env: { PR: '7', SENDER: 'github-actions[bot]', BEFORE: OLD } });
  assert.equal(r.code, 0);
  assert.equal(r.s.calls.filter((c) => c.method !== 'GET').length, 0);
  assert.match(r.lines.join('\n'), /beze změny/);
});

test('ready: the data of the default branch unreadable -> a red run (fail closed), no label touched', async () => {
  const p = project();
  p.readRef = async () => { throw new Error('contents API 404'); };
  const s = scripted([]);
  const j = jobEnv({ PR: '7', SENDER: 'acme-dev', BEFORE: OLD });
  try {
    await assert.rejects(() => readyMain({ argv: [], env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh } }), /contents API 404/);
    assert.equal(s.calls.filter((c) => c.method !== 'GET').length, 0);
  } finally { j.cleanup(); p.cleanup(); }
});
