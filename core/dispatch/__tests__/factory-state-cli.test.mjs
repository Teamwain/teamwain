// T4e (issue #154): the CLI wrapper core/dispatch/bin/factory-state.mjs over the ported factory-state library (upstream scripts/ops/factory-state.mjs). A fake GitHub client, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './dispatch-helpers.mjs'; // pins the project root to the sample project
import { main, parseArgs } from '../bin/factory-state.mjs';

/** A client that serves an empty factory and records every call; `fail` makes the first read throw. */
const fakeGh = ({ fail = null } = {}) => {
  const calls = [];
  const gh = {
    repo: 'acme/demo',
    call: async (method, path) => { calls.push([method, path]); if (fail) throw new Error(fail); return path.startsWith('/actions/runs') ? { workflow_runs: [] } : {}; },
    raw: async () => { throw new Error('raw is not used'); },
    paginate: async (path) => { calls.push(['GET', path]); if (fail) throw new Error(fail); return []; },
  };
  return { gh, calls };
};
const run = async (argv, opts) => { const out = []; const code = await main(argv, { write: (s) => out.push(s), ...opts }); return { code, text: out.join('\n') }; };

test('parseArgs: --json, --pr with several numbers (also repeated), an unknown flag or a --pr without a number is an error', () => {
  assert.deepEqual(parseArgs([]), { json: false, only: [] });
  assert.deepEqual(parseArgs(['--json', '--pr', '1', '2', '--pr', '3']), { json: true, only: [1, 2, 3] });
  assert.throws(() => parseArgs(['--pr']), /--pr čeká číslo/);
  assert.throws(() => parseArgs(['--pr', 'x']), /--pr čeká číslo/);
  assert.throws(() => parseArgs(['--nope']), /neznámý argument/);
});

test('an empty factory: the text and the JSON form, only GET calls, exit 0', async () => {
  const { gh, calls } = fakeGh();
  const text = await run([], { gh });
  assert.equal(text.code, 0, text.text);
  assert.ok(text.text.length > 0);
  const json = await run(['--json'], { gh });
  assert.equal(json.code, 0);
  const state = JSON.parse(json.text);
  assert.deepEqual([state.prs, state.queue, state.failedRuns], [[], [], []]);
  assert.ok(calls.length > 0 && calls.every(([m]) => m === 'GET'));
});

test('a read error is reported without a token and the exit code is 1; a bad argument is exit 1 with the usage', async () => {
  const bad = await run([], { gh: fakeGh({ fail: 'HTTP 403 Bearer ghp_SECRET123 denied' }).gh });
  assert.equal(bad.code, 1);
  assert.match(bad.text, /čtení GitHubu selhalo/);
  assert.doesNotMatch(bad.text, /ghp_SECRET123/);
  const arg = await run(['--x'], { gh: fakeGh().gh });
  assert.equal(arg.code, 1);
  assert.match(arg.text, /použití: factory-state\.mjs/);
});
