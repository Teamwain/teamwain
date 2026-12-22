// T27 (#461): the weekly waitlist report - read-only client of the public repo, one line per language, wired into the weekly workflow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeReadApi, waitlistReport } from '../report.mjs';
import { WAITLIST_REPO } from '#core/ui/waitlist.mjs';
import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';

const fake = (status, data) => async () => ({ ok: status === 200, status, json: async () => data });

test('the client reads only GET under the public repo', async () => {
  const api = makeReadApi({ fetchImpl: fake(200, {}) });
  await assert.rejects(() => api('POST', `/repos/${WAITLIST_REPO}/issues`), /read only/);
  await assert.rejects(() => api('GET', '/repos/someone/else'), /read only/);
  assert.deepEqual(await api('GET', `/repos/${WAITLIST_REPO}`), {});
});

test('the report has one line per language; a GitHub failure gives no line', async () => {
  const api = async (m, path) => (path === `/repos/${WAITLIST_REPO}` ? { stargazers_count: 5 } : []);
  const lines = await waitlistReport({ api });
  assert.equal(lines.length, 3);
  assert.ok(lines.every((l) => l.startsWith('- ') && l.includes('5')));
  assert.deepEqual(await waitlistReport({ api: async () => { throw new Error('down'); } }), []);
});

test('the weekly workflow runs the report without a secret and without a write', { skip: SKIP_IN_SNAPSHOT }, () => {
  const wf = readFileSync(fileURLToPath(new URL('../../../.github/workflows/teamwain-upstream-sync.yml', import.meta.url)), 'utf8');
  const step = wf.split(/^ {6}- /m).find((x) => x.startsWith('name: Waitlist line'));
  assert.ok(step, 'the step exists');
  assert.match(step, /node scripts\/waitlist\/report\.mjs/);
  assert.ok(!/secrets\./.test(step) && !/^\s+if:/m.test(step));
});
