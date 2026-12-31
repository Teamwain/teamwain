// Ported from <upstream> scripts/release/__tests__/{probe-dispatch,wave,web-hosting}.test.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md) — the pure parts of the `after` step
// (probe decision, wave line + marker, hosting decisions) and the port-owned data checks (hostingTargets, afterNames, the deploy contract). No network.
// Port changes: hosting entries / names are synthetic release-train data (no project files); upstream tests of the project's own workflow YAML are #11.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideProbe, BOT_ACTOR } from '#core/train/probe.mjs';
import { summaryParts, hostingMessage } from '#core/messages/after.mjs';
import { decideHosting, combineHostingDispatches, holdForQueue, lastSuccessfulRun, deployedSha, COMPARE_FILES_LIMIT } from '#core/train/after.mjs';
import { waveLine, parseWaveLine, waveActions, findWave, openWave, closeWave, WAVE_LABEL, WAVE_TITLE } from '#core/train/wave.mjs';
import { hostingTargets } from '#core/train/hosting.mjs';
import { afterNames } from '#core/train/names.mjs';
import { probeDeployAdapter } from '#core/adapters/contract.mjs';
import deployNone from '#adapters/deploy-none/index.mjs';
import { main as hostingNotify } from '../cli/hosting-notify.mjs';
import { runCli, HOSTING, SHA40 } from './after-helpers.mjs';

const [ADMIN, WEB] = HOSTING; // app / site on ONE workflow (the upstream admin / web pair)
const ORDER = HOSTING.map((h) => h.id);
const HUMAN = 'someone';

// ── probe ──
test('decideProbe: dispatch jen pro bota po ostrém úspěšném nasazení z masteru (window | hotfix | admin)', () => {
  const ok = { origin: 'window', dryRun: false, conclusion: 'success', onMaster: true, actor: BOT_ACTOR, workflow: 'probe.yml' };
  for (const origin of ['window', 'hotfix', 'admin']) assert.equal(decideProbe({ ...ok, origin }).action, 'dispatch', origin);
  const no = [{ origin: 'manual' }, { actor: HUMAN }, { actor: '' }, { actor: undefined }, { dryRun: true }, { conclusion: 'failure' }, { conclusion: 'skipped' }, { conclusion: 'cancelled' }, { onMaster: false }, { workflow: null }];
  for (const patch of no) assert.equal(decideProbe({ ...ok, ...patch }).action, 'skip', JSON.stringify(patch));
  assert.match(decideProbe({ ...ok, actor: HUMAN }).status, /workflow_run/);
  assert.match(decideProbe({ ...ok, workflow: null }).status, /není nastavena/);
});

test('souhrn: stav sondy je v detailu běhu, nikdy v oznámení', () => {
  const base = { origin: 'window', context: { window: 'noon' }, jobs: { deploy: 'success' }, only: 'a', deployed: 'a', dryRun: false };
  const s = summaryParts({ ...base, probe: '🔎 spuštěna (dispatch po nasazení)' });
  assert.match(s.detail, /Zkouška endpointů: 🔎 spuštěna/);
  assert.doesNotMatch(s.text, /Zkouška endpointů/);
  assert.doesNotMatch(summaryParts(base).detail, /Zkouška endpointů/);
});

// ── wave ──
const fakeGh = (seed = []) => {
  const issues = [...seed];
  const log = [];
  let labelExists = false;
  const gh = {
    repo: 'o/r',
    async paginate(path) { log.push(['GET', path]); return issues.filter((i) => i.state === 'open'); },
    async call(method, path, body) {
      log.push([method, path, body]);
      if (method === 'GET' && path.startsWith('/labels/')) { if (!labelExists) { const e = new Error('404'); e.status = 404; throw e; } return {}; }
      if (method === 'POST' && path === '/labels') { labelExists = true; return {}; }
      if (method === 'POST' && path === '/issues') { const i = { number: 900 + issues.length, state: 'open', title: body.title, labels: body.labels.map((name) => ({ name })) }; issues.push(i); return i; }
      if (method === 'PATCH') { const n = Number(path.split('/').pop()); Object.assign(issues.find((i) => i.number === n), { state: body.state }); return {}; }
      return {};
    },
  };
  return { gh, issues, log };
};

test('řádek velké vlny: tvar, čeština (1 krok / 2–4 kroky / 5+ kroků) a zpětné čtení jobem after', () => {
  assert.match(waveLine({ done: 40, total: 41 }), /zbytek 1 krok v/);
  assert.match(waveLine({ done: 40, total: 43 }), /zbytek 3 kroky v/);
  assert.match(waveLine({ done: 40, total: 55 }), /zbytek 15 kroků v/);
  for (const [done, total] of [[40, 41], [40, 43], [40, 80]]) {
    const line = waveLine({ done, total });
    assert.match(line, /^🟡 Velká vlna: nasazeno \d+ z \d+, zbytek .+ v dalším okně \(nic nedělejte\)$/u);
    assert.deepEqual(parseWaveLine(line), { done, total, rest: total - done });
    assert.deepEqual(parseWaveLine(line.replace('(nic nedělejte)', '(nic nedělej)')), { done, total, rest: total - done }, 'T232: the line of 0.8.0');
  }
  assert.equal(waveLine({ done: 5, total: 5 }), '');
  assert.equal(parseWaveLine('⚠️ velké nasazení (14 kroků)'), null);
  assert.equal(parseWaveLine(''), null);
  assert.equal(parseWaveLine('🟡 Velká vlna: nasazeno 40 z 90, zbytek 15 kroků v dalším okně (nic nedělej)'), null, 'nesedí součet → neplatné, nic se nezapíše');
});

test('značka: openWave založí issue se štítkem (a štítek), druhé okno jen komentuje; closeWave ji zavře, bez značky nic nedělá', async () => {
  const { gh, issues, log } = fakeGh();
  assert.equal(await findWave(gh), null);
  assert.equal(await closeWave(gh, { runUrl: 'https://x/run/1' }), null, 'žádná značka → nic se nezavírá');
  const n = await openWave(gh, { done: 40, total: 80, runUrl: 'https://x/run/1' });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].title, WAVE_TITLE);
  const { body } = log.find(([m, p]) => m === 'POST' && p === '/issues')[2];
  assert.equal(body.match(/nedělej|nemus[ií]/gu).length, 1, 'T246: one piece of advice in the whole message');
  assert.ok(parseWaveLine(body.split('\n')[0]), 'the first line stays readable for the other job');
  assert.deepEqual(issues[0].labels, [{ name: WAVE_LABEL }]);
  assert.ok(log.some(([m, p]) => m === 'POST' && p === '/labels'));
  assert.equal(await openWave(gh, { done: 80, total: 81, runUrl: 'https://x/run/2' }), n, 'další okno téže vlny nezaloží druhou značku');
  assert.equal(issues.length, 1);
  assert.equal((await findWave(gh)).number, n);
  assert.equal(await closeWave(gh, { runUrl: 'https://x/run/3' }), n);
  assert.equal(issues[0].state, 'closed');
  assert.equal(await findWave(gh), null);
});

test('značka: PR se štítkem velka-vlna ani issue bez štítku značkou nejsou', async () => {
  const { gh } = fakeGh([
    { number: 1, state: 'open', labels: [{ name: WAVE_LABEL }], pull_request: {} },
    { number: 2, state: 'open', labels: [{ name: 'bug' }] },
  ]);
  assert.equal(await findWave(gh), null);
});

test('waveActions: řádek vlny jen u ostrého zeleného okna, chyba značky vždy, cizí varování nic', () => {
  const warning = waveLine({ done: 40, total: 80 });
  assert.deepEqual(waveActions({ warning, conclusion: 'success' }), [warning]);
  assert.deepEqual(waveActions({ warning, conclusion: 'failure' }), []);
  assert.deepEqual(waveActions({ warning, conclusion: 'success', dryRun: true }), []);
  assert.deepEqual(waveActions({ warning: '⚠️ jiné', conclusion: 'success' }), []);
  assert.match(waveActions({ markerError: 'HTTP 403' })[0], /Značku velké vlny se nepodařilo zapsat/);
});

// ── hosting ──
test('web: funkce neprošly → přeskočen; hotfix web nerozhoduje; první okno bez historie = nasadit', () => {
  assert.equal(decideHosting({ hosting: WEB, origin: 'window', dryRun: false, conclusion: 'failure' }).action, 'skip');
  assert.equal(decideHosting({ hosting: WEB, origin: 'hotfix', dryRun: false, conclusion: 'success' }).action, 'skip');
  assert.match(decideHosting({ hosting: WEB, origin: 'window', dryRun: false, conclusion: 'success', lastRun: null }).status, /zatím nenasazen z okna/);
});

test('compare vrátil ≥ 300 souborů (GitHub ořezává) → bráno jako změna, ne „beze změny“', () => {
  const many = Array.from({ length: COMPARE_FILES_LIMIT }, (_, i) => `src/f${i}.ts`);
  const d = decideHosting({ hosting: WEB, origin: 'window', conclusion: 'success', dryRun: true, lastRun: { head_sha: 'a' }, changedFiles: many });
  assert.equal(d.action, 'dry');
  assert.match(d.status, /rozdíl ≥ 300 souborů/);
});

test('lastSuccessfulRun: běh „Admin + web hosting — deploy“ platí pro oba, dry-run a cizí název ne', () => {
  const runs = [
    { conclusion: 'success', display_title: 'Site hosting — dry-run', head_sha: 'a' },
    { conclusion: 'failure', display_title: 'Site hosting — deploy', head_sha: 'b' },
    { conclusion: 'success', display_title: 'App + site hosting — deploy', head_sha: 'c' },
    { conclusion: 'success', display_title: 'App hosting — deploy', head_sha: 'd' },
  ];
  assert.equal(lastSuccessfulRun(runs, WEB.runName).head_sha, 'c');
  assert.equal(lastSuccessfulRun(runs, ADMIN.runName).head_sha, 'c');
  assert.equal(lastSuccessfulRun(runs.slice(3), WEB.runName), null);
  assert.equal(lastSuccessfulRun(runs, 'App hosting — deploy').head_sha, 'd', 'řetězec (starší tvar konfigurace) funguje dál');
});

test('combineHostingDispatches: admin + web = JEDEN dispatch sites=admin,web (pořadí z konfigurace); skip/dry se nesčítá', () => {
  const lastRun = { head_sha: 'abc' };
  const base = { origin: 'window', conclusion: 'success', dryRun: false, lastRun, changedFiles: ['firebase.json'] };
  const both = [decideHosting({ ...base, hosting: WEB }), decideHosting({ ...base, hosting: ADMIN })];
  assert.deepEqual(combineHostingDispatches(both, ORDER), [{ workflow: 'deploy-hosting.yml', ids: ['app', 'site'], inputs: { mode: 'deploy', sites: 'app,site', origin: 'window' } }]);
  const onlyWeb = [decideHosting({ ...base, hosting: ADMIN, changedFiles: ['site/a'] }), decideHosting({ ...base, hosting: WEB, changedFiles: ['site/a'] })];
  assert.deepEqual(combineHostingDispatches(onlyWeb, ORDER).map((d) => d.inputs.sites), ['site']);
  const held = both.map((d) => holdForQueue(d, [{ id: 7, status: 'queued', html_url: 'u' }]));
  assert.deepEqual(combineHostingDispatches(held, ORDER), [], 'čekající běh ve frontě → nic');
});

test('#1774 combineHostingDispatches: SHA nasazení jde do vstupu `sha`; bez SHA nebo s neplatnou = dnešní vstupy (bez `sha`)', () => {
  const base = { origin: 'window', conclusion: 'success', dryRun: false, lastRun: { head_sha: 'abc' }, changedFiles: ['firebase.json'] };
  const both = [decideHosting({ ...base, hosting: ADMIN }), decideHosting({ ...base, hosting: WEB })];
  assert.deepEqual(combineHostingDispatches(both, ORDER, SHA40)[0].inputs, { mode: 'deploy', sites: 'app,site', origin: 'window', sha: SHA40 });
  for (const bad of [null, undefined, '', 'main', 'refs/pull/1/head', SHA40.slice(1), SHA40.toUpperCase(), `${SHA40}\n`]) {
    assert.ok(!('sha' in combineHostingDispatches(both, ORDER, bad)[0].inputs), String(bad));
  }
});

test('#1774 lastSuccessfulRun / deployedSha: běh s příponou „ @ <sha>“ se počítá a základ porovnání je SHA z názvu, ne head_sha', () => {
  const pinned = { conclusion: 'success', display_title: `App + site hosting — deploy @ ${SHA40}`, head_sha: 'f'.repeat(40) };
  const runs = [{ conclusion: 'success', display_title: `Site hosting — dry-run @ ${SHA40}`, head_sha: 'x' }, pinned];
  assert.equal(lastSuccessfulRun(runs, WEB.runName), pinned);
  assert.equal(lastSuccessfulRun(runs, ADMIN.runName), pinned);
  assert.equal(deployedSha(pinned), SHA40);
  assert.equal(deployedSha({ display_title: 'App hosting — deploy', head_sha: 'old' }), 'old', 'ruční běh bez sha = head_sha (dnešní chování)');
  assert.equal(deployedSha({ display_title: 'App hosting — deploy @ main', head_sha: 'old' }), 'old');
  assert.equal(deployedSha(null), null);
});

test('hostingMessage: web se smoke ✅ / ❌, přeskočený smoke se nepíše', () => {
  assert.equal(hostingMessage({ id: 'site', origin: 'window', mode: 'deploy', result: 'success', smoke: 'success' }), '✅ Hosting site nasazen (okno) · smoke ✅');
  assert.match(hostingMessage({ id: 'app,site', origin: 'window', mode: 'deploy', result: 'success', smoke: 'failure' }), /^🔴 Hosting app,site nasazen, ale smoke selhal .* → otevřete appku, jestli funguje, a nechte to opravit/);
  assert.equal(hostingMessage({ id: 'app', origin: 'window', mode: 'deploy', result: 'success' }), '✅ Hosting app nasazen (okno)');
});

test('hosting-notify.mjs: SITES a SMOKE_RESULT z workflow', async () => {
  const run = (env) => runCli(hostingNotify, { env: { ORIGIN: 'window', MODE: 'deploy', RESULT: 'success', ...env } });
  const r = await run({ SITES: 'app,site', SMOKE_RESULT: 'failure' });
  assert.equal(r.code, 0);
  assert.match(r.sent[0].text, /🔴 Hosting app,site nasazen, ale smoke selhal/);
  assert.match((await run({ SITES: 'evil;rm', SMOKE_RESULT: 'success' })).sent[0].text, /^✅ Hosting hosting nasazen/, 'neznámá hodnota → obecné „hosting“');
  const manual = await run({ ORIGIN: 'manual', SITES: 'app' });
  assert.deepEqual([manual.code, manual.sent], [0, []]);
  assert.equal((await run({ ORIGIN: 'zzz' })).code, 1);
});

// ── port-owned data checks ──
test('hostingTargets: bez dat = [], platná položka se zkopíruje, neplatná = chyba (fail closed)', () => {
  assert.deepEqual(hostingTargets({}), []);
  const t = hostingTargets({ hosting: HOSTING });
  assert.deepEqual(t.map((h) => h.id), ORDER);
  assert.notEqual(t[0].paths, HOSTING[0].paths);
  const bad = (patch) => assert.throws(() => hostingTargets({ hosting: [{ ...HOSTING[0], ...patch }] }), /hosting\[0\]/, JSON.stringify(patch));
  bad({ id: 'Bad Id' }); bad({ paths: [] }); bad({ paths: ['/abs'] }); bad({ paths: ['../x'] }); bad({ workflow: '../x.yml' }); bad({ runName: [] });
  bad({ inputs: { sites: 'x' } }); bad({ inputs: { origin: 'x' } }); bad({ inputs: { sha: 'x' } }); bad({ smoke: ['http://x.example/'] });
  assert.throws(() => hostingTargets({ hosting: [HOSTING[0], HOSTING[0]] }), /unique/);
  assert.throws(() => hostingTargets({ hosting: 'x' }), /array/);
});

test('afterNames: výchozí = bez sondy a master-health; platná data; neplatná = ok:false (fail closed)', () => {
  assert.deepEqual(afterNames({}), { ok: true, names: { probeWorkflow: null, afterMergeWorkflows: ['teamwain-master-health.yml'] } });
  assert.deepEqual(afterNames({ names: { probeWorkflow: 'probe.yml', afterMergeWorkflows: ['a.yml', 'b.yaml'] } }).names, { probeWorkflow: 'probe.yml', afterMergeWorkflows: ['a.yml', 'b.yaml'] });
  for (const names of [null, [], { probeWorkflow: '../x' }, { probeWorkflow: 5 }, { afterMergeWorkflows: 'a.yml' }, { afterMergeWorkflows: ['../a.yml'] }, { deployFunctionsWorkflow: '../a.yml' }]) assert.equal(afterNames({ names }).ok, false, JSON.stringify(names));
});

test('kontrakt deploy: nové funkce (manualActions, driftAction, runRulesDry) probe hlídá', async () => {
  await probeDeployAdapter(deployNone);
  await assert.rejects(probeDeployAdapter({ ...deployNone, manualActions: () => 'x' }), /manualActions/);
  await assert.rejects(probeDeployAdapter({ ...deployNone, driftAction: () => ({}) }), /driftAction/);
  await assert.rejects(probeDeployAdapter({ ...deployNone, runRulesDry: async () => null }), /runRulesDry/);
});
