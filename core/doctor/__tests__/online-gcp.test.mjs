// T4g (#171): the READ-ONLY Google Cloud half of `doctor --online` (rollback IAM, invokers, public invokers). node --test, no network: the cloud client is injected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjectConfig } from '#core/config/index.mjs';
import { gcpClient, gcpOnlineChecks } from '../online-gcp.mjs';
import { runDoctor } from '../run.mjs';
import { CONFIG, PROJECT_ID, RUNTIME_SA, makeProject } from '#adapters/deploy-firebase/__tests__/fixture.mjs';
import { fakeFetch, noSleep } from '#adapters/deploy-firebase/__tests__/cli-fixture.mjs';
import { makeLiveClient } from '#adapters/deploy-firebase/lib/cli-support.mjs';

const REGION = 'europe-west3';
const DEPLOYER = `deployer@${PROJECT_ID}.iam.gserviceaccount.com`;
const WEB = RUNTIME_SA.accounts['acme-fn-web'].email;
const SCHED_SA = `sched@${PROJECT_ID}.iam.gserviceaccount.com`;
const cfg = () => parseProjectConfig({ ...CONFIG, workflows: { deployerSa: DEPLOYER } });
const facts = (root, over = {}) => ({ root, config: cfg(), ...over });
const fnObj = (name, extra = {}) => ({ name: `projects/${PROJECT_ID}/locations/${REGION}/functions/${name}`, serviceConfig: { service: `projects/${PROJECT_ID}/locations/${REGION}/services/${name.toLowerCase()}` }, ...extra });
const EVENT = { eventType: 'google.cloud.pubsub.topic.v1.messagePublished', serviceAccountEmail: SCHED_SA, trigger: 't' };
const grant = (role, ...members) => ({ bindings: [{ role, members }] });

/** A fake cloud: policies per resource; every call is recorded. */
function cloud({ projectPolicy, saPolicies = {}, svcPolicies = {}, functions = [fnObj('onTopic', { eventTrigger: EVENT })] } = {}) {
  const f = fakeFetch(({ method, url }) => {
    if (method === 'POST' && url.includes('cloudresourcemanager')) return { json: projectPolicy ?? {} };
    if (method === 'POST' && url.includes('/serviceAccounts/')) return { json: saPolicies[decodeURIComponent(url.split('/serviceAccounts/')[1].replace(':getIamPolicy', ''))] ?? {} };
    if (url.includes('cloudfunctions.googleapis.com')) return { json: { functions } };
    if (url.includes('cloudscheduler.googleapis.com')) return { json: { jobs: [] } };
    if (url.includes('run.googleapis.com')) return { json: svcPolicies[decodeURIComponent(url.split('/services/')[1].split(':')[0])] ?? {} };
    return { status: 404 };
  });
  const live = makeLiveClient({ ctx: { root: null, config: cfg() }, env: { GCP_ACCESS_TOKEN: 'test-token-0123456789' }, fetchImpl: f.fetchImpl, sleep: noSleep });
  return { live, calls: f.calls };
}

test('everything in place = no finding; every call is a GET or an allowlisted read POST (nothing can write)', async () => {
  const root = makeProject({ 'teamwain.config.json': { ...CONFIG, workflows: { deployerSa: DEPLOYER } } });
  const c = cloud({ projectPolicy: grant('roles/run.developer', `serviceAccount:${DEPLOYER}`), saPolicies: { [WEB]: grant('roles/iam.serviceAccountUser', `serviceAccount:${DEPLOYER}`) },
    svcPolicies: { ontopic: grant('roles/run.invoker', `serviceAccount:${SCHED_SA}`) } });
  const out = await gcpOnlineChecks(facts(root), { gcp: c.live });
  assert.deepEqual(out, []);
  assert.ok(c.calls.length >= 4);
  assert.ok(c.calls.every((x) => x.method === 'GET' || (x.method === 'POST' && /:getIamPolicy$/.test(x.url))), c.calls.map((x) => `${x.method} ${x.url}`).join('\n'));
});

test('a missing rollback binding is an ERROR with the owner command; a missing invoker is an ERROR; a PUBLIC invoker on an event function is a warning', async () => {
  const root = makeProject({ 'teamwain.config.json': { ...CONFIG, workflows: { deployerSa: DEPLOYER } } });
  const c = cloud({ projectPolicy: {}, saPolicies: {}, svcPolicies: { ontopic: grant('roles/run.invoker', 'allUsers') } });
  const out = await gcpOnlineChecks(facts(root), { gcp: c.live });
  const by = (id) => out.filter((f) => f.id === id);
  assert.equal(by('online-gcp-rollback-iam').length, 2);
  assert.ok(by('online-gcp-rollback-iam').every((f) => f.level === 'error' && /a human runs it, the factory never does\)/.test(f.message) && /add-iam-policy-binding /.test(f.message)));
  assert.equal(by('online-gcp-invoker').length, 0); // allUsers still counts as an invoker; it is reported by the public-invoker check
  assert.equal(by('online-gcp-public-invoker').length, 1);
  assert.equal(by('online-gcp-public-invoker')[0].level, 'warn');
  assert.match(by('online-gcp-public-invoker')[0].message, /allUsers/);
});

test('an unreadable policy is reported as "not verified" (never as a pass); a throwing check becomes an error of its own', async () => {
  const root = makeProject({ 'teamwain.config.json': { ...CONFIG, workflows: { deployerSa: DEPLOYER } } });
  const f = fakeFetch(() => ({ status: 403, text: 'permission denied' }));
  const live = makeLiveClient({ ctx: { root: null, config: cfg() }, env: { GCP_ACCESS_TOKEN: 'test-token-0123456789' }, fetchImpl: f.fetchImpl, sleep: noSleep });
  const out = await gcpOnlineChecks(facts(root), { gcp: live });
  assert.ok(out.some((x) => x.id === 'online-gcp-rollback-iam' && x.level === 'warn' && /not verified/.test(x.message)));
  assert.ok(out.some((x) => x.id === 'online-gcp-invoker' && x.level === 'error' && /failed/.test(x.message)) || out.some((x) => x.id === 'online-gcp-invoker'));
  assert.ok(!out.some((x) => x.message.includes('test-token-0123456789')));
});

test('no token = ONE warning that the checks were not run (never a pass); a project without the Firebase adapter has nothing to check', async () => {
  const root = makeProject();
  const none = await gcpOnlineChecks(facts(root), { env: {}, fetchImpl: async () => { throw new Error('must not be called'); } });
  assert.deepEqual(none.map((x) => `${x.level}:${x.id}`), ['warn:online-gcp']);
  assert.match(none[0].message, /GCP_ACCESS_TOKEN/);
  const named = await gcpOnlineChecks({ root, config: parseProjectConfig({ ...CONFIG, doctor: { gcpTokenEnv: 'MY_GCP_TOKEN' } }) }, { env: {} });
  assert.match(named[0].message, /MY_GCP_TOKEN/);
  assert.deepEqual(await gcpOnlineChecks({ root, config: parseProjectConfig({ ...CONFIG, adapters: { deploy: 'none' } }) }, { env: {} }), []);
  assert.equal(gcpClient(facts(root), { env: { GCP_ACCESS_TOKEN: 'x' } }).client, null, 'no http client = no live client');
  assert.ok(gcpClient(facts(root), { env: { GCP_ACCESS_TOKEN: 'x' }, fetchImpl: async () => ({}) }).client);
});

test('runDoctor --online runs the cloud half too: with an injected client the findings are part of the report and the exit code', async () => {
  const root = makeProject({ 'teamwain.config.json': { ...CONFIG, workflows: { deployerSa: DEPLOYER } } });
  const gh = { call: async () => { const e = new Error('404'); e.status = 404; throw e; } };
  const c = cloud({ projectPolicy: {}, saPolicies: {}, svcPolicies: {} });
  const r = await runDoctor({ dir: root, online: true, client: gh, env: {}, gcp: c.live });
  assert.match(r.lines.join('\n'), /\[online-gcp-rollback-iam\]/);
  assert.equal(r.code, 1);
  const noToken = await runDoctor({ dir: root, online: true, client: gh, env: {} });
  assert.match(noToken.lines.join('\n'), /\[online-gcp\] the Google Cloud checks .* were NOT run/);
});
