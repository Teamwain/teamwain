// PUSHWF-STITEK-1 (#2113): syncHead writes the captain marker BEFORE the PR branch moves; a failed write = no PATCH. node --test, no network.
// Ported from <upstream> scripts/release/__tests__/captain-sync-mark.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncHead, writeCaptainSyncMark, CAPTAIN_SYNC_CONTEXT } from '#core/train/captain-sync-mark.mjs';

const REPO = 'acme/demo';
const S = (c) => c.repeat(40);
const HEAD = S('a'); const MASTER = S('b'); const TREE = S('d'); const NEW = S('c');
const RUN_URL = `https://github.com/${REPO}/actions/runs/77`;

function world({ statusHttp = 201, statusThrows = false } = {}) {
  const log = [];
  let branch = HEAD;
  const gh = {
    repo: REPO,
    async call(method, path) {
      log.push(`${method} ${path}`);
      if (method === 'GET' && path === `/compare/${MASTER}...${HEAD}`) return { behind_by: 2 };
      if (method === 'GET' && path === `/git/commits/${HEAD}`) return { tree: { sha: S('e') } };
      if (method === 'POST' && path === '/git/commits') return { sha: NEW };
      if (method === 'GET' && path === '/pulls/7') return { head: { sha: branch } };
      throw new Error(`neočekávané ${method} ${path}`);
    },
    async raw(method, path, body) {
      log.push(`${method} ${path}`);
      if (method === 'POST' && path === `/statuses/${NEW}`) {
        if (statusThrows) throw new Error('HTTP 403');
        gh.status = body;
        return { status: statusHttp, data: {} };
      }
      if (method === 'PATCH' && path === '/git/refs/heads/claude/x') { branch = body.sha; return { status: 200, data: {} }; }
      throw new Error(`neočekávané ${method} ${path}`);
    },
  };
  return { gh, log };
}
const args = (extra = {}) => ({ pull: { head: { ref: 'claude/x' } }, entry: { n: 7, head: HEAD, tree: TREE }, expected: MASTER, sleepFn: async () => {}, waitMs: 0, pollMs: 0, runUrl: RUN_URL, ...extra });

test('syncHead: status release-train/captain-sync se zapíše před posunem větve', async () => {
  const { gh, log } = world();
  const r = await syncHead(gh, args());
  assert.deepEqual(r, { ok: true, sha: NEW, pushed: true });
  const iStatus = log.indexOf(`POST /statuses/${NEW}`);
  const iPatch = log.indexOf('PATCH /git/refs/heads/claude/x');
  assert.ok(iStatus >= 0 && iStatus < iPatch, log.join('\n'));
  assert.deepEqual(gh.status, { state: 'success', context: CAPTAIN_SYNC_CONTEXT, description: `from=${HEAD} tree=${TREE}`, target_url: RUN_URL });
});

for (const [name, w, extra] of [
  ['HTTP 403 při zápisu statusu', { statusHttp: 403 }, {}],
  ['výjimka při zápisu statusu', { statusThrows: true }, {}],
  ['chybí odkaz na běh (runUrl)', {}, { runUrl: '' }],
  ['runUrl z cizího repa', {}, { runUrl: 'https://github.com/x/y/actions/runs/77' }],
]) {
  test(`syncHead: ${name} → { ok: false }, žádný PATCH větve`, async () => {
    const { gh, log } = world(w);
    const r = await syncHead(gh, args(extra));
    assert.equal(r.ok, false);
    assert.match(r.reason, /značka kapitána/);
    assert.ok(!log.some((l) => l.startsWith('PATCH')), log.join('\n'));
  });
}

test('writeCaptainSyncMark: neplatné SHA → nic nezapíše', async () => {
  const { gh, log } = world();
  assert.equal((await writeCaptainSyncMark(gh, { sha: 'x', from: HEAD, tree: TREE, runUrl: RUN_URL })).ok, false);
  assert.equal(log.length, 0);
});
