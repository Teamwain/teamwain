// Ported from <upstream> scripts/deploy/__tests__/invoker-check.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// INVOKER-1 (#952): the roles/run.invoker check after a deploy - node --test, no network (api / getJson are injected).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkInvokers, invokerTargets, serviceNameOf, hasInvoker, eventarcCallers, addBindingCommand, invokerMode, invokerContext, reportMessage } from '../lib/invoker-check.mjs';
import { invokerApi } from '../lib/gcp-live.mjs';

const P = 'proj-test';
const R = 'test-zone1';
const SA = 'runtime-platform@proj-test.iam.gserviceaccount.com';
const fnPath = (n) => `projects/${P}/locations/${R}/functions/${n}`;
const eventFn = (n, sa = SA, extra = {}) => ({ name: fnPath(n), serviceConfig: { service: `projects/${P}/locations/${R}/services/${serviceNameOf(n)}` },
  eventTrigger: { eventType: 'google.cloud.pubsub.topic.v1.messagePublished', serviceAccountEmail: sa, ...extra } });
const httpFn = (n) => ({ name: fnPath(n), serviceConfig: { service: `projects/${P}/locations/${R}/services/${serviceNameOf(n)}` } });
const job = (fn, sa, state = 'ENABLED') => ({ name: `projects/${P}/locations/${R}/jobs/firebase-schedule-${fn}-${R}`, state,
  httpTarget: { uri: `https://${serviceNameOf(fn)}-abc-ew.a.run.app`, oidcToken: { serviceAccountEmail: sa } } });
const bound = (...members) => ({ etag: 'x', bindings: [{ role: 'roles/run.invoker', members }] });

const api = ({ functions = [], jobs = [], policies = {}, onPolicy } = {}) => ({
  listFunctions: async () => functions,
  listJobs: async () => jobs,
  getServicePolicy: async (svc) => {
    onPolicy?.(svc);
    const p = policies[svc];
    if (p instanceof Error) throw p;
    return p ?? { etag: 'x' };
  },
});
const run = (a, names = null) => checkInvokers({ names, project: P, region: R, api: a });

test('jméno služby: malá písmena, _ → - (platform_opsAlertDispatch → platform-opsalertdispatch)', () => {
  assert.equal(serviceNameOf('platform_opsAlertDispatch'), 'platform-opsalertdispatch');
  assert.equal(serviceNameOf('opsAlertIngest'), 'opsalertingest');
  // bez serviceConfig.service se jméno odvodí
  const [t] = invokerTargets({ functions: [{ name: fnPath('platform_opsAlertDispatch'), eventTrigger: { serviceAccountEmail: SA } }], jobs: [], region: R });
  assert.equal(t.service, 'platform-opsalertdispatch');
});

test('vazba je → ok', async () => {
  const r = await run(api({ functions: [eventFn('opsAlertIngest')], policies: { opsalertingest: bound(`serviceAccount:${SA}`) } }));
  assert.equal(r.ok, true);
  assert.match(r.results[0].detail, /^invoker ok \(event/);
});

test('prázdná politika (jen etag, incident 5. 11.) → ❌ s přesným příkazem pro Cloud Shell', async () => {
  const r = await run(api({ functions: [eventFn('platform_opsAlertDispatch')] }));
  assert.equal(r.ok, false);
  assert.match(r.results[0].detail, /MISSING.*no roles\/run\.invoker binding/);
  assert.deepEqual(r.results[0].fix, [`gcloud run services add-iam-policy-binding platform-opsalertdispatch --region=test-zone1 --project=proj-test --member=serviceAccount:${SA} --role=roles/run.invoker`]);
});

test('jiný člen (cizí účet) → ❌ a jmenuje, kdo invoker má', async () => {
  const r = await run(api({ functions: [eventFn('opsAlertIngest')], policies: { opsalertingest: bound('serviceAccount:123-compute@developer.gserviceaccount.com') } }));
  assert.equal(r.ok, false);
  assert.match(r.results[0].detail, /only these are invokers: serviceAccount:123-compute/);
});

test('vazba s podmínkou se nepočítá; allUsers = ok s varováním', () => {
  assert.equal(hasInvoker({ bindings: [{ role: 'roles/run.invoker', members: [`serviceAccount:${SA}`], condition: { expression: 'x' } }] }, SA).ok, false);
  const pub = hasInvoker(bound('allUsers'), SA);
  assert.equal(pub.ok, true);
  assert.match(pub.note, /allUsers/);
  assert.equal(hasInvoker({ bindings: [{ role: 'roles/run.developer', members: [`serviceAccount:${SA}`] }] }, SA).ok, false);
});

test('trigger se dvěma funkcemi (jedno téma, dvě služby): kontroluje se každá zvlášť', async () => {
  const other = 'runtime-content@proj-test.iam.gserviceaccount.com';
  const r = await run(api({ functions: [eventFn('onPlanItemQueued', SA), eventFn('onBlogCommentCreated', other)],
    policies: { onplanitemqueued: bound(`serviceAccount:${SA}`), onblogcommentcreated: bound(`serviceAccount:${SA}`) } }));
  assert.equal(r.ok, false);
  assert.deepEqual(r.results.map((x) => [x.name, x.ok]), [['onPlanItemQueued', true], ['onBlogCommentCreated', false]]);
  // Eventarc (audit): jedna služba se dvěma triggery → oba účty
  const m = eventarcCallers([
    { destination: { cloudRun: { service: 'svc' } }, serviceAccount: SA },
    { destination: { cloudRun: { service: 'svc' } }, serviceAccount: `projects/-/serviceAccounts/${other}` },
    { destination: { workflow: 'w' }, serviceAccount: SA }]);
  assert.deepEqual([...m.get('svc')].sort(), [other, SA].sort());
  assert.equal(m.size, 1);
});

test('chyba API → ❌ (fail closed), ne přeskočeno', async () => {
  const r1 = await run(api({ functions: [eventFn('opsAlertIngest')], policies: { opsalertingest: new Error('403 PERMISSION_DENIED run.services.getIamPolicy') } }));
  assert.equal(r1.ok, false);
  assert.match(r1.results[0].detail, /could not be read.*403.*fail closed/);
  const r2 = await checkInvokers({ project: P, region: R, api: { ...api(), listJobs: async () => { throw new Error('403 cloudscheduler.jobs.list'); } } });
  assert.equal(r2.ok, false);
  assert.match(r2.results[0].detail, /the read failed: 403/);
  // trigger bez účtu = nevíme, kdo volá → ❌
  const r3 = await run(api({ functions: [eventFn('x', '')] }));
  assert.equal(r3.ok, false);
});

test('HTTP / callable funkce se nekontrolují (ani politika se nečte)', async () => {
  const read = [];
  const r = await run(api({ functions: [httpFn('promoGenerateCode'), httpFn('ssrBlog')], onPolicy: (s) => read.push(s) }));
  assert.deepEqual(r, { ok: true, results: [] });
  assert.deepEqual(read, []);
});

test('rozvrh: OIDC účet úlohy; chybějící vazba ❌; PAUSED jen varování; label bez úlohy ❌', async () => {
  const admin = 'runtime-admin@proj-test.iam.gserviceaccount.com';
  const fns = [httpFn('scheduledWeeklyReport'), httpFn('analytics_agentWeeklyReportChat'), httpFn('agentScheduledOld'),
    { ...httpFn('lostJob'), labels: { 'deployment-scheduled': 'true' } }];
  const jobs = [job('scheduledWeeklyReport', admin), job('analytics_agentWeeklyReportChat', admin), job('agentScheduledOld', admin, 'PAUSED')];
  const r = await run(api({ functions: fns, jobs, policies: { scheduledweeklyreport: bound(`serviceAccount:${admin}`) } }));
  const by = Object.fromEntries(r.results.map((x) => [x.name, x]));
  assert.equal(by.scheduledWeeklyReport.ok, true);
  assert.match(by.scheduledWeeklyReport.detail, /schedule/);
  assert.equal(by.analytics_agentWeeklyReportChat.ok, false);
  assert.match(by.analytics_agentWeeklyReportChat.fix[0], /add-iam-policy-binding analytics-agentweeklyreportchat /);
  assert.equal(by.agentScheduledOld.ok, true);
  assert.match(by.agentScheduledOld.detail, /PAUSED/);
  assert.equal(by.lostJob.ok, false);
  assert.match(by.lostJob.detail, /without the job firebase-schedule-lostJob-test-zone1/);
  // úloha bez OIDC → ❌
  const noOidc = { ...job('a', admin), httpTarget: { uri: 'u' } };
  assert.equal((await run(api({ functions: [httpFn('a')], jobs: [noOidc] }))).ok, false);
});

test('--only: kontrolují se jen funkce z běhu; jedna služba se čte jednou', async () => {
  const read = [];
  const r = await run(api({ functions: [eventFn('a'), eventFn('b')], policies: { a: bound(`serviceAccount:${SA}`) }, onPolicy: (s) => read.push(s) }), ['a', 'nenasazena']);
  assert.deepEqual(r.results.map((x) => x.name), ['a']);
  assert.deepEqual(read, ['a']);
});

test('gcp-live invokerApi: REST URL getIamPolicy (GET v2) a gcloud argumenty', async () => {
  const urls = [];
  const rest = invokerApi({ project: P, region: R, getJson: async (u) => { urls.push(u); return { functions: [eventFn('x')], jobs: [] }; } });
  await rest.getServicePolicy('platform-opsalertdispatch');
  assert.equal(urls[0], `https://run.googleapis.com/v2/projects/${P}/locations/${R}/services/platform-opsalertdispatch:getIamPolicy`);
  assert.equal((await rest.listFunctions()).length, 1);
  assert.match(addBindingCommand({ service: 's', sa: SA, region: R, project: P }), /^gcloud run services add-iam-policy-binding s --region=test-zone1/);
});

test('recenze #953: compute SA a frozen funkce bez vazby na službě = ⚠ „z projektu, neověřeno“, ne ❌', async () => {
  const compute = '123456789012-compute@developer.gserviceaccount.com';
  const ctx = invokerContext({ runtimeSa: { computeSa: compute }, registry: { functions: [{ name: 'syncSeoKeywordToBlog', class: 'frozen' }, { name: 'x', class: 'normal' }] } });
  assert.deepEqual([...ctx.frozen], ['syncSeoKeywordToBlog']);
  const r = await checkInvokers({ project: P, region: R, ...ctx,
    api: api({ functions: [eventFn('onLegacy', compute), eventFn('syncSeoKeywordToBlog', SA), eventFn('onNew', SA)] }) });
  const by = Object.fromEntries(r.results.map((x) => [x.name, x]));
  assert.equal(by.onLegacy.ok, true);
  assert.equal(by.onLegacy.warn, true);
  assert.match(by.onLegacy.detail, /most likely comes from the project, not verified \(compute SA\)/);
  assert.match(by.syncSeoKeywordToBlog.detail, /not verified \(frozen\)/);
  assert.equal(by.onNew.ok, false); // runtime-* bez vazby zůstává ❌
  assert.deepEqual(invokerContext({}), { projectWide: new Set(), frozen: new Set() });
});

test('recenze #953: invokerCheck.mode — výchozí report, block jen výslovně; repo je v report', () => {
  assert.equal(invokerMode(undefined), 'report');
  assert.equal(invokerMode({ invokerCheck: { mode: 'blok' } }), 'report');
  assert.equal(invokerMode({ invokerCheck: { mode: 'block' } }), 'block');
  assert.equal(invokerMode({ invokerCheck: { mode: 'report' } }), 'report');
});

test('recenze #953: zpráva režimu report — 🟡, příkazy jen v detail (ne v chatu); bez selhání nic', () => {
  assert.equal(reportMessage([]), null);
  const m = reportMessage([{ name: 'onNew', ok: false, detail: 'invoker CHYBÍ', fix: ['gcloud run services add-iam-policy-binding onnew …'] }]);
  assert.match(m.text, /^smoke: the invoker is missing or cannot be verified for 1 functions \(report mode, the deploy continues\)\nadd the binding as the run summary says: onNew$/);
  assert.doesNotMatch(m.text, /gcloud/);
  assert.match(m.detail, /onNew: invoker CHYBÍ\n  cloud shell: gcloud run services add-iam-policy-binding onnew/);
});

