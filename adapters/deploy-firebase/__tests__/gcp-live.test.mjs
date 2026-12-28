// Ported from <upstream> scripts/deploy/__tests__/gcp-live-aif.test.mjs (the REST part; the AIF window is project policy, see docs/testy-parita-vynechano.json)
// and mk1a-live.test.mjs (saEmail, functionDetail) @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md).
// The live GCP read over an injected client: node --test, NO network (getJson / fetchImpl are fakes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  listFunctionStates, listSecretNames, restGetJson, restPatchJson, restPostJson, functionDetail, saEmail, gcpTarget, assertTarget, assertResourceName,
  listFunctionDetails, getFunctionDetail, normalizeRunServices, buildRevisionMap, listFunctionRevisions, listSchedulerJobs, setSchedulerJobState, invokerApi,
} from '../lib/gcp-live.mjs';

const TARGET = { project: 'proj-test', region: 'test-zone1' };
const SECRET_TOKEN = 'ya29.TOPSECRET-token-value';

test('listFunctionStates: v1 + v2, basename, v2 vyhrává, stránkování', async () => {
  const urls = [];
  const getJson = async (url) => {
    urls.push(url);
    if (url.includes('/v1/')) return { functions: [{ name: 'projects/p/locations/r/functions/old', status: 'ACTIVE' }, { name: 'projects/p/locations/r/functions/both', status: 'OFFLINE' }] };
    if (url.includes('pageToken=T2')) return { functions: [{ name: 'projects/p/locations/r/functions/c', state: 'DEPLOYING' }] };
    return { functions: [{ name: 'projects/p/locations/r/functions/a', state: 'ACTIVE' }, { name: 'projects/p/locations/r/functions/both', state: 'ACTIVE' }], nextPageToken: 'T2' };
  };
  const m = await listFunctionStates({ ...TARGET, getJson });
  assert.deepEqual([...m].sort(), [['a', 'ACTIVE'], ['both', 'ACTIVE'], ['c', 'DEPLOYING'], ['old', 'ACTIVE']]);
  assert.ok(urls.every((u) => u.startsWith('https://cloudfunctions.googleapis.com/')));
});

test('listFunctionStates: stránkování i ve v1 (≥ 200 funkcí v produkci)', async () => {
  const getJson = async (url) => {
    if (url.includes('/v2/')) return { functions: [] };
    if (url.includes('pageToken=P3')) return { functions: [{ name: 'projects/p/locations/r/functions/z', status: 'ACTIVE' }] };
    if (url.includes('pageToken=P2')) return { functions: [{ name: 'projects/p/locations/r/functions/y', status: 'ACTIVE' }], nextPageToken: 'P3' };
    return { functions: [{ name: 'projects/p/locations/r/functions/x', status: 'ACTIVE' }], nextPageToken: 'P2' };
  };
  const m = await listFunctionStates({ ...TARGET, getJson });
  assert.deepEqual([...m.keys()].sort(), ['x', 'y', 'z']);
});

test('listFunctionStates: v2 s prázdným stavem nepřebije platné ACTIVE z v1', async () => {
  const getJson = async (url) => (url.includes('/v1/')
    ? { functions: [{ name: 'projects/p/locations/r/functions/g1', status: 'ACTIVE' }] }
    : { functions: [{ name: 'projects/p/locations/r/functions/g1' }, { name: 'projects/p/locations/r/functions/g2', state: 'ACTIVE' }] });
  const m = await listFunctionStates({ ...TARGET, getJson });
  assert.equal(m.get('g1'), 'ACTIVE');
  assert.equal(m.get('g2'), 'ACTIVE');
});

test('unreachable[] = chyba (neúplný seznam by tiše vypadal jako „funkce neexistuje“)', async () => {
  const withUnreachable = async (url) => (url.includes('/v2/') ? { functions: [], unreachable: ['test-zone1'] } : { functions: [] });
  await assert.rejects(listFunctionStates({ ...TARGET, getJson: withUnreachable }), /unreachable locations \(test-zone1\)/);
  await assert.rejects(listSecretNames({ project: TARGET.project, getJson: async () => ({ secrets: [], unreachable: ['x'] }) }), /unreachable locations/);
});

test('listSecretNames: jen jména (basename), nikdy verze', async () => {
  const getJson = async (url) => {
    assert.ok(url.startsWith('https://secretmanager.googleapis.com/v1/projects/proj-test/secrets'));
    return { secrets: [{ name: 'projects/1/secrets/A_KEY' }, { name: 'projects/1/secrets/B_KEY' }] };
  };
  assert.deepEqual([...await listSecretNames({ project: TARGET.project, getJson })], ['A_KEY', 'B_KEY']);
});

// ── restGetJson: timeout, opakování ───────────────────────────────────────────

const res = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const noSleep = async () => {};

test('restGetJson: 503 a síťová chyba se opakují, pak projde', async () => {
  const seq = [() => res(503, 'busy'), () => { throw new Error('ECONNRESET'); }, () => res(200, { ok: 1 })];
  let calls = 0;
  const waits = [];
  const out = await restGetJson('https://x.googleapis.com/v1/a?pageSize=1', {
    token: 't', sleep: async (ms) => { waits.push(ms); }, fetchImpl: async () => seq[calls++](),
  });
  assert.deepEqual(out, { ok: 1 });
  assert.equal(calls, 3);
  assert.deepEqual(waits, [1000, 2000]);
});

test('restGetJson: 403 se neopakuje; chyba nese status a URL bez query, nikdy token', async () => {
  let calls = 0;
  await assert.rejects(
    restGetJson('https://x.googleapis.com/v1/a?pageToken=SECRETPAGE', { token: 'ya29.TOPSECRET', sleep: noSleep, fetchImpl: async () => { calls++; return res(403, 'PERMISSION_DENIED'); } }),
    (e) => { assert.match(e.message, /-> 403: PERMISSION_DENIED/); assert.ok(!/TOPSECRET|SECRETPAGE/.test(e.message)); return true; },
  );
  assert.equal(calls, 1);
});

test('restGetJson: trvalé 500 / timeout skončí chybou po všech pokusech', async () => {
  let calls = 0;
  await assert.rejects(restGetJson('https://x.googleapis.com/v1/a', { token: 't', retries: 2, sleep: noSleep, fetchImpl: async () => { calls++; return res(500, 'boom'); } }), /500.*after 3 attempts/);
  assert.equal(calls, 3);
  const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  await assert.rejects(restGetJson('https://x.googleapis.com/v1/a', { token: 't', retries: 1, timeoutMs: 5, sleep: noSleep, fetchImpl: async () => { throw timeout; } }), /timeout 5 ms.*after 2 attempts/);
});

test('restGetJson: skutečný timeout přeruší visící spojení (AbortSignal)', async () => {
  const hang = (_url, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason)));
  // AbortSignal.timeout() je „unref“: bez otevřeného spojení (v testu ho nemáme) by smyčka událostí skončila dřív.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(restGetJson('https://x.googleapis.com/v1/a', { token: 't', retries: 0, timeoutMs: 20, sleep: noSleep, fetchImpl: hang }), /timeout 20 ms/);
  } finally { clearInterval(keepAlive); }
});

test('restGetJson: odpověď, která není JSON, je chyba (ne tichý výjimečný stav)', async () => {
  await assert.rejects(restGetJson('https://x.googleapis.com/v1/a', { token: 't', sleep: noSleep, fetchImpl: async () => res(200, '<html>') }), /not JSON/);
});

// ── okna AIF ──────────────────────────────────────────────────────────────────

test('saEmail: plný název účtu i samotný e-mail', () => {
  assert.equal(saEmail('projects/p/serviceAccounts/a@b.iam.gserviceaccount.com'), 'a@b.iam.gserviceaccount.com');
  assert.equal(saEmail('a@b.iam.gserviceaccount.com'), 'a@b.iam.gserviceaccount.com');
  assert.equal(saEmail(undefined), '');
});

test('functionDetail: klíče a verze secretů, jen jména env, žádné hodnoty', () => {
  const d = functionDetail({
    state: 'ACTIVE',
    serviceConfig: {
      serviceAccountEmail: `runtime-a@acme.iam.gserviceaccount.com`,
      secretEnvironmentVariables: [{ key: 'FAL_KEY', version: '3', secret: 'x' }],
      environmentVariables: { FIREBASE_CONFIG: 'SECRETVALUE', MY_FLAG: 'SECRETVALUE' },
    },
    buildConfig: { serviceAccount: 'projects/p/serviceAccounts/build-a@p.iam.gserviceaccount.com' },
  });
  assert.deepEqual(d.secrets, [{ key: 'FAL_KEY', version: '3' }]);
  assert.deepEqual(d.envKeys, ['FIREBASE_CONFIG', 'MY_FLAG']);
  assert.equal(d.buildServiceAccount, 'build-a@p.iam.gserviceaccount.com');
  assert.ok(!JSON.stringify(d).includes('SECRETVALUE'), 'hodnota env nesmí do výstupu');
});


// ---- the port: fail closed, no default client, redaction ----

test('gcpTarget: projekt a region musí být výslovně v configu (výchozí region by četl jiný region)', () => {
  const cfg = (o) => ({ config: { adapterOptions: { 'deploy-firebase': o } } });
  assert.deepEqual(gcpTarget(cfg({ projectId: 'proj-test', region: 'test-zone1' })), TARGET);
  assert.throws(() => gcpTarget({}), /adapterOptions\.deploy-firebase is missing/);
  assert.throws(() => gcpTarget(cfg({ projectId: 'proj-test' })), /region is missing/);
  assert.throws(() => gcpTarget(cfg({ region: 'test-zone1' })), /projectId is missing/);
  assert.throws(() => gcpTarget(cfg({ projectId: 'Bad Project', region: 'test-zone1' })), /projectId/);
  assert.throws(() => assertTarget('proj-test', undefined), /region is missing/);
  assert.throws(() => assertResourceName('a/../b'), /not a valid resource name/);
});

test('bez vstříknutého klienta nebo tokenu je chyba, žádný výchozí fetch (fail closed)', async () => {
  await assert.rejects(restGetJson('https://x.googleapis.com/v1/a', { token: 't' }), /fetchImpl was not injected/);
  await assert.rejects(restGetJson('https://x.googleapis.com/v1/a', { fetchImpl: async () => ({}) }), /access token is missing/);
  await assert.rejects(restPatchJson('https://x.googleapis.com/v1/a', {}, { token: 't' }), /fetchImpl was not injected/);
  await assert.rejects(restPostJson('https://x.googleapis.com/v1/a', { fetchImpl: async () => ({}) }), /access token is missing/);
  await assert.rejects(listFunctionStates(TARGET), /getJson was not injected/);
  await assert.rejects(listSecretNames({ project: TARGET.project }), /getJson was not injected/);
  await assert.rejects(listFunctionStates({ getJson: async () => ({}) }), /project id is missing/);
  await assert.rejects(setSchedulerJobState('job', 'PAUSED', TARGET), /postJson was not injected/);
  await assert.rejects(setSchedulerJobState('job', 'DELETED', { ...TARGET, postJson: async () => ({}) }), /only ENABLED or PAUSED/);
  assert.throws(() => invokerApi({ ...TARGET }), /getJson was not injected/);
});

test('odpověď API bez těla (prázdná / null) je chyba, ne prázdný seznam', async () => {
  await assert.rejects(listFunctionStates({ ...TARGET, getJson: async () => null }), /empty or invalid API answer/);
});

test('restGetJson / restPatchJson / restPostJson: token a hodnoty podobné tajemství se v chybě redigují', async () => {
  const res = (status, body) => ({ ok: status < 300, status, text: async () => body });
  const leak = `denied for ${SECRET_TOKEN} and Bearer abc.def.ghi-123456789012345678901234567890`;
  for (const call of [
    () => restGetJson('https://x.googleapis.com/v1/a?pageToken=Q', { token: SECRET_TOKEN, sleep: async () => {}, fetchImpl: async () => res(403, leak) }),
    () => restPatchJson('https://x.googleapis.com/v1/a?updateMask=m', { a: 1 }, { token: SECRET_TOKEN, fetchImpl: async () => res(403, leak) }),
    () => restPostJson('https://x.googleapis.com/v1/a:pause', { token: SECRET_TOKEN, fetchImpl: async () => res(500, leak) }),
    () => restPostJson('https://x.googleapis.com/v1/a:pause', { token: SECRET_TOKEN, fetchImpl: async () => { throw new Error(`socket ${SECRET_TOKEN}`); } }),
  ]) {
    const err = await call().catch((e) => e);
    assert.ok(err instanceof Error, 'must fail');
    assert.ok(!err.message.includes(SECRET_TOKEN), err.message);
    assert.ok(!/abc\.def\.ghi/.test(err.message), err.message);
    assert.ok(!err.message.includes('?'), 'no query string in the message');
  }
});

test('restPatchJson / restPostJson: jedno volání bez opakování; tělo a metoda; prázdná odpověď = {}', async () => {
  const seen = [];
  const ok = async (url, init) => { seen.push([init.method, init.headers.authorization, init.body]); return { ok: true, status: 200, text: async () => '' }; };
  assert.deepEqual(await restPatchJson('https://x.googleapis.com/v2/f?updateMask=m', { a: 1 }, { token: 'T', fetchImpl: ok }), {});
  assert.deepEqual(await restPostJson('https://x.googleapis.com/v1/j:pause', { token: 'T', fetchImpl: ok }), {});
  assert.deepEqual(seen, [['PATCH', 'Bearer T', '{"a":1}'], ['POST', 'Bearer T', '{}']]);
  let calls = 0;
  await assert.rejects(restPostJson('https://x.googleapis.com/v1/j:pause', { token: 'T', fetchImpl: async () => { calls++; return { ok: false, status: 503, text: async () => 'busy' }; } }), /503/);
  assert.equal(calls, 1, 'a write is never retried');
});

test('listFunctionDetails / getFunctionDetail: jen jména env, žádné hodnoty; jméno z dat se validuje', async () => {
  const f = (n) => ({ name: `projects/p/locations/r/functions/${n}`, state: 'ACTIVE', serviceConfig: { environmentVariables: { K: 'SECRETVALUE' }, secretEnvironmentVariables: [{ key: 'S', version: 2 }] } });
  const m = await listFunctionDetails({ ...TARGET, getJson: async () => ({ functions: [f('a'), f('b')] }) });
  assert.deepEqual([...m.keys()], ['a', 'b']);
  assert.ok(!JSON.stringify([...m]).includes('SECRETVALUE'));
  const urls = [];
  const d = await getFunctionDetail('a', { ...TARGET, getJson: async (u) => { urls.push(u); return f('a'); } });
  assert.deepEqual(d.envKeys, ['K']);
  assert.equal(urls[0], 'https://cloudfunctions.googleapis.com/v2/projects/proj-test/locations/test-zone1/functions/a');
  await assert.rejects(getFunctionDetail('a/../b', { ...TARGET, getJson: async () => ({}) }), /not a valid resource name/);
});

test('buildRevisionMap / listFunctionRevisions: revize s provozem; funkce bez služby = null a 0 %', async () => {
  const svc = (id, latest, traffic) => ({ name: `projects/p/locations/r/services/${id}`, latestReadyRevision: `projects/p/locations/r/services/${id}/revisions/${latest}`, trafficStatuses: traffic });
  const norm = normalizeRunServices([svc('fna', 'fna-3', [{ type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST', revision: 'fna-3', percent: 60 }, { revision: 'fna-3', percent: 40 }])]);
  assert.deepEqual(norm[0], { id: 'fna', latestReady: 'fna-3', traffic: [{ revision: 'fna-3', percent: 60, latest: true }, { revision: 'fna-3', percent: 40, latest: false }] });
  const map = buildRevisionMap([{ name: 'fnA', service: 'fna' }, { name: 'fnB', service: 'none' }], norm);
  assert.deepEqual([...map], [['fnA', { revision: 'fna-3', percent: 100 }], ['fnB', { revision: null, percent: 0 }]]);
  const getJson = async (u) => (u.startsWith('https://run.googleapis.com/')
    ? { services: [svc('fna', 'fna-3', [{ revision: 'fna-3', percent: 100 }])] }
    : { functions: [{ name: 'projects/p/locations/r/functions/fnA', serviceConfig: { service: 'projects/p/locations/r/services/fna' } }] });
  assert.deepEqual([...await listFunctionRevisions({ ...TARGET, getJson })], [['fnA', { revision: 'fna-3', percent: 100 }]]);
});

test('listSchedulerJobs / setSchedulerJobState: stránkování, pause / resume URL, jméno úlohy z dat se validuje', async () => {
  const getJson = async (u) => (u.includes('pageToken=N') ? { jobs: [{ name: 'j2' }] } : { jobs: [{ name: 'j1' }], nextPageToken: 'N' });
  assert.deepEqual((await listSchedulerJobs({ ...TARGET, getJson })).map((j) => j.name), ['j1', 'j2']);
  const urls = [];
  const postJson = async (u) => { urls.push(u); return {}; };
  await setSchedulerJobState('firebase-schedule-a-test-zone1', 'PAUSED', { ...TARGET, postJson });
  await setSchedulerJobState('firebase-schedule-a-test-zone1', 'ENABLED', { ...TARGET, postJson });
  assert.deepEqual(urls.map((u) => u.split('/jobs/')[1]), ['firebase-schedule-a-test-zone1:pause', 'firebase-schedule-a-test-zone1:resume']);
  await assert.rejects(setSchedulerJobState('a/../b', 'PAUSED', { ...TARGET, postJson }), /not a valid resource name/);
});

test('zdroj gcp-live.mjs: žádný globální fetch, child_process ani createRequire; sken má sebetest na syntetickém vstupu', async () => {
  const { readFileSync } = await import('node:fs');
  // the scan (záludnost 24 of upstream): a self-test on SYNTHETIC input first, so that "nothing found" cannot be a blind scan
  const bad = (t) => /child_process|\bfetch\b|createRequire|globalThis|\bgcloud\b.*execFile|spawn\(|exec(File)?(Sync)?\(/.test(t.replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(bad('const r = await fetch(url);'), true);
  assert.equal(bad("import { execFileSync } from 'node:child_process';"), true);
  assert.equal(bad('// fetch is injected by the caller\nconst x = fetchImpl;'), false);
  assert.equal(bad(readFileSync(new URL('../lib/gcp-live.mjs', import.meta.url), 'utf8')), false);
});
