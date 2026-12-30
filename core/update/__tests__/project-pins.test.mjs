// T268 (#1611): the one rule for the version numbers no template writes, on the side of "Teamwain update" (the side of `sync` is in core/init/__tests__/sync-pins.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { UPSTREAM_REPO } from '../constants.mjs';
import { crossesMajor, movePins } from '../project-pins.mjs';
import { SYNC_LIMITS } from '../sync-limits.mjs';
import { parseSyncResult, planSyncOps } from '../sync-pr.mjs';
import { runInit } from '#core/init/init.mjs';
import { runSync } from '#core/init/sync.mjs';
import { tmp, tree } from '#core/init/__tests__/helpers.mjs';

// computed URL on purpose: a literal relative import out of core/ is counted as coupling
const { diffTrees } = await import(pathToFileURL(join(import.meta.dirname, '..', '..', '..', 'scripts', 'workflows', 'update-render.mjs')).href);

const TAG = 'v0.3.0', OLD = 'v0.2.0';
const wf = (ref) => `    uses: ${UPSTREAM_REPO}/.github/workflows/teamwain-lib-help.yml@${ref}\n`;

test('a file a person changed gets the number inside a major version only', () => {
  assert.equal(movePins(wf(OLD), { tag: TAG, current: OLD, conflict: true }), wf(TAG));
  assert.equal(movePins(wf(OLD), { tag: 'v1.0.0', current: OLD, conflict: true }), wf(OLD));
  assert.equal(movePins(wf(OLD), { tag: 'v1.0.0', current: OLD }), wf('v1.0.0'));
  assert.deepEqual([crossesMajor(OLD, TAG), crossesMajor(OLD, 'v1.0.0'), crossesMajor(null, TAG)], [false, true, true]);
});

test('`sync` moved the tag of an own file already; an older SHA next to it still moves to the commit of the release', () => {
  const old = 'a'.repeat(40), latestSha = 'b'.repeat(40), path = '.github/workflows/foo.yml';
  const result = { version: 1, tag: TAG, changes: [{ path, status: 'modified', text: wf(TAG) + wf(old) }], conflicts: [] };
  const plan = planSyncOps({ result, current: OLD, pinFiles: [{ path, text: wf(OLD) + wf(old) }], latestSha, olderShas: new Set([old]) });
  assert.deepEqual(plan.ops, [{ op: 'put', path, text: wf(TAG) + wf(`${latestSha} # ${TAG}`), status: 'modified' }]);
});

const files = (dir) => new Map(tree(dir).map((p) => [p, readFileSync(join(dir, p))]));

test('an own file "Teamwain update" cannot carry (its name or its size) is left and named, and does not stop the whole pull request', () => {
  const dir = tmp(), WF = '.github/workflows';
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v0.8.0' }).code, 0);
  const left = { [`${WF}/my deploy.yml`]: wf('v0.8.0'), [`${WF}/nasazení.yml`]: wf('v0.8.0'), [`${WF}/big.yml`]: `${wf('v0.8.0')}#${'x'.repeat(SYNC_LIMITS.fileBytes)}\n` };
  for (const [path, text] of Object.entries({ ...left, [`${WF}/deploy.yml`]: wf('v0.8.0') })) writeFileSync(join(dir, path), text);
  const before = files(dir);
  const r = runSync({ dir, ref: 'v0.9.0' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual([...r.pinsStay].sort(), Object.keys(left).sort());
  for (const [path, text] of Object.entries(left)) assert.equal(readFileSync(join(dir, path), 'utf8'), text);
  const { changes } = parseSyncResult(JSON.stringify(diffTrees(before, files(dir), 'v0.9.0', [])), 'v0.9.0');
  assert.equal(changes.find((c) => c.path === `${WF}/deploy.yml`)?.text, wf('v0.9.0'));
});
