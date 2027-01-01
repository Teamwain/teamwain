// T10l (#292): `doctor --online` and the setup secrets: the beginner profile reads the REPOSITORY secrets (no environment `dispatch` exists) and never reports the optional read token;
// the classic profile still reads the environment. Fake read-only client, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEGINNER } from '#core/template/profile.mjs';
import { checkSetupSecretsOnline } from '../checks-setup-secrets.mjs';
import { baseFacts } from './helpers.mjs';

const withActions = (c) => ({ ...c, dispatch: { mode: 'actions' } });
const beginnerFacts = () => baseFacts({}, (c) => ({ ...withActions(c), workflows: { ...c.workflows, repoRef: BEGINNER.repoRef } }));
const classicFacts = () => baseFacts({}, withActions);
const fake = (routes) => { const calls = []; return { calls, call: async (m, p) => { calls.push(`${m} ${p}`); const r = routes[p]; if (r instanceof Error) throw r; if (r === undefined) throw Object.assign(new Error('HTTP 404'), { status: 404 }); return r; } }; };
const secrets = (...names) => ({ secrets: names.map((name) => ({ name })) });
const REPO = '/repos/acme/demo/actions/secrets?per_page=100';

test('beginner: reads the repository secrets (never an environment); the required one present = nothing, the optional read token missing = nothing', async () => {
  const gh = fake({ [REPO]: secrets('TEAMWAIN_DISPATCH_ENV') });
  assert.deepEqual(await checkSetupSecretsOnline(gh, beginnerFacts()), []);
  assert.deepEqual(gh.calls, [`GET ${REPO}`]);
});

test('beginner: the required secret missing is a warning with the repository wording; an unreadable list is a warning, not an error', async () => {
  const missing = await checkSetupSecretsOnline(fake({ [REPO]: secrets('OTHER') }), beginnerFacts());
  assert.equal(missing.length, 1);
  assert.equal(missing[0].level, 'warn');
  assert.match(missing[0].message, /TEAMWAIN_DISPATCH_ENV.*repository secrets/);
  assert.doesNotMatch(missing[0].message, /environment/);
  const unreadable = await checkSetupSecretsOnline(fake({}), beginnerFacts());
  assert.deepEqual(unreadable.map((f) => f.level), ['warn']);
  assert.match(unreadable[0].message, /repository secrets/);
});

test('classic profile: still the secrets of the environment (names the environment)', async () => {
  const env = '/repos/acme/demo/environments/teamwain-dispatch/secrets?per_page=100';
  const gh = fake({ [env]: secrets() });
  const out = await checkSetupSecretsOnline(gh, classicFacts());
  assert.deepEqual(gh.calls, [`GET ${env}`]);
  assert.ok(out.length >= 1);
  assert.match(out[0].message, /environment "teamwain-dispatch"/);
});
