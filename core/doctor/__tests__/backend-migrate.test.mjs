// Doctor `backend-migrate` (T14g4, #383): the environment supabase-production with reviewers, its branch rule and the NAMES of its two secrets - read only, over a fake client.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { MIGRATE_ENVIRONMENT, MIGRATE_SECRETS, checkBackendMigrateOnline } from '../checks-backend-migrate.mjs';
import { onlineChecks } from '../online.mjs';
import { translator } from '#core/i18n/index.mjs';
import { REPO_ROOT, baseFacts, ids } from './helpers.mjs';

const facts = (app) => baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'pages' }, ...(app === undefined ? {} : { app }) }));
const ENV = '/repos/acme/demo/environments/supabase-production';
const GOOD_ENV = { protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User' }] }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
const GOOD_SECRETS = { secrets: MIGRATE_SECRETS.map((name) => ({ name })) };
/** A read-only fake: path -> data, or an Error with `status`. Unknown path = 404. Records every call. */
const fake = (routes) => ({
  calls: [],
  async call(method, path) {
    this.calls.push(`${method} ${path}`);
    const r = routes[path];
    if (r instanceof Error) throw r;
    if (r === undefined) throw Object.assign(new Error('Not Found'), { status: 404 });
    return r;
  },
});
const status = (n) => Object.assign(new Error(`HTTP ${n}`), { status: n });
const WEB_AUTH = { profile: 'web-auth' };

describe('backend-migrate (online, T14g4)', () => {
  test('the environment name and the secrets are the ones the workflow template uses (one spelling)', () => {
    const wf = parse(readFileSync(join(REPO_ROOT, 'templates', 'workflows', 'backend-migrate.yml'), 'utf8'));
    assert.equal(wf.jobs.apply.environment, MIGRATE_ENVIRONMENT);
    const named = JSON.stringify(wf.jobs.apply.steps).match(/secrets\.([A-Z_]+)/g).map((x) => x.slice('secrets.'.length));
    assert.deepEqual([...new Set(named)].sort(), [...MIGRATE_SECRETS].sort());
  });
  test('a healthy setup is clean; only GET calls are made', async () => {
    const gh = fake({ [ENV]: GOOD_ENV, [`${ENV}/secrets?per_page=100`]: GOOD_SECRETS });
    assert.deepEqual(await checkBackendMigrateOnline(gh, facts(WEB_AUTH)), []);
    assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
  });
  test('only the profile web-auth is checked (other profiles, an empty section, no section: no call at all)', async () => {
    for (const app of [undefined, {}, { profile: 'expo' }, { profile: 'web-pwa' }]) {
      const gh = fake({});
      assert.deepEqual(await checkBackendMigrateOnline(gh, facts(app)), [], JSON.stringify(app));
      assert.deepEqual(gh.calls, []);
    }
  });
  test('no environment = error (GitHub would create it without reviewers)', async () => {
    const f = await checkBackendMigrateOnline(fake({}), facts(WEB_AUTH));
    assert.deepEqual(ids(f), ['error:online-backend-migrate']);
    assert.match(f[0].message, /supabase-production.*does not exist.*WITHOUT/);
  });
  test('no required reviewers / an empty reviewer list = error; no branch rule = warning', async () => {
    for (const rules of [[], [{ type: 'wait_timer' }], [{ type: 'required_reviewers', reviewers: [] }]]) {
      const f = await checkBackendMigrateOnline(fake({ [ENV]: { ...GOOD_ENV, protection_rules: rules }, [`${ENV}/secrets?per_page=100`]: GOOD_SECRETS }), facts(WEB_AUTH));
      assert.deepEqual(ids(f), ['error:online-backend-migrate'], JSON.stringify(rules));
    }
    const f = await checkBackendMigrateOnline(fake({ [ENV]: { ...GOOD_ENV, deployment_branch_policy: null }, [`${ENV}/secrets?per_page=100`]: GOOD_SECRETS }), facts(WEB_AUTH));
    assert.deepEqual(ids(f), ['warn:online-backend-migrate']);
    assert.match(f[0].message, /deployment branch rule/);
  });
  test('a missing secret = warning naming only the secret NAME; unreadable = warning, never a pass', async () => {
    const some = await checkBackendMigrateOnline(fake({ [ENV]: GOOD_ENV, [`${ENV}/secrets?per_page=100`]: { secrets: [{ name: 'SUPABASE_ACCESS_TOKEN' }] } }), facts(WEB_AUTH));
    assert.deepEqual(ids(some), ['warn:online-backend-migrate']);
    assert.match(some[0].message, /SUPABASE_DB_PASSWORD/);
    assert.doesNotMatch(some[0].message, /SUPABASE_ACCESS_TOKEN/);
    const noList = await checkBackendMigrateOnline(fake({ [ENV]: GOOD_ENV, [`${ENV}/secrets?per_page=100`]: status(403) }), facts(WEB_AUTH));
    assert.deepEqual(ids(noList), ['warn:online-backend-migrate']);
    const noEnv = await checkBackendMigrateOnline(fake({ [ENV]: status(403) }), facts(WEB_AUTH));
    assert.deepEqual(ids(noEnv), ['warn:online-backend-migrate']);
    assert.match(noEnv[0].message, /could not read/);
  });
  test('it runs inside the online checks of doctor (and a client that would write is refused)', async () => {
    const gh = fake({ [ENV]: { ...GOOD_ENV, protection_rules: [] }, [`${ENV}/secrets?per_page=100`]: GOOD_SECRETS, '/repos/acme/demo/actions/variables/TEAMWAIN_PROFILE': { value: 'web-auth' } });
    const f = await onlineChecks(facts(WEB_AUTH), gh);
    assert.ok(ids(f).includes('error:online-backend-migrate'));
    assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
  });
  test('texts exist in cs and de (no key falls through)', async () => {
    const en = await checkBackendMigrateOnline(fake({}), facts(WEB_AUTH));
    for (const lang of ['cs', 'de']) {
      const f = await checkBackendMigrateOnline(fake({}), { ...facts(WEB_AUTH), tr: translator(lang) });
      assert.ok(!f[0].message.startsWith('doctor.'), lang);
      assert.notEqual(f[0].message, en[0].message, lang);
    }
  });
  test('mutation: a check that accepts an environment without reviewers would turn this red', async () => {
    const f = await checkBackendMigrateOnline(fake({ [ENV]: { ...GOOD_ENV, protection_rules: [] }, [`${ENV}/secrets?per_page=100`]: GOOD_SECRETS }), facts(WEB_AUTH));
    assert.equal(f.filter((x) => x.level === 'error').length, 1);
  });
});
