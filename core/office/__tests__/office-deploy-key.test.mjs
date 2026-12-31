// T117 (#1257): the key that puts out the apps is the key of a person, and the command says how the deploy ended. OFFLINE, invented names; the made-up Cloudflare behaves like the real one did on 27. 12. 2026.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '#bin/commands/office.mjs';
import { deployKeyPage } from '../deploy-key.mjs';
import { ACCOUNT, ADMIN, DEPLOY, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';

const OTHER = 'made-up-second-deploy-key-0123', OLD = 'Teamwain: puts out the apps', NEW = 'Teamwain: deploys the apps';
const run = async (cf, line, { env = { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY }, io, waits = [], notes = [], appFollows } = {}) => {
  const said = [], argv = line.match(/"[^"]*"|\S+/g).map((w) => w.replaceAll('"', '')), code = await main([...argv, '--lang', 'en'], { env, write: (l) => said.push(l), deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async (ms) => { waits.push(ms); }, dir: '/nowhere', io, note: (l) => notes.push(l), appFollows } }), text = said.join('\n');
  assert.ok(!notes.join('\n').includes(TOKEN) && !notes.join('\n').includes(DEPLOY) && !notes.join('\n').includes(OTHER), 'nor in the record for IT');
  for (const key of [TOKEN, DEPLOY, OTHER]) assert.ok(!text.includes(key), 'a key is never shown'); assert.doesNotMatch(text, /undefined|null|\{\w+\}|\[object/);
  return { code, text };
};
const APP = (name = 'stock') => `app --name ${name} --title "${name}" --admin ${ADMIN} --project acme/stock --yes`;
const ready = async () => { const cf = fakeCloudflare({ github: Object.fromEntries(['stock'].map((n) => [`acme/${n}`, { id: 7, owner: { id: 9, login: 'acme' }, name: n }])) }); assert.equal((await run(cf, `setup --admin ${ADMIN} --yes`)).code, 0); cf.log.length = 0; cf.people.set(OTHER, { id: 'e'.repeat(32) }); return cf; };
const settings = (cf, name = 'stock') => cf.builds.get(cf.workers.find((w) => w.name === name).id).production_settings, keyOf = (cf, name) => cf.buildTokens.find((t) => t.build_token_uuid === settings(cf, name).build_token_uuid);
/** An account from 0.7.0: the app is connected with a key of the account, which never put anything out. */
async function fromBefore(cf) { await run(cf, APP()); cf.tokens.push({ id: 'a'.repeat(32), name: OLD }, { id: 'b'.repeat(32), name: 'Something of the company' }); cf.buildTokens = [{ build_token_name: OLD, build_token_uuid: 'old', cloudflare_token_id: 'a'.repeat(32) }, { build_token_name: 'stock build token', build_token_uuid: 'hand', cloudflare_token_id: cf.people.get(OTHER).id }]; settings(cf).build_token_uuid = 'old'; cf.log.length = 0; cf.started.length = 0; }

const SECOND = { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: OTHER }, exists = (cf, id) => cf.buildTokens.some((t) => t.build_token_uuid === id);
const two = async () => { const cf = await ready(); for (const n of ['stock', 'trips']) await run(cf, APP(n)); cf.buildTokens[0].build_token_name = `${NEW} (2026-01-01T00:00:00)`; return cf; };

describe('the key that puts out the apps', () => {
  test('it is asked once, by a link with two rights and only for this account; pasted twice is the same; the next app does not ask', async () => {
    const cf = await ready(), asked = [], io = { askHidden: async (q) => { asked.push(q); return ` ${DEPLOY}${DEPLOY} `; }, close: () => {} }, env = { CLOUDFLARE_API_TOKEN: TOKEN };
    const { code, text } = await run(cf, APP(), { io, env }); assert.equal(code, 0, text); assert.equal(asked.length, 1); const link = new URL(/https:\S+/.exec(asked[0])[0]);
    assert.deepEqual([JSON.parse(link.searchParams.get('permissionGroupKeys')), link.searchParams.get('accountId'), link.searchParams.get('name')], [[{ key: 'workers_scripts', type: 'edit' }, { key: 'account_settings', type: 'read' }], ACCOUNT, NEW]);
    assert.equal(keyOf(cf).cloudflare_token_id, cf.people.get(DEPLOY).id); assert.match(text, /acme\/stock: is out/); assert.match(text, /Leave the key "Teamwain: deploys the apps" there[^]*--new-key/); assert.ok(!cf.tokens.some((t) => t.name === OLD));
    assert.equal((await run(cf, APP(), { io, env })).code, 0); assert.equal((await run(cf, APP('trips'), { io, env })).code, 0); assert.equal(asked.length, 1); assert.equal(cf.buildTokens.length, 1);
  });
  test('without --yes nobody is asked', async () => {
    const cf = await ready(), io = { askHidden: async () => { throw new Error('asked'); }, close: () => {} }; assert.equal((await run(cf, APP().replace(' --yes', ''), { io, env: { CLOUDFLARE_API_TOKEN: TOKEN } })).code, 0); assert.deepEqual(cf.changed(), []);
  });
  test('the key of the setup, a wrong one, one of another account, one that has ended and none at all: said before the first change', async () => {
    for (const [value, said, change] of [[TOKEN, /may do much more than put out apps[^]*https:/], ['short', /does not take this key/], ['made-up-key-of-the-account-0123', /does not take this key/], [DEPLOY, /does not take this key/, (cf) => { cf.people.get(DEPLOY).elsewhere = true; }], [DEPLOY, /does not take this key/, (cf) => { cf.people.get(DEPLOY).gone = true; }], ['', /The second key[^]*TEAMWAIN_DEPLOY_KEY/]]) {
      const cf = await ready(); change?.(cf); const { code, text } = await run(cf, APP(), { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: value } }); assert.equal(code, 1, value); assert.match(text, said); assert.deepEqual(cf.changed(), [], value); assert.ok(text.includes(deployKeyPage(ACCOUNT)));
    }
  });
  test('a key that may do more than it needs is taken, and said aloud with a way to a narrow one; a narrow one is not mentioned', async () => {
    const cf = await ready(); assert.doesNotMatch((await run(cf, APP())).text, /may do more than it needs/);
    const wide = await ready(); wide.people.get(DEPLOY).more = ['/d1/database', '/r2/buckets']; wide.r2.push('files'); const { code, text } = await run(wide, APP()); assert.equal(code, 0, text); assert.match(text, /may do more than it needs: D1, R2\./); assert.ok(text.includes(deployKeyPage(ACCOUNT))); assert.match(text, /run `teamwain office refresh --new-key`/);
    const tokens = await ready(); tokens.people.get(DEPLOY).more = ['/tokens']; assert.match((await run(tokens, APP())).text, /may do more than it needs: API tokens\./);
    const down = await ready(), real = down.fetchImpl; down.fetchImpl = async (u, i) => (i?.headers?.Authorization?.endsWith(DEPLOY) && /\/(?:d1\/database|r2\/buckets)(?:\?|$)/.test(u) ? new Response('{}', { status: 503 }) : real(u, i)); const seen = await run(down, APP()); assert.equal(seen.code, 0, seen.text); assert.match(seen.text, /did not say now whether[^]*: D1, R2\./); assert.doesNotMatch(seen.text, /may do more than it needs: D1, R2\. It stays/);
  });
  test('a deploy that did not work is said with the page of its reason, one that takes long too; nobody waits for ever', async () => {
    const cf = await ready(); await run(cf, APP()); cf.people.get(DEPLOY).gone = true; const bad = await run(cf, APP()); assert.equal(bad.code, 1); assert.match(bad.text, /the deploy did not work[^]*workers\/services\/view\/stock\/production\/builds\/[0-9a-f-]{36}[^]*--new-key/); assert.doesNotMatch(bad.text, /Now let people in/);
    const slow = await ready(), waits = []; slow.slow = 3; assert.match((await run(slow, APP(), { waits })).text, /acme\/stock: is out/); assert.deepEqual(waits, [5000, 5000, 5000]); waits.length = 0; slow.slow = 1000; const long = await run(slow, APP(), { waits }); assert.equal(long.code, 0); assert.match(long.text, /the deploy is still running/); assert.equal(waits.length, 48);
    const mute = await ready(), go = mute.fetchImpl; mute.fetchImpl = (href, init) => (/\/builds\/builds\//.test(String(href)) ? Response.json({ success: false, errors: [] }, { status: 403 }) : go(href, init)); waits.length = 0; assert.match((await run(mute, APP(), { waits })).text, /still running/); assert.equal(waits.length, 0, 'it will not say more');
  });
  test('an app connected with the old key of the account gets the new one, by either command; only our own useless key goes away', async () => {
    for (const line of [APP(), 'refresh --yes']) {
      const cf = await ready(); await fromBefore(cf); const { code, text } = await run(cf, line); assert.equal(code, 0, text); assert.equal(keyOf(cf).cloudflare_token_id, cf.people.get(DEPLOY).id); assert.match(text, /is out/);
      assert.deepEqual(cf.buildTokens.map((t) => t.build_token_name.replace(/ \(.*/, '')), ['stock build token', NEW]); assert.ok(cf.tokens.some((t) => t.name === 'Something of the company')); assert.ok(!cf.tokens.some((t) => t.name === OLD));
    }
  });
  test('a key somebody chose by hand stays, and nobody is asked for another', async () => {
    for (const line of [APP(), 'refresh --yes']) { const cf = await ready(); await fromBefore(cf); settings(cf).build_token_uuid = 'hand'; const { code, text } = await run(cf, line, { env: { CLOUDFLARE_API_TOKEN: TOKEN } }); assert.equal(code, 0, text); assert.equal(settings(cf).build_token_uuid, 'hand'); assert.match(text, /is out/); }
  });
  test('refresh --new-key: the person left; every app gets the new key, the one chosen by hand does not, and ours from before goes away', async () => {
    const cf = await ready(); for (const n of ['stock', 'trips', 'bills']) await run(cf, APP(n)); cf.buildTokens.push({ build_token_name: 'bills build token', build_token_uuid: 'hand', cloudflare_token_id: cf.people.get(OTHER).id }); settings(cf, 'bills').build_token_uuid = 'hand'; cf.people.get(DEPLOY).gone = true;
    const dead = await run(cf, 'refresh --yes'); assert.equal(dead.code, 1); assert.match(dead.text, /stock: the deploy did not work[^]*trips: the deploy did not work/); assert.match(dead.text, /bills: is out/);
    const refused = await run(cf, 'refresh --new-key --yes'), before = cf.buildTokens.length; assert.equal(refused.code, 1); assert.match(refused.text, /Nothing was changed/); assert.equal(cf.buildTokens.length, before);
    const { code, text } = await run(cf, 'refresh --new-key --yes', { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: OTHER } }); assert.equal(code, 0, text); for (const n of ['stock', 'trips']) assert.equal(keyOf(cf, n).cloudflare_token_id, cf.people.get(OTHER).id); assert.equal(settings(cf, 'bills').build_token_uuid, 'hand'); assert.equal(cf.buildTokens.length, 2);
  });
  test('ours from before stays while an app could still need it, and the newest one is used', async () => {
    const cf = await ready(); for (const n of ['stock', 'trips']) await run(cf, APP(n)); cf.buildTokens[0].build_token_name = `${NEW} (2026-01-01T00:00:00)`; const go = cf.fetchImpl, trips = cf.workers.find((w) => w.name === 'trips').id;
    cf.fetchImpl = (href, init) => (init?.method === 'PATCH' && String(href).endsWith(trips) ? Response.json({ success: false, errors: [] }, { status: 500 }) : go(href, init)); const env = { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: OTHER };
    assert.equal((await run(cf, 'refresh --new-key --yes', { env })).code, 1); assert.equal(cf.buildTokens.length, 2, 'trips still has the old one'); cf.fetchImpl = go; assert.equal((await run(cf, 'refresh --yes', { env: { CLOUDFLARE_API_TOKEN: TOKEN } })).code, 0); assert.equal(cf.buildTokens.length, 1); for (const n of ['stock', 'trips']) assert.equal(keyOf(cf, n).cloudflare_token_id, cf.people.get(OTHER).id);
  });
  test('--new-key does not delete a key which an app that is left still uses', async () => {
    const cf = await two(); settings(cf, 'trips').deploy_command = 'npx wrangler deploy'; const used = settings(cf, 'trips').build_token_uuid;
    const { text } = await run(cf, 'refresh --new-key --yes', { env: SECOND }); assert.ok(exists(cf, used)); assert.match(text, /put out by another command than ours[^]*trips/);
  });
  test('nor one of a Worker outside of the list', async () => {
    const cf = await two(), tag = 'd'.repeat(32), used = settings(cf).build_token_uuid; cf.workers.push({ name: 'web', id: tag }); cf.builds.set(tag, { production_settings: { build_token_uuid: used, deploy_command: 'npx wrangler deploy' } });
    const r = await run(cf, 'refresh --new-key --yes', { env: SECOND }); assert.equal(r.code, 0); assert.ok(exists(cf, used));
  });
  test('the old key stays until a deploy with the new one worked', async () => {
    const cf = await two(), used = settings(cf).build_token_uuid, go = cf.fetchImpl; // a living key with too few rights: every build fails
    cf.fetchImpl = async (h, i) => (/\/builds\/builds\//.test(String(h)) ? Response.json({ success: true, result: { build_outcome: 'fail' } }) : go(h, i));
    await run(cf, 'refresh --new-key --yes', { env: SECOND }); assert.ok(exists(cf, used));
  });
  test('keys of the company whose name only begins like ours stay', async () => {
    const cf = await two(); cf.buildTokens.push({ build_token_name: `${NEW} of marketing`, build_token_uuid: 'm1', cloudflare_token_id: 'x' }, { build_token_name: `${OLD} by hand`, build_token_uuid: 'm2', cloudflare_token_id: 'x' });
    const r = await run(cf, 'refresh --new-key --yes', { env: SECOND }); assert.equal(r.code, 0); assert.ok(exists(cf, 'm1')); assert.ok(exists(cf, 'm2'));
  });
  test('a key named like that by hand is not taken as ours for a new app', async () => {
    const cf = await ready(); cf.buildTokens.push({ build_token_name: `${NEW} of marketing`, build_token_uuid: 'm1', cloudflare_token_id: 'x' });
    await run(cf, APP()); assert.notEqual(settings(cf).build_token_uuid, 'm1');
  });
  test('a deploy that a newer one replaced is no failure', async () => {
    const cf = await ready(), go = cf.fetchImpl; cf.fetchImpl = async (h, i) => (/\/builds\/builds\//.test(String(h)) ? Response.json({ success: true, result: { build_outcome: 'skipped' } }) : go(h, i));
    const r = await run(cf, APP()); assert.equal(r.code, 0); assert.match(r.text, /a newer deploy took the place/);
  });
  test('the control: the old key goes away once everything is moved and works', async () => {
    const cf = await two(), used = settings(cf).build_token_uuid; const { code, text } = await run(cf, 'refresh --new-key --yes', { env: SECOND }); assert.equal(code, 0); assert.ok(!exists(cf, used)); assert.match(text, /no longer need the older key/);
  });
  const NARROW = { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: DEPLOY }, mayDo = (rights) => `may do more than it needs: ${rights}.`;
  test('CH32: the narrow key as the real Cloudflare answers it is taken without a word; the record for IT says what came', async () => {
    const cf = await ready(), notes = [], { code, text } = await run(cf, APP(), { env: NARROW, notes }); assert.equal(code, 0, text); assert.doesNotMatch(text, /may do (?:much )?more|did not say now/); assert.equal(keyOf(cf).cloudflare_token_id, cf.people.get(DEPLOY).id);
    assert.deepEqual(notes, ['/user/tokens/verify HTTP 200', '/access/organizations HTTP 403 (10000)', '/access/policies HTTP 200, empty', '/access/apps HTTP 200, empty', '/access/service_tokens HTTP 200, empty', '/d1/database HTTP 401 (10000)', '/tokens HTTP 403 (9109)', '/r2/buckets HTTP 403 (10000)']);
  });
  test('the very same key as the one of the setup is known by itself: nothing is asked with it', async () => {
    const cf = await ready(), notes = [], { code, text } = await run(cf, APP(), { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: TOKEN }, notes }); assert.equal(code, 1); assert.match(text, /may do much more than put out apps/); assert.deepEqual(notes, ['the same as the key of the setup']); assert.deepEqual(cf.changed(), []);
  });
  test('an older key of the setup is refused too: it would lie at Cloudflare with rights to the locks; the organization a policy, a lock or a service token is the proof, each alone', async () => {
    for (const [what, more] of [['all', { wide: true }], ['the organization', { more: ['/access/organizations'] }], ['the policies', { more: ['/access/policies'] }], ['the locks', { more: ['/access/apps'] }], ['the service tokens', { more: ['/access/service_tokens'] }], ['the organization cannot be asked', { more: ['/access/policies'], odd: { '/access/organizations': 500 } }]]) {
      const cf = await ready(), notes = []; Object.assign(cf.people.get(OTHER), more); const { code, text } = await run(cf, APP(), { env: SECOND, notes }); assert.equal(code, 1, what); assert.match(text, /may do much more than put out apps/); assert.deepEqual(cf.changed(), []); assert.equal(cf.buildTokens.length, 0); assert.ok(notes.some((l) => /^\/access\/\w+ HTTP 200, rows: \d+$/.test(l)));
    }
  });
  test('N1: when Cloudflare does not say whether the key sees the locks, it is not stored: a full one would stay there; the person tries again with the same key', async () => {
    const LATER = /did not say now whether the key[^]*not stored\. Try again in a moment/, all = (status) => Object.fromEntries(['organizations', 'policies', 'apps', 'service_tokens'].map((x) => [`/access/${x}`, status]));
    for (const [odd, more] of [[all(500), { wide: true }], [all(429), {}], ...Object.keys(all(0)).flatMap((path) => [503, 404, 400].map((status) => [{ [path]: status }, {}]))]) {
      const cf = await ready(), notes = []; Object.assign(cf.people.get(DEPLOY), more, { odd }); const { code, text } = await run(cf, APP(), { env: NARROW, notes }), why = JSON.stringify(odd); assert.equal(code, 1, why); assert.match(text, LATER, why); assert.deepEqual(cf.changed(), [], why); assert.equal(cf.buildTokens.length, 0, why);
      for (const [path, status] of Object.entries(odd)) assert.ok(notes.includes(`${path} HTTP ${status} (1000)`), why);
      Object.assign(cf.people.get(DEPLOY), { odd: {}, wide: false }); assert.equal((await run(cf, APP(), { env: NARROW })).code, 0, 'the same key a moment later');
    }
    const early = fakeCloudflare(), notes = []; early.people.get(DEPLOY).odd = all(500); const { code, text } = await run(early, `setup --admin ${ADMIN}`, { env: NARROW, appFollows: true, notes }); assert.equal(code, 0, text); assert.doesNotMatch(text, LATER); assert.ok(notes.some((l) => /^the second key was not checked/.test(l)), 'the plan of the desk only records it');
  });
  test('10042 = the account has no storage: the key has that right, so it is said, and it is never a refusal', async () => {
    const cf = await ready(), notes = []; cf.storage = false; cf.people.get(DEPLOY).more = ['/r2/buckets']; const { code, text } = await run(cf, APP(), { env: NARROW, notes }); assert.equal(code, 0, text); assert.ok(text.includes(mayDo('R2')), text); assert.ok(notes.includes('/r2/buckets HTTP 403 (10042)'));
    const off = await ready(); off.storage = false; assert.doesNotMatch((await run(off, APP(), { env: NARROW })).text, /R2/);
  });
  test('the key of the setup without the right to the locks gets empty lists: it is told so, not that there is no desk, and nothing is made', async () => {
    for (const line of [APP(), 'refresh --yes']) { const cf = await ready(); cf.blind = true; const { code, text } = await run(cf, line); assert.equal(code, 1); assert.match(text, /refused the key \(Access: Apps and Policies\)/); assert.doesNotMatch(text, /not set up yet/); assert.deepEqual(cf.changed(), []); }
    const none = fakeCloudflare(), before = await run(none, APP()); assert.match(before.text, /not set up yet/); none.d1.push({ name: 'people', uuid: 'e'.repeat(8) }); assert.match((await run(none, APP())).text, /not set up yet/, 'a setup that stopped halfway');
    const org = await ready(); org.refuse = (m, p) => p === '/access/organizations'; assert.match((await run(org, APP())).text, /refused the key/);
    const setup = fakeCloudflare(); setup.blind = true; const r = await run(setup, `setup --admin ${ADMIN} --yes`); assert.equal(r.code, 1); assert.match(r.text, /refused the key/); assert.deepEqual([setup.policies, setup.apps, setup.machines, setup.deployed], [[], [], [], []], 'no second lock');
  });
  test('CH31: the plan of the desk says already that the second key is wrong; without an app behind it, without a key, or when Cloudflare does not answer it says nothing', async () => {
    const PLAN = `setup --admin ${ADMIN}`, wrong = (cf) => { cf.people.get(DEPLOY).gone = true; };
    for (const [value, change, said] of [[TOKEN, null, /may do much more/], ['short', null, /does not take this key/], [DEPLOY, wrong, /does not take this key/]]) { const cf = fakeCloudflare(); change?.(cf); const { code, text } = await run(cf, PLAN, { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: value }, appFollows: true }); assert.equal(code, 1); assert.match(text, said); assert.deepEqual(cf.changed(), []); assert.equal((await run(cf, PLAN, { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: value } })).code, 0, 'the desk alone does not need it'); }
    for (const [env, change] of [[NARROW, null], [{ CLOUDFLARE_API_TOKEN: TOKEN }, null], [NARROW, (cf) => { const go = cf.fetchImpl; cf.fetchImpl = (h, i) => (/\/user\/tokens\/verify|\/builds\/tokens/.test(String(h)) ? Response.json({}, { status: 503 }) : go(h, i)); }]]) { const cf = fakeCloudflare(); change?.(cf); const { code, text } = await run(cf, PLAN, { env, appFollows: true }); assert.equal(code, 0, text); assert.doesNotMatch(text, /key to put out|second key|did not say now|may do more/i); }
    const old = await ready(); await run(old, APP()); assert.equal((await run(old, PLAN, { env: { CLOUDFLARE_API_TOKEN: TOKEN, TEAMWAIN_DEPLOY_KEY: 'short' }, appFollows: true })).code, 0, 'the account has a key of ours already');
  });
  test('the key of the account that could not be deleted is found by the next run', async () => {
    const cf = await ready(); await fromBefore(cf); const go = cf.fetchImpl; cf.fetchImpl = (h, i) => (i?.method === 'DELETE' && /\/tokens\/a+$/.test(String(h)) ? Response.json({ success: false, errors: [] }, { status: 500 }) : go(h, i));
    assert.equal((await run(cf, 'refresh --yes')).code, 0); assert.ok(exists(cf, 'old')); cf.fetchImpl = go; settings(cf).build_token_uuid = 'old'; assert.equal((await run(cf, 'refresh --yes')).code, 0); assert.ok(!exists(cf, 'old')); assert.ok(!cf.tokens.some((k) => k.name === OLD));
  });
  test('a plan of refresh tells nobody to delete the key they pasted, and says when a second one will be needed; the real run does tell', async () => {
    const cf = await ready(); await run(cf, APP()); cf.log.length = 0; const io = { askHidden: async () => TOKEN, close: () => {} }, plan = await run(cf, 'refresh', { io, env: {} });
    assert.equal(plan.code, 0); assert.match(plan.text, /stock: would be put out again[^]*with --yes/); assert.doesNotMatch(plan.text, /delete the key|A second key/); assert.deepEqual(cf.changed(), []); assert.match((await run(cf, 'refresh --yes', { io, env: {} })).text, /Now delete the key/);
    cf.buildTokens.length = 0; const asks = await run(cf, 'refresh', { env: { CLOUDFLARE_API_TOKEN: TOKEN } }); assert.equal(asks.code, 0); assert.match(asks.text, /A second key will be needed[^]*TEAMWAIN_DEPLOY_KEY/);
  });
  test('nobody is told to delete a key that something still needs', async () => {
    const left = await two(); settings(left, 'trips').deploy_command = 'npx wrangler deploy'; assert.doesNotMatch((await run(left, 'refresh --new-key --yes', { env: SECOND })).text, /no longer need/);
    const again = await two(), { code, text } = await run(again, 'refresh --new-key --yes'); assert.equal(code, 0); assert.doesNotMatch(text, /no longer need/, 'the same key pasted again');
  });
});
