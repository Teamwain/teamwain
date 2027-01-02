// T284 (#1649): the deployed Cron Triggers are compared with wrangler.toml. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check, TRIES, wanted } from '../cron-check.mjs';

const toml = readFileSync(new URL('../../../worker/wrangler.toml', import.meta.url), 'utf8');
const env = { CLOUDFLARE_API_TOKEN: 'the-token', CLOUDFLARE_ACCOUNT_ID: 'the-account' };
/** `answers`: one per try, the last one stays: a list of schedules, a status, or an error. */
async function run(answers, over = env) {
  const asked = [], out = [];
  const fetch = async (url, init) => {
    const a = answers[Math.min(asked.length, answers.length - 1)]; asked.push({ url, init });
    if (a instanceof Error) throw a;
    return Array.isArray(a) ? Response.json({ result: { schedules: a.map((cron) => ({ cron })) } }) : Response.json({}, { status: a });
  };
  const ok = await check({ toml, env: over, fetch, sleep: async () => {}, log: (l) => out.push(l) });
  assert.doesNotMatch(out.join('\n'), /the-token|the-account/);
  return { ok, asked, out: out.join('\n') };
}
const { name, crons } = wanted(toml);

test('the same in any order passes, also when it shows only after a while; only a GET of this Worker', async () => {
  assert.equal(crons.length, 2);
  const r = await run([[...crons].reverse()]);
  assert.deepEqual([r.ok, r.asked.length, r.asked[0].init.method], [true, 1, undefined]);
  assert.ok(r.asked[0].url.endsWith(`/workers/scripts/${name}/schedules`));
  assert.equal((await run([404, [crons[0]], crons])).ok, true);
});

test('a missing or an extra one fails and is named', async () => {
  const less = await run([[crons[0]]]);
  assert.deepEqual([less.ok, less.asked.length], [false, TRIES]); assert.ok(less.out.includes(`not deployed: ${crons[1]};`));
  const more = await run([[...crons, '1 2 3 4 5']]);
  assert.equal(more.ok, false); assert.ok(more.out.includes('not in wrangler.toml: 1 2 3 4 5'));
});

test('no answer, a refusal or no settings is a failure, never a pass', async () => {
  assert.match((await run([403])).out, /Cloudflare answered 403/);
  assert.match((await run([new Error('secret detail the-token')])).out, /could not be asked/);
  assert.equal((await run([crons], {})).ok, false);
  assert.throws(() => wanted('name = "x"\n'), /no \[triggers\]/);
});
