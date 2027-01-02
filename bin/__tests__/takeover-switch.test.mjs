// T94l (#967): the commands `takeover switch` and `takeover back`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { github, project } from '#core/takeover/__tests__/switch-helpers.mjs';
import { main } from '../commands/takeover.mjs';

const run = async (argv, deps = {}) => { const out = []; const code = await main(argv, { env: { GH_TOKEN: 'x' }, write: (s) => out.push(s), sleep: async () => {}, wait: { rounds: 1, ms: 1 }, ...deps }); return { code, text: out.join('\n') }; };

test('the command: usage, no token, showing only, doing it, a refusal, GitHub that does not answer', async () => {
  const d = project(); const gh = github(d);
  for (const bad of [['switch'], ['switch', 'all'], ['back', 'merge', 'x'], ['back', 'merge', '--keep', 'a'], ['plan', '--old', 'a.yml'], ['plan', '--yes'], ['compare', 'merge']]) assert.equal((await run([...bad, '--dir', d])).code, 2, bad.join(' '));
  const none = await run(['switch', 'merge', '--dir', d, '--language', 'en'], { env: {} });
  assert.deepEqual([none.code, /GH_TOKEN/.test(none.text)], [2, true]);
  const shown = await run(['switch', 'merge', '--not-compared', '--dir', d, '--language', 'en'], { gh });
  assert.deepEqual([shown.code, gh.log.length, /without a finished comparison/.test(shown.text)], [0, 0, true]);
  assert.equal((await run(['switch', 'merge', '--not-compared', '--yes', '--dir', d], { gh })).code, 0);
  assert.equal(gh.vars.TEAMWAIN_MERGE_ENABLED, 'true');
  assert.equal((await run(['switch', 'merge', '--old', 'nope.yml', '--dir', d], { gh })).code, 2);
  const dead = github(d, { fail: () => 403 });
  const failed = await run(['back', 'merge', '--yes', '--dir', d, '--language', 'en'], { gh: dead });
  assert.deepEqual([failed.code, /do it by hand[^]*TEAMWAIN_MERGE_ENABLED/.test(failed.text)], [1, true]);
  const json = await run(['back', 'merge', '--json', '--dir', d], { gh });
  assert.deepEqual([json.code, JSON.parse(json.text).files], [0, ['old-train.yml']]);
});
