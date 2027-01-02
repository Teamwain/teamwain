// T142 (#1299): the storage of the copies deletes them after the promised period, also one that is there already, and only the one the setup made. OFFLINE: a made-up Cloudflare, invented names only.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { main } from '#bin/commands/office.mjs';
import { cloudflare } from '../cloudflare.mjs';
import { bucket, BUCKET, COPY_DAYS as IN_CORE, ensurer } from '../parts.mjs';
import { ACCOUNT, ADMIN, fakeCloudflare, TOKEN } from './fake-cloudflare.mjs';

const { COPY_DAYS } = await import(new URL('../../../templates/starter-app/web-internal-people/src/retention.mjs', import.meta.url).href); // a URL: core does not depend on the templates (scripts/coupling)

const dir = mkdtempSync(join(tmpdir(), 'copies-')); after(() => rmSync(dir, { recursive: true, force: true }));
const rule = (id, days, more = {}) => ({ id, enabled: true, conditions: { prefix: '' }, deleteObjectsTransition: { condition: { type: 'Age', maxAge: days * 86_400 } }, ...more });
const ABORT = { id: 'Default Multipart Abort Rule', enabled: true, conditions: { prefix: '' }, abortMultipartUploadsTransition: { condition: { type: 'Age', maxAge: 604_800 } } }, HALF = rule('teamwain-half-year', 180), OURS = rule('teamwain-copies', COPY_DAYS);
/** An account that has the storage already. */
const having = (rules, files = ['office/2026-12-01-1.sql']) => { const cf = fakeCloudflare(); cf.r2.push(BUCKET); cf.rules.set(BUCKET, rules); cf.files.set(BUCKET, files); return cf; };
const run = async (cf, { dry = false, make = bucket } = {}) => { const said = [], ends = await make(cloudflare({ key: TOKEN, account: ACCOUNT, fetchImpl: cf.fetchImpl }), ensurer({ dry, log: (word) => said.push(word) })); return { ends, said }; };
const setup = async (cf, more = '--yes') => { const said = [], code = await main(['setup', '--admin', ADMIN, '--lang', 'en', ...more.split(' ').filter(Boolean)], { env: { CLOUDFLARE_API_TOKEN: TOKEN }, write: (l) => said.push(l), deps: { fetchImpl: cf.fetchImpl, run: cf.run, wait: async () => {}, dir } }); return { code, text: said.join('\n') }; };
const promised = (cf) => cf.sql(cf.d1[0].uuid).prepare("SELECT value FROM settings WHERE key = 'copies_days'").get()?.value;

const CHECKS = {
  'half a year from an older version becomes the period, the other rules stay': async (make) => {
    const own = rule('of the company', 30, { conditions: { prefix: 'tmp/' } }), cf = having([ABORT, HALF, own]);
    assert.deepEqual(await run(cf, { make }), { ends: true, said: ['there', 'end'] }); assert.deepEqual(cf.rules.get(BUCKET), [ABORT, own, OURS]);
    cf.log.length = 0; assert.equal((await run(cf, { make })).ends, true); assert.deepEqual(cf.changed(), [], 'again: nothing');
  },
  'a storage of somebody else, or a rule a person changed, is only reported': async (make) => {
    for (const rules of [[ABORT], [], [rule('theirs', 180)], [{ ...HALF, enabled: false }], [rule(HALF.id, 365)], [rule(OURS.id, 30)], [{ ...HALF, conditions: { prefix: 'office/' } }]]) {
      const cf = having(rules); assert.deepEqual(await run(cf, { make }), { ends: false, said: ['there', 'otherStorage'] }, JSON.stringify(rules)); assert.deepEqual(cf.rules.get(BUCKET), rules); assert.deepEqual(cf.changed(), []);
    }
    const empty = having([rule('theirs', 7)], []); assert.equal((await run(empty, { make })).ends, false, 'empty, but somebody set it up');
  },
  'a rule of the company that deletes copies sooner stays, and the period is not promised': async (make) => {
    const at = (prefix) => ({ conditions: { prefix } }), app = 'a'.repeat(64);
    const byDate = { ...rule('theirs', 1), deleteObjectsTransition: { condition: { type: 'Date', date: '2027-01-01T00:00:00Z' } } };
    for (const theirs of [rule('theirs', 30), rule('theirs', 89), byDate, ...['office/', 'off', 'a', app, `${app}/`, `${app}/2026-`].map((p) => rule('theirs', 30, at(p)))]) {
      const why = JSON.stringify(theirs), ours = having([ABORT, theirs, OURS]), old = having([ABORT, HALF, theirs]);
      for (const dry of [true, false]) assert.deepEqual(await run(ours, { dry, make }), { ends: false, said: ['there', 'shorterRule'] }, why);
      assert.deepEqual(ours.changed(), [], why);
      assert.deepEqual(await run(old, { dry: true, make }), { ends: false, said: ['there', 'wouldEnd', 'shorterRule'] }, why); assert.deepEqual(old.changed(), [], why);
      assert.deepEqual(await run(old, { make }), { ends: false, said: ['there', 'end', 'shorterRule'] }, why); assert.deepEqual(old.rules.get(BUCKET), [ABORT, theirs, OURS], why);
    }
  },
  'a rule of the company that does not touch the copies in time is no reason to say anything': async (make) => {
    for (const theirs of [rule('theirs', COPY_DAYS), rule('theirs', 365), rule('theirs', 30, { enabled: false }), ...['tmp/', 'office-old/', 'office/notes', 'reports'].map((prefix) => rule('theirs', 30, { conditions: { prefix } }))]) {
      const why = JSON.stringify(theirs); assert.deepEqual(await run(having([theirs, OURS]), { make }), { ends: true, said: ['there'] }, why); assert.deepEqual(await run(having([HALF, theirs]), { make }), { ends: true, said: ['there', 'end'] }, why);
    }
  },
};

describe('storage of the copies', () => {
  for (const [name, check] of Object.entries(CHECKS)) test(name, () => check(bucket));
  test('the setup and the office have the same period', () => assert.equal(IN_CORE, COPY_DAYS));
  test('a new one has the period at once; a dry run changes nothing', async () => {
    const cf = fakeCloudflare(); assert.equal((await run(cf, { dry: true })).ends, null); assert.deepEqual(cf.changed(), []);
    assert.deepEqual(await run(cf), { ends: true, said: ['made', 'end'] }); assert.deepEqual(cf.rules.get(BUCKET), [ABORT, OURS]);
    const old = having([HALF]); assert.deepEqual(await run(old, { dry: true }), { ends: null, said: ['there', 'wouldEnd'] }); assert.deepEqual(old.changed(), []);
  });
  test('a run that stopped between the storage and its rule is finished by the next one', async () => {
    const cf = fakeCloudflare(); cf.refuse = (m, p) => m === 'PUT' && p.endsWith('/lifecycle'); assert.ok((await setup(cf)).code > 0); assert.deepEqual([cf.r2, cf.deployed, cf.rules.get(BUCKET)], [[BUCKET], [], [ABORT]]);
    cf.refuse = null; assert.equal((await setup(cf)).code, 0); assert.deepEqual(cf.rules.get(BUCKET), [ABORT, OURS]); assert.equal(promised(cf), String(COPY_DAYS));
    const old = having([HALF]); old.refuse = (m, p) => m === 'PUT' && p.endsWith('/lifecycle'); assert.ok((await setup(old)).code > 0); assert.deepEqual(old.rules.get(BUCKET), [HALF], 'the older rule holds until the new one is there');
  });
  test('the pages hear whether the period really holds; the administrator is told what to do with another storage', async () => {
    const cf = having([ABORT]), { code, text } = await setup(cf); assert.equal(code, 0, text); assert.match(text, new RegExp(`${BUCKET} was not made by us[^]*set deletion after ${COPY_DAYS} days`)); assert.equal(promised(cf), '"unknown"');
    cf.rules.set(BUCKET, [OURS]); assert.equal((await setup(cf)).code, 0); assert.equal(promised(cf), String(COPY_DAYS));
    cf.rules.set(BUCKET, [OURS, rule('spring cleaning', 30)]); const sooner = await setup(cf); assert.equal(sooner.code, 0); assert.match(sooner.text, /"spring cleaning"[^]*sooner than after 90 days/); assert.equal(promised(cf), '"unknown"'); assert.match((await setup(cf, '')).text, /"spring cleaning"/);
    const none = fakeCloudflare({ storage: false }); assert.equal((await setup(none)).code, 0); assert.equal(promised(none), undefined);
  });
  test('no lock against deletion is ever set, whatever the key may do: the company must be able to delete a copy when a person asks', async () => {
    const cf = fakeCloudflare(); cf.refuse = (m, p) => p.endsWith('/lock'); assert.equal((await setup(cf)).code, 0); assert.equal((await setup(cf, '--renew --yes')).code, 0); assert.ok(!cf.log.some((l) => l.endsWith('/lock')));
  });
});

describe('switched off', () => {
  const source = readFileSync(new URL('../parts.mjs', import.meta.url), 'utf8'), [HALF_YEAR, FOREIGN, SOONER, HARMLESS] = Object.keys(CHECKS);
  for (const [safeguard, from, to, name] of [
    ['a storage of somebody else stays', 'if (!ours) {', 'if (false) {', FOREIGN], ['only an empty one is taken', ' && await empty()', '', FOREIGN], ['a rule a person changed stays', 'own.id === OLD_RULE.id && isRule(own, OLD_RULE.days)', 'true', FOREIGN],
    ['the other rules go back', '...rules.filter((r) => r !== own), ', '', HALF_YEAR], ['another number than promised', 'maxAge: days * 86_400 }', 'maxAge: 180 * 86_400 }', HALF_YEAR],
    ['a rule that deletes sooner is seen', 'if (!sooner) return yes;', 'return yes;', SOONER], ['also one by a date', "!(c?.type === 'Age' && c.maxAge >= COPY_DAYS * 86_400)", 'c.maxAge < COPY_DAYS * 86_400', SOONER], ['also one for some of the copies', '&& ofCopies(r.conditions?.prefix)', '&& !r.conditions?.prefix', SOONER],
    ['one that is switched off is no rule', ' && r.enabled !== false', '', HARMLESS], ['one for other files neither', ' && ofCopies(r.conditions?.prefix)', '', HARMLESS],
    ['another number in the setup than in the office', 'export const COPY_DAYS = 90;', 'export const COPY_DAYS = 91;', HALF_YEAR],
  ]) test(safeguard, async () => {
    assert.equal(source.split(from).length, 2, 'the text to break is there exactly once');
    const file = join(dir, `${safeguard.replaceAll(' ', '-')}.mjs`); writeFileSync(file, source.replace(from, () => to).replace(/from '(\.[^']+)'/g, (_, path) => `from '${new URL(path, new URL('../parts.mjs', import.meta.url)).href}'`));
    const { bucket: make } = await import(pathToFileURL(file).href); await assert.rejects(CHECKS[name](make), { code: 'ERR_ASSERTION' });
  });
});
