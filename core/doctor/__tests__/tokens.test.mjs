// T24d (#568): `teamwain doctor --online` - where the tokens that change workflows live, and how wide the token of doctor itself is. A fake read-only client, no network, no value printed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTokenBreadthOnline, checkTokenEnvironmentsOnline } from '../checks-tokens.mjs';
import { readOnly } from '../online.mjs';
import { baseFacts, ids } from './helpers.mjs';

const NOW = new Date('2026-12-17T12:00:00Z');
const REPO = 'acme/demo';
const notFound = () => Object.assign(new Error('HTTP 404'), { status: 404 });
const facts = (workflows, env = {}) => baseFacts({ now: NOW, workflows, env });
/** Fake client: `routes` = path -> data (or an Error); an unknown path = 404. */
const client = (routes, headers = {}) => ({
  call: async (m, p) => { const r = routes[p]; if (r instanceof Error) throw r; if (r === undefined) throw notFound(); return r; },
  raw: async (m, p) => ({ ok: true, status: 200, data: routes[p] ?? {}, headers: { get: (k) => headers[k.toLowerCase()] ?? null } }),
});
const secrets = (...names) => ({ secrets: names.map((name) => ({ name })) });
const LIST = `/repos/${REPO}/actions/secrets?per_page=100`;
const variable = (name, value) => [`/repos/${REPO}/actions/variables/${name}`, { name, value }];

test('a token stored as a REPOSITORY secret = a warning with the steps (never an error); a secret in no repository list = nothing', async () => {
  const wf = { 'update.yml': 'x', 'undo.yml': 'x', 'captain.yml': 'x' };
  const f = await checkTokenEnvironmentsOnline(client({ [LIST]: secrets('TEAMWAIN_UPDATE_TOKEN', 'TEAMWAIN_UNDO_TOKEN', 'OTHER') }), facts(wf));
  assert.deepEqual(ids(f), ['warn:token-environment', 'warn:token-environment']);
  assert.match(f[0].message, /TEAMWAIN_UPDATE_TOKEN is a repository secret/);
  assert.match(f[0].message, /TEAMWAIN_UPDATE_ENVIRONMENT/);
  assert.match(f[0].message, /UPDATE_TOKEN/);
  assert.match(f[1].message, /TEAMWAIN_UNDO_TOKEN is a repository secret/);
  assert.match(f[1].message, /TEAMWAIN_UNDO_ENVIRONMENT/);
  assert.deepEqual(await checkTokenEnvironmentsOnline(client({ [LIST]: secrets('OTHER') }), facts(wf)), []);
});

test('only the installed callers are judged; the variable naming an environment that does not exist or accepts any branch = a warning, a protected one = clean', async () => {
  assert.deepEqual(await checkTokenEnvironmentsOnline(client({ [LIST]: secrets('TEAMWAIN_UNDO_TOKEN') }), facts({ 'update.yml': 'x' })), []);
  const wf = { 'update.yml': 'x' };
  const missing = await checkTokenEnvironmentsOnline(client(Object.fromEntries([[LIST, secrets()], variable('TEAMWAIN_UPDATE_ENVIRONMENT', 'tokens')])), facts(wf));
  assert.match(missing[0].message, /environment tokens, but it does not exist in acme\/demo/);
  const open = await checkTokenEnvironmentsOnline(client(Object.fromEntries([[LIST, secrets()], variable('TEAMWAIN_UPDATE_ENVIRONMENT', 'tokens'), [`/repos/${REPO}/environments/tokens`, { name: 'tokens', deployment_branch_policy: null }]])), facts(wf));
  assert.match(open[0].message, /accepts deployments from any branch/);
  const ok = await checkTokenEnvironmentsOnline(client(Object.fromEntries([[LIST, secrets()], variable('TEAMWAIN_UPDATE_ENVIRONMENT', 'tokens'), [`/repos/${REPO}/environments/tokens`, { name: 'tokens', deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }]])), facts(wf));
  assert.deepEqual(ok, []);
});

test('doctor token: a classic one (prefix or scopes header) is a warning; a fine-grained one without expiry / with a long expiry / reaching many repositories too; a narrow short-lived one is clean; the value is never printed', async () => {
  const PAT = 'github_pat_SECRETVALUE';
  const classic = await checkTokenBreadthOnline(client({}), facts({}, { GH_TOKEN: 'ghp_SECRETVALUE' }));
  assert.match(classic[0].message, /classic personal access token/);
  const scopes = await checkTokenBreadthOnline(client({}, { 'x-oauth-scopes': 'repo' }), facts({}, { GH_TOKEN: 'gho_SECRETVALUE' }));
  assert.match(scopes[0].message, /classic/);
  const none = await checkTokenBreadthOnline(client({ '/user/repos?per_page=100': [{}] }), facts({}, { GH_TOKEN: PAT }));
  assert.match(none[0].message, /never expires/);
  const long = await checkTokenBreadthOnline(client({ '/user/repos?per_page=100': [{}] }, { 'github-authentication-token-expiration': '2028-12-17 10:00:00 UTC' }), facts({}, { GH_TOKEN: PAT }));
  assert.match(long[0].message, /expires only on 2028-12-17/);
  const wide = await checkTokenBreadthOnline(client({ '/user/repos?per_page=100': [{}, {}, {}, {}, {}] }, { 'github-authentication-token-expiration': '2027-03-15 10:00:00 UTC' }), facts({}, { GH_TOKEN: PAT }));
  assert.match(wide[0].message, /reaches 5 repositories/);
  const fine = await checkTokenBreadthOnline(client({ '/user/repos?per_page=100': [{}] }, { 'github-authentication-token-expiration': '2027-03-15 10:00:00 UTC' }), facts({}, { GH_TOKEN: PAT }));
  assert.deepEqual(fine, []);
  for (const f of [...classic, ...scopes, ...none, ...long, ...wide]) assert.doesNotMatch(f.message, /SECRETVALUE/);
});

test('no token in the environment, the automatic token of a workflow (ghs_) or a client without `raw` = nothing to judge', async () => {
  assert.deepEqual(await checkTokenBreadthOnline(client({}), facts({}, {})), []);
  assert.deepEqual(await checkTokenBreadthOnline(client({}), facts({}, { GH_TOKEN: 'ghs_AUTOMATIC' })), []);
  assert.deepEqual(await checkTokenBreadthOnline({ call: async () => ({}) }, facts({}, { GH_TOKEN: 'github_pat_X' })), []);
});

test('readOnly passes `raw` through for GET only and refuses every other method on both entry points', async () => {
  const seen = [];
  const ro = readOnly({ call: async (m, p) => { seen.push(['call', m, p]); return 1; }, raw: async (m, p) => { seen.push(['raw', m, p]); return 2; } });
  assert.equal(await ro.raw('GET', '/user'), 2);
  await assert.rejects(() => ro.raw('POST', '/user'), /read-only/);
  await assert.rejects(() => ro.call('DELETE', '/x'), /read-only/);
  assert.deepEqual(seen, [['raw', 'GET', '/user']]);
  assert.equal(readOnly({ call: async () => 1 }).raw, undefined);
});
