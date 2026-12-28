// T94g2 (#922): the command `teamwain takeover compare` — arguments, exit codes, language, only GET.
import test from 'node:test';
import assert from 'node:assert/strict';
import { run as teamwain } from '../teamwain.mjs';
import { github, project, TRAIN } from '#core/takeover/__tests__/replay-helpers.mjs';

const ENV = { GH_TOKEN: 'ghp_' + 'x'.repeat(36) };
const start = async (t, args, { gh = github([{ n: 1 }]), env = ENV, dir = project(t, { train: { ...TRAIN, redCheckWatch: ['test'] } }) } = {}) => {
  const { code, lines } = await teamwain(['takeover', 'compare', '--dir', dir, ...args], { env, fetchImpl: gh.fetchImpl });
  assert.ok(gh.calls.every((c) => c.method === 'GET'));
  return { code, text: lines.join('\n'), calls: gh.calls.length };
};

test('compares, in the language of the project or the asked one, as text or JSON', async (t) => {
  const cs = await start(t, []);
  assert.deepEqual([cs.code, /^Zpětné porovnání acme\/shop: 1 z 1 PR/.test(cs.text)], [0, true]);
  assert.match((await start(t, ['--language', 'de'])).text, /^Rückblick auf acme\/shop/);
  const json = JSON.parse((await start(t, ['--json', '--limit', '1'])).text);
  assert.deepEqual([json.limit, json.parts.map((p) => p.part)], [1, ['checks', 'approval', 'merge', 'deploy']]);
  assert.match((await start(t, ['--pull', '1'])).text, /PR #1\n/);
});

test('bad usage stops before the network', async (t) => {
  for (const args of [['--limit', '0'], ['--limit', '201'], ['--limit', 'x'], ['--pull', '0'], ['--pull', '1', '--limit', '2'], ['--apply'], ['--answers', 'x.json'], ['--language', 'xx']]) {
    const { code, calls } = await start(t, args);
    assert.deepEqual([code, calls], [2, 0], args.join(' '));
  }
  assert.deepEqual([(await start(t, [], { env: {} })).code, (await start(t, [], { env: {} })).calls], [2, 0]);
  for (const other of ['plan', 'remove']) for (const o of ['--limit', '--pull']) assert.equal((await teamwain(['takeover', other, o, '1'], { env: {} })).code, 2);
});

test('a comparison that failed or is not complete ends with 1 and a sentence', async (t) => {
  assert.deepEqual(await start(t, ['--pull', '7']).then((r) => [r.code, r.text]), [1, 'PR #7 v repozitáři není.']);
  const denied = await start(t, [], { gh: github([{ n: 1 }], { broken: { '/pulls': { status: 401, message: `bad ${ENV.GH_TOKEN}` } } }) });
  assert.deepEqual([denied.code, denied.text.startsWith('Porovnání se nepovedlo: '), denied.text.includes(ENV.GH_TOKEN)], [1, true, false]);
  const low = await start(t, [], { gh: github([{ n: 1 }, { n: 2 }], { remaining: () => 50 }) });
  assert.deepEqual([low.code, low.text.startsWith('⚠️ NEÚPLNÉ')], [1, true]);
});
