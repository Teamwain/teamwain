// Ported from <upstream> scripts/deploy/__tests__/manual-batch.test.mjs (the scheduler part) and mk1a-live.test.mjs (schedulerReport) @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Cloud Scheduler guard around a deploy: pure logic with a mock api - no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotScheduler, verifyScheduler, normalizeJob, jobIdFor, schedulerReport } from '../lib/scheduler-guard.mjs';

const REGION = 'test-zone1';

const rawJob = (fn, over = {}) => ({ name: `projects/p/locations/${REGION}/jobs/${jobIdFor(fn, REGION)}`, state: 'ENABLED', schedule: '0 8 * * 1', timeZone: 'Europe/Prague',
  pubsubTarget: { topicName: `projects/p/topics/${jobIdFor(fn, REGION)}` }, ...over });
function mockApi(jobs, { failSet = false, ignoreSet = false } = {}) {
  const calls = [];
  return { calls, jobs,
    listJobs: async () => jobs.map((j) => ({ ...j })),
    setState: async (id, state) => {
      calls.push([id, state]);
      if (failSet) throw new Error('PERMISSION_DENIED cloudscheduler.jobs.pause');
      if (!ignoreSet) jobs.find((j) => j.name.endsWith(`/${id}`)).state = state;
    } };
}

test('plánovač: beze změny → ok, nic se nevolá; funkce bez úlohy → no-job', async () => {
  const api = mockApi([rawJob('weekly')]);
  const { jobs } = await snapshotScheduler({ names: ['weekly', 'chat'], region: REGION, api });
  assert.deepEqual(jobs.weekly, { id: jobIdFor('weekly', REGION), state: 'ENABLED', schedule: '0 8 * * 1', timeZone: 'Europe/Prague', target: `pubsub ${jobIdFor('weekly', REGION)}` });
  assert.equal(jobs.chat, null);
  const v = await verifyScheduler({ names: ['weekly', 'chat'], before: jobs, region: REGION, api });
  assert.equal(v.ok, true);
  assert.deepEqual(v.results.map((r) => r.status), ['ok', 'no-job']);
  assert.deepEqual(api.calls, []);
});

test('plánovač: deploy úlohu pozastavil → vrácení (resume) a ❌; pozastavená úloha, kterou deploy zapnul → pause a ❌', async () => {
  const api = mockApi([rawJob('weekly'), rawJob('paused', { state: 'PAUSED' })]);
  const { jobs } = await snapshotScheduler({ names: ['weekly', 'paused'], region: REGION, api });
  api.jobs[0].state = 'PAUSED'; // „deploy“ změnil stav
  api.jobs[1].state = 'ENABLED';
  const v = await verifyScheduler({ names: ['weekly', 'paused'], before: jobs, region: REGION, api });
  assert.equal(v.ok, false);
  assert.deepEqual(v.results.map((r) => r.status), ['restored', 'restored']);
  assert.deepEqual(api.calls, [[jobIdFor('weekly', REGION), 'ENABLED'], [jobIdFor('paused', REGION), 'PAUSED']]);
  assert.deepEqual(api.jobs.map((j) => j.state), ['ENABLED', 'PAUSED']);
  assert.match(v.results[0].actions[0], /state restored PAUSED -> ENABLED/);
});

test('plánovač: vrácení se nepovedlo / chybí oprávnění → restore-failed a ❌; změněný rozvrh se nepřepisuje, jen RUČNĚ příkaz; úloha zmizela → missing', async () => {
  const denied = mockApi([rawJob('a')], { failSet: true });
  const s1 = await snapshotScheduler({ names: ['a'], region: REGION, api: denied });
  denied.jobs[0].state = 'PAUSED';
  const v1 = await verifyScheduler({ names: ['a'], before: s1.jobs, region: REGION, api: denied });
  assert.equal(v1.results[0].status, 'restore-failed');
  assert.match(v1.results[0].actions[0], /PERMISSION_DENIED/);

  const stuck = mockApi([rawJob('a')], { ignoreSet: true });
  const s2 = await snapshotScheduler({ names: ['a'], region: REGION, api: stuck });
  stuck.jobs[0].state = 'PAUSED';
  assert.equal((await verifyScheduler({ names: ['a'], before: s2.jobs, region: REGION, api: stuck })).results[0].status, 'restore-failed');

  const sched = mockApi([rawJob('a')]);
  const s3 = await snapshotScheduler({ names: ['a'], region: REGION, api: sched });
  sched.jobs[0].schedule = '0 9 * * *';
  const v3 = await verifyScheduler({ names: ['a'], before: s3.jobs, region: REGION, api: sched });
  assert.equal(v3.ok, false);
  assert.equal(v3.results[0].status, 'changed');
  assert.deepEqual(sched.calls, [], 'rozvrh skript nepřepisuje');
  assert.match(v3.results[0].actions[0], /MANUAL: gcloud scheduler jobs update .* --schedule "0 8 \* \* 1"/);

  const gone = mockApi([rawJob('a')]);
  const s4 = await snapshotScheduler({ names: ['a'], region: REGION, api: gone });
  gone.jobs.length = 0;
  assert.equal((await verifyScheduler({ names: ['a'], before: s4.jobs, region: REGION, api: gone })).results[0].status, 'missing');
  assert.equal(normalizeJob(rawJob('x')).id, jobIdFor('x', REGION));
});

// přesun cíle cloudfunctions.net → run.app téže funkce (Firebase to dělá při deployi standardně)
const SA = 'pm-scheduler@p.iam.gserviceaccount.com';
const OLD = 'https://test-zone1-p.cloudfunctions.net/platform_securityWeeklyDigest';
const NEW = 'https://platform-securityweeklydigest-abc123-ew.a.run.app';
const httpJob = (fn, uri, aud, over = {}) => rawJob(fn, { pubsubTarget: undefined, httpTarget: { uri, httpMethod: 'POST', oidcToken: { serviceAccountEmail: SA, audience: aud } }, ...over });
async function moveVerdict(after, { fn = 'platform_securityWeeklyDigest', jobPatch = {}, beforeJob = httpJob(fn, OLD, OLD) } = {}) {
  const api = mockApi([beforeJob]);
  const { jobs } = await snapshotScheduler({ names: [fn], region: REGION, api });
  api.jobs[0] = after(api.jobs[0]);
  Object.assign(api.jobs[0], jobPatch);
  return (await verifyScheduler({ names: [fn], before: jobs, region: REGION, api })).results[0];
}
const moved = (uri, aud, sa = SA) => (j) => ({ ...j, httpTarget: { ...j.httpTarget, uri, oidcToken: { serviceAccountEmail: sa, audience: aud } } });

test('plánovač: cíl přesunut na run.app téže funkce (audience = nový cíl nebo prázdná) → OK, ne STOP', async () => {
  for (const aud of [NEW, `${NEW}/`, '']) {
    const r = await moveVerdict(moved(NEW, aud));
    assert.equal(r.status, 'ok', aud);
    assert.match(r.detail, /OK \(target moved to Cloud Run\)/);
  }
  const r2 = await moveVerdict(moved('https://platform-securityweeklydigest-123456789012.test-zone1.run.app', ''));
  assert.equal(r2.status, 'ok', 'varianta <service>-<číslo projektu>.<region>.run.app');
});

test('plánovač: přesun cíle — protitesty (jiná funkce, stará audience, jiný OIDC účet, změna stavu/rozvrhu, jiný host) → STOP', async () => {
  assert.equal((await moveVerdict(moved('https://platform-securityweeklydigestx-abc123-ew.a.run.app', ''))).status, 'changed', 'jiná funkce s podobným prefixem');
  assert.equal((await moveVerdict(moved('https://platform-other-abc123-ew.a.run.app', ''))).status, 'changed', 'jiná funkce');
  assert.equal((await moveVerdict(moved(NEW, OLD))).status, 'changed', 'audience na starý cíl');
  assert.equal((await moveVerdict(moved(NEW, 'https://jina.example.com'))).status, 'changed', 'audience jinam');
  assert.equal((await moveVerdict(moved(NEW, NEW, 'jiny@p.iam.gserviceaccount.com'))).status, 'changed', 'jiný OIDC účet');
  assert.equal((await moveVerdict(moved('https://evil.example.com/platform-securityweeklydigest', ''))).status, 'changed', 'cizí host');
  assert.equal((await moveVerdict(moved(NEW, NEW), { jobPatch: { schedule: '0 9 * * *' } })).status, 'changed', 'změněný rozvrh');
  assert.equal((await moveVerdict(moved(NEW, NEW), { jobPatch: { timeZone: 'UTC' } })).status, 'changed', 'změněné pásmo');
  const st = await moveVerdict(moved(NEW, NEW), { jobPatch: { state: 'PAUSED' } });
  assert.equal(st.status, 'changed', 'změněný stav = STOP (přesun cíle ho neomlouvá)');
  assert.match(st.actions[0], /state restored PAUSED -> ENABLED/, 'stav se přesto vrátí');
  assert.equal((await moveVerdict(moved(OLD.replace('platform_securityWeeklyDigest', 'jina'), OLD))).status, 'changed', 'pořád cloudfunctions.net, jiná funkce');
  assert.equal((await moveVerdict((j) => j, { jobPatch: { httpTarget: { uri: NEW, httpMethod: 'GET', oidcToken: { serviceAccountEmail: SA, audience: NEW } } } })).status, 'changed', 'jiná metoda');
});

test('plánovač: přesun cíle jde jen z cloudfunctions.net (jiný starý cíl, pubsub, snapshot bez OIDC → STOP); beze změny cíle starý snapshot bez OIDC projde', async () => {
  const other = httpJob('platform_securityWeeklyDigest', 'https://stary.example.com/x', '');
  assert.equal((await moveVerdict(moved(NEW, ''), { beforeJob: other })).status, 'changed');
  // starý snapshot (před touto změnou) nemá oidcSa → přesun nelze ověřit → STOP
  const fn = 'platform_securityWeeklyDigest';
  const api = mockApi([httpJob(fn, OLD, OLD)]);
  const { jobs } = await snapshotScheduler({ names: [fn], region: REGION, api });
  delete jobs[fn].oidcSa; delete jobs[fn].oidcAudience;
  api.jobs[0] = moved(NEW, '')(api.jobs[0]);
  assert.equal((await verifyScheduler({ names: [fn], before: jobs, region: REGION, api })).results[0].status, 'changed');
  // beze změny cíle a se starým snapshotem → ok jako dřív
  const api2 = mockApi([httpJob(fn, OLD, OLD)]);
  const s2 = await snapshotScheduler({ names: [fn], region: REGION, api: api2 });
  delete s2.jobs[fn].oidcSa; delete s2.jobs[fn].oidcAudience;
  assert.equal((await verifyScheduler({ names: [fn], before: s2.jobs, region: REGION, api: api2 })).results[0].status, 'ok');
  // změna OIDC účtu u nezměněného cíle → STOP
  assert.equal((await moveVerdict(moved(OLD, OLD, 'jiny@p.iam.gserviceaccount.com'))).status, 'changed');
});

test('plánovač: stav i rozvrh změněn → stav se vrátí, ale výsledek zůstane ❌ (rozvrh čeká na ruku)', async () => {
  const api = mockApi([rawJob('a')]);
  const { jobs } = await snapshotScheduler({ names: ['a'], region: REGION, api });
  api.jobs[0].state = 'PAUSED';
  api.jobs[0].timeZone = 'UTC';
  const v = await verifyScheduler({ names: ['a'], before: jobs, region: REGION, api });
  assert.equal(v.ok, false);
  assert.equal(v.results[0].status, 'changed');
  assert.equal(api.jobs[0].state, 'ENABLED');
  assert.ok(v.results[0].actions.some((a) => /MANUAL.*--time-zone "Europe\/Prague"/.test(a)));
});


test('schedulerReport: stav, rozvrh, pásmo, PAUSED a nesrovnalost vůči buildu', () => {
  const jobs = [
    { name: 'projects/p/locations/r/jobs/firebase-schedule-a-test-zone1', state: 'ENABLED', schedule: '0 8 * * *', timeZone: 'Europe/Prague', lastAttemptTime: 't', status: { code: 0 } },
    { name: 'projects/p/locations/r/jobs/firebase-schedule-b-test-zone1', state: 'PAUSED', schedule: '0 9 * * *', timeZone: 'UTC', status: { code: 7 } },
  ];
  const ep = new Map([
    ['firebase-schedule-a-test-zone1', { schedule: '0 7 * * *', timeZone: 'Europe/Prague' }],
    ['firebase-schedule-c-test-zone1', { schedule: '0 1 * * *', timeZone: 'UTC' }],
  ]);
  const r = schedulerReport(jobs, ep);
  assert.ok(r.lines[0].includes('WARNING build'), r.lines[0]);
  assert.ok(r.lines[1].includes('PAUSED'));
  assert.ok(r.lines.some((l) => l.includes('firebase-schedule-c') && l.includes('missing in Scheduler')));
  assert.equal(schedulerReport(jobs, null).lines.length, 2);
});

test('schedulerReport: PAUSED jen jednou; úloha z neověřeného codebase není „v buildu není“', () => {
  const jobs = [
    { name: 'projects/p/locations/r/jobs/firebase-schedule-x-test-zone1', state: 'PAUSED', schedule: '0 1 * * *', timeZone: 'UTC', status: { code: 0 } },
    { name: 'projects/p/locations/r/jobs/firebase-schedule-m-test-zone1', state: 'ENABLED', schedule: '0 2 * * *', timeZone: 'UTC', status: { code: 0 } },
  ];
  const r = schedulerReport(jobs, new Map(), new Map([['firebase-schedule-m-test-zone1', 'mail']]));
  const x = r.lines.find((l) => l.startsWith('firebase-schedule-x'));
  const m = r.lines.find((l) => l.startsWith('firebase-schedule-m'));
  assert.ok(x.includes('PAUSED') && !x.includes('PAUSED PAUSED'));
  assert.ok(m.includes('unverified (codebase mail'));
  assert.ok(!m.includes('not in the build'));
  assert.equal(r.mismatches, 1, 'jen úloha x chybí v buildu; úloha m je neověřená, ne nesrovnalá');
  assert.equal(r.unverified, 1);
});

const jobOf = (id, o) => ({ name: `projects/p/locations/r/jobs/firebase-schedule-${id}-test-zone1`, state: 'ENABLED', schedule: '0 8 * * *', timeZone: 'UTC', lastAttemptTime: 't', status: { code: 0 }, ...o });
const epOf = (id, e) => new Map([[`firebase-schedule-${id}-test-zone1`, { schedule: '0 8 * * *', ...e }]]);

test('schedulerReport (#600): build bez pásma + živě UTC = 0 nesrovnalostí', () => {
  assert.equal(schedulerReport([jobOf('a', {})], epOf('a', {})).mismatches, 0);
  assert.equal(schedulerReport([jobOf('a', {})], epOf('a', { timeZone: '' })).mismatches, 0);
});

test('schedulerReport (#600): build Europe/Prague + živě UTC = 1 nesrovnalost', () => {
  assert.equal(schedulerReport([jobOf('a', {})], epOf('a', { timeZone: 'Europe/Prague' })).mismatches, 1);
});

test('schedulerReport (#600): PAUSED bez pokusu se status.code -1 = 0, řádek ji dál ukazuje', () => {
  const r = schedulerReport([jobOf('a', { state: 'PAUSED', lastAttemptTime: undefined, status: { code: -1 } })], epOf('a', {}));
  assert.equal(r.mismatches, 0);
  assert.ok(r.lines[0].includes('PAUSED') && r.lines[0].includes('status.code -1'));
});

test('schedulerReport (#618): PAUSED bez pokusu se počítá zvlášť (paused), ne mlčky a ne jako nesrovnalost', () => {
  const jobs = [
    jobOf('a', { state: 'PAUSED', lastAttemptTime: undefined, status: { code: -1 } }),
    jobOf('b', { state: 'PAUSED', lastAttemptTime: undefined, status: { code: -1 } }),
    jobOf('c', {}),
  ];
  const r = schedulerReport(jobs, new Map([...epOf('a', {}), ...epOf('b', {}), ...epOf('c', {})]));
  assert.equal(r.mismatches, 0);
  assert.equal(r.paused, 2);
  assert.ok(r.lines.filter((l) => l.includes('paused, never ran')).length === 2);
  assert.equal(schedulerReport([jobOf('c', {})], epOf('c', {})).paused, 0);
});

test('schedulerReport (#600): ENABLED s code 13 = 1; PAUSED, která už běžela, s code 13 = 1', () => {
  assert.equal(schedulerReport([jobOf('a', { status: { code: 13 } })], epOf('a', {})).mismatches, 1);
  assert.equal(schedulerReport([jobOf('a', { state: 'PAUSED', status: { code: 13 } })], epOf('a', {})).mismatches, 1);
});
