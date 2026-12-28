// Ported from <upstream> scripts/security/__tests__/endpoint-probe-limits.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// SEC-PROBE-2 (#758): limity zkoušky endpointů — souběh 3, celkový rozpočet, série timeoutů na hostu, průběžný výpis, timeout skenu, ukončení procesu.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runPlan, probeOne, progressLine, loadScan, exitAfterFlush, blindness, verdict, toMarkdown, RETRY_TIMEOUT_MS, CONCURRENCY, HOST_TIMEOUT_STREAK, SERIES_RETRY_PAUSE_MS, JOB_TIMEOUT_MS, SCAN_TIMEOUT_MS, NOTIFY_MAX_MS, RESERVE_MS, PROBE_BUDGET_MS, EXIT_GRACE_MS } from '../endpoint-probe.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const PROBE_MODULE = pathToFileURL(join(HERE, '../endpoint-probe.mjs')).href;
const fnUrl = (n) => `https://fn.example.test/${n}`;
const res = (status, body) => ({ status, text: async () => JSON.stringify(body ?? {}) });
const abortErr = () => Object.assign(new Error('abort'), { name: 'AbortError' });
const noSleep = async () => {};

describe('souběh', () => {
  const plan = Array.from({ length: 20 }, (_, i) => ({ name: `f${i}`, mode: i % 2 ? 'http' : 'callable', url: fnUrl(`f${i}`) }));
  // Odpověď závisí na jménu a dokončuje se v obráceném pořadí (pozdější požadavky dřív), aby se pořadí dokončení lišilo od pořadí plánu.
  const mkFetch = (stats) => async (url) => {
    stats.inFlight += 1; stats.max = Math.max(stats.max, stats.inFlight);
    const n = Number(url.split('/').pop().slice(1));
    await new Promise((r) => setTimeout(r, (20 - n) % 5 + 1));
    stats.inFlight -= 1;
    return n % 7 === 0 ? res(200) : res(401, { error: { status: 'UNAUTHENTICATED' } });
  };

  test('nejvýš 3 požadavky najednou (a opravdu 3) a výsledky identické se sekvenčním během, v pořadí plánu', async () => {
    const par = { inFlight: 0, max: 0 };
    const seq = { inFlight: 0, max: 0 };
    const a = await runPlan(plan, { fetchImpl: mkFetch(par), sleep: noSleep });
    const b = await runPlan(plan, { fetchImpl: mkFetch(seq), sleep: noSleep, concurrency: 1 });
    assert.equal(CONCURRENCY, 3);
    assert.equal(par.max, 3);
    assert.equal(seq.max, 1);
    assert.deepEqual(a.results, b.results);
    assert.deepEqual(a.results.map((r) => r.name), plan.map((p) => p.name));
    assert.equal(a.abort, null);
  });

  test('starty od sebe oddělí pauza (300 ms) i při souběhu; skip pauzu nespotřebuje', async () => {
    const sleeps = [];
    await runPlan([{ name: 'a', mode: 'callable', url: fnUrl('a') }, { name: 's', mode: 'skip', reason: 'x' }, { name: 'b', mode: 'http', url: fnUrl('b') }],
      { fetchImpl: async () => res(401), sleep: async (ms) => { sleeps.push(ms); } });
    assert.deepEqual(sleeps, [300]);
  });
});

describe('celkový rozpočet a série timeoutů', () => {
  test('plán 200 visících položek skončí do rozpočtu s abort „budget“ (falešné hodiny); zbytek = žlutá nezkoušeno, blindness je žlutá', async () => {
    let clock = 0;
    // Každý požadavek „visí“ do timeoutu 10 s a posune hodiny; každá položka má jiný host, aby neplatila série timeoutů.
    const fetchImpl = async () => { clock += 10_000; throw abortErr(); };
    const plan = Array.from({ length: 200 }, (_, i) => ({ name: `f${i}`, mode: 'callable', url: `https://h${i}.example.test/f${i}` }));
    const { results, abort } = await runPlan(plan, { fetchImpl, sleep: noSleep, now: () => clock });
    assert.equal(results.length, 200);
    assert.equal(abort.kind, 'budget');
    assert.match(abort.message, /celkový limit/);
    assert.ok(clock <= PROBE_BUDGET_MS + CONCURRENCY * 10_000, `hodiny ${clock} ms nad rozpočtem`);
    const untested = results.filter((r) => /^nezkoušeno \(celkový limit\)$/.test(r.why));
    assert.ok(untested.length > 100);
    assert.ok(results.every((r) => r.level === 'yellow'));
    assert.ok(blindness(results));
  });

  test(`${HOST_TIMEOUT_STREAK} timeoutů po sobě + timeout i po pauze = konec s větou „síť z runneru na <host> neprochází“ (exit 2 pro běh)`, async () => {
    let calls = 0;
    const sleeps = [];
    const fetchImpl = async () => { calls += 1; throw abortErr(); };
    const plan = Array.from({ length: 30 }, (_, i) => ({ name: `f${i}`, mode: 'callable', url: fnUrl(`f${i}`) }));
    const { results, abort } = await runPlan(plan, { fetchImpl, sleep: async (ms) => { sleeps.push(ms); }, concurrency: 1 });
    assert.equal(abort.kind, 'network');
    assert.match(abort.message, /síť z runneru na fn\.example\.test neprochází/);
    assert.equal(calls, HOST_TIMEOUT_STREAK + 1, 'série + jeden opakovaný pokus');
    assert.equal(sleeps.filter((ms) => ms === SERIES_RETRY_PAUSE_MS).length, 1, 'pauza 60 s právě jednou');
    assert.equal(results.filter((r) => /síť na .* neprochází/.test(r.why)).length, 30 - HOST_TIMEOUT_STREAK);
    assert.ok(blindness(results), 'bez odmítnutí zkouška oslepla → exit 2');
  });

  test(`PROVOZ-FIX-1: ${HOST_TIMEOUT_STREAK} timeoutů + úspěch po pauze = běh pokračuje (série 0), pauza jen jednou`, async () => {
    const answers = ['t', 't', 't', 't', 't', 'ok', 't', 't', 't', 't', 'ok', 'ok'];
    let i = 0;
    const sleeps = [];
    const fetchImpl = async () => { if (answers[i++] === 't') throw abortErr(); return res(401, { error: { status: 'UNAUTHENTICATED' } }); };
    const plan = Array.from({ length: 11 }, (_, k) => ({ name: `f${k}`, mode: 'callable', url: fnUrl(`f${k}`) }));
    const { results, abort } = await runPlan(plan, { fetchImpl, sleep: async (ms) => { sleeps.push(ms); }, concurrency: 1 });
    assert.equal(abort, null);
    assert.equal(sleeps.filter((ms) => ms === SERIES_RETRY_PAUSE_MS).length, 1);
    assert.equal(results[4].level, 'ok', 'výsledek opakovaného pokusu nahradí timeout');
    assert.equal(results.length, 11);
    assert.ok(results.every((r) => r.level !== 'yellow' || r.why.includes('timeout')));
  });

  test('druhá série po úspěšném opakování už pauzu nedostane: 5 timeoutů znovu = konec', async () => {
    const answers = ['t', 't', 't', 't', 't', 'ok', 't', 't', 't', 't', 't'];
    let i = 0;
    const fetchImpl = async () => { if (answers[i++] === 't') throw abortErr(); return res(401); };
    const plan = answers.map((_, k) => ({ name: `f${k}`, mode: 'callable', url: fnUrl(`f${k}`) }));
    const { abort } = await runPlan(plan, { fetchImpl, sleep: noSleep, concurrency: 1 });
    assert.equal(abort?.kind, 'network');
  });

  test('pauza se vejde do rozpočtu: po vypršení rozpočtu se opakování nezkouší', async () => {
    let clock = 0;
    let calls = 0;
    const fetchImpl = async () => { calls += 1; throw abortErr(); };
    const plan = Array.from({ length: 10 }, (_, k) => ({ name: `f${k}`, mode: 'callable', url: fnUrl(`f${k}`) }));
    const { abort } = await runPlan(plan, { fetchImpl, sleep: async (ms) => { clock += ms; }, concurrency: 1, now: () => clock, budgetMs: 30_000 });
    assert.equal(abort.kind, 'budget', 'rozpočet vypršel během pauzy → budget, ne network');
    assert.doesNotMatch(abort.message, /i po pauze/);
    assert.equal(calls, HOST_TIMEOUT_STREAK, 'bez opakování — rozpočet už pauzou vypršel');
  });

  test('souběh 3: ostatní workery sérii nezruší, dokud běží pauza a opakování', async () => {
    let n = 0;
    const fetchImpl = async () => { n += 1; if (n <= 7) { await new Promise((r) => setTimeout(r, 2)); throw abortErr(); } return res(401); };
    const plan = Array.from({ length: 12 }, (_, k) => ({ name: `f${k}`, mode: 'callable', url: fnUrl(`f${k}`) }));
    const { abort } = await runPlan(plan, { fetchImpl, sleep: async () => { await new Promise((r) => setTimeout(r, 15)); }, concurrency: 3 });
    assert.equal(abort, null);
  });

  test('úspěšná odpověď sérii timeoutů přeruší; timeouty na různých hostech se nesčítají', async () => {
    const answers = ['t', 't', 't', 't', 'ok', 't', 't', 't', 't', 'ok'];
    let i = 0;
    const fetchImpl = async () => { if (answers[i++] === 't') throw abortErr(); return res(401); };
    const plan = answers.map((_, k) => ({ name: `f${k}`, mode: 'callable', url: fnUrl(`f${k}`) }));
    assert.equal((await runPlan(plan, { fetchImpl, sleep: noSleep, concurrency: 1 })).abort, null);
    const hosts = Array.from({ length: 12 }, (_, k) => ({ name: `g${k}`, mode: 'callable', url: `https://h${k % 3}.example.test/g${k}` }));
    // 12 timeoutů rovnoměrně na 3 hostech = 4 na host, 5 po sobě na stejném hostu nikdy → bez abort (počítá se host zvlášť).
    assert.equal((await runPlan(hosts, { fetchImpl: async () => { throw abortErr(); }, sleep: noSleep, concurrency: 1 })).abort, null);
  });

  test('rozpočet + sken + notify + rezerva se vejdou do timeout-minutes jobu probe v security-probe.yml', () => {
    // the YAML of the probe job arrives with the workflows (#11); until then the budget must at least fit the job limit it is derived from
    assert.ok(PROBE_BUDGET_MS > 0);
    assert.ok(PROBE_BUDGET_MS + SCAN_TIMEOUT_MS + NOTIFY_MAX_MS + RESERVE_MS <= JOB_TIMEOUT_MS);
    assert.equal(JOB_TIMEOUT_MS, 15 * 60_000);
  });
});

describe('SEC-PROBE-3: opakování timeoutů na konci (studený start)', () => {
  // 156 zkoušených, každý 9. na prvním pokusu timeout (17 položek, nikdy 5 po sobě na hostu); `second` = odpověď při opakování.
  const plan = Array.from({ length: 156 }, (_, i) => ({ name: `f${i}`, mode: 'callable', url: fnUrl(`f${i}`) }));
  const cold = new Set(plan.filter((_, i) => i % 9 === 4).map((p) => p.name));
  const mkFetch = (second, log = []) => async (url, init) => {
    const name = url.split('/').pop();
    log.push({ name, init });
    if (!cold.has(name)) return res(401, { error: { status: 'UNAUTHENTICATED' } });
    if (log.filter((l) => l.name === name).length === 1) throw abortErr();
    return second();
  };

  test('(a) 17 timeoutů ze 156, při opakování projdou 401 → exit 0, „opakováno 17, z toho prošlo 17“; +1 požadavek na timeout, stejné tělo bez přihlášení', async () => {
    assert.equal(cold.size, 17);
    const log = [];
    const sleeps = [];
    const run = await runPlan(plan, { fetchImpl: mkFetch(() => res(401, { error: { status: 'UNAUTHENTICATED' } }), log), sleep: async (ms) => { sleeps.push(ms); } });
    assert.deepEqual(run.retry, { count: 17, passed: 17 });
    assert.equal(verdict(run).code, 0, `blind: ${verdict(run).blind}`);
    assert.equal(log.length, 156 + 17);
    assert.ok(log.every((l) => l.init.body === '{"data":{}}' && !('Authorization' in l.init.headers)));
    assert.ok(sleeps.filter((ms) => ms === 300).length >= 156 - 1 + 17, 'každé opakování má odstup 300 ms');
    assert.match(toMarkdown(run.results, run.retry), /^opakováno 17, z toho prošlo 17$/m);
    assert.ok(run.results.filter((r) => cold.has(r.name)).every((r) => r.retried && r.level === 'ok'));
  });

  test('(b) opakování vrátí 200 bez přihlášení → 🔴 a exit 1', async () => {
    const run = await runPlan(plan, { fetchImpl: mkFetch(() => res(200)), sleep: noSleep });
    assert.equal(run.results.filter((r) => r.level === 'red').length, 17);
    assert.deepEqual(run.retry, { count: 17, passed: 0 });
    assert.equal(verdict(run).code, 1);
  });

  test('(c) opakování znovu timeout → zůstane 🟡 „timeout po opakování“ a blindness jako dnes (17/156 > 10 %)', async () => {
    const run = await runPlan(plan, { fetchImpl: mkFetch(() => { throw abortErr(); }), sleep: noSleep });
    const y = run.results.filter((r) => r.level === 'yellow');
    assert.equal(y.length, 17);
    assert.ok(y.every((r) => r.why === `timeout po opakování (${RETRY_TIMEOUT_MS / 1000} s)`));
    assert.equal(RETRY_TIMEOUT_MS, 25_000);
    assert.deepEqual(run.retry, { count: 17, passed: 0 });
    assert.equal(verdict(run).code, 2);
    assert.match(verdict(run).blind, /žlutých 17 z 156/);
  });

  test('(d) rozpočet vyčerpán → zbytek bez opakování, hodiny nepřekročí rozpočet', async () => {
    let clock = 0;
    let calls = 0;
    // Každý pokus „visí“ do svého timeoutu (10 s, při opakování 25 s); různé hosty, aby neplatila série.
    const fetchImpl = async () => { calls += 1; clock += calls <= 5 ? 10_000 : RETRY_TIMEOUT_MS; throw abortErr(); };
    const p5 = Array.from({ length: 5 }, (_, i) => ({ name: `g${i}`, mode: 'callable', url: `https://h${i}.example.test/g${i}` }));
    const run = await runPlan(p5, { fetchImpl, sleep: async (ms) => { clock += ms; }, concurrency: 1, now: () => clock, budgetMs: 105_000 });
    assert.ok(clock <= 105_000, `hodiny ${clock} ms nad rozpočtem`);
    assert.equal(run.retry.count, 2);
    assert.equal(calls, 7);
    assert.equal(run.results.filter((r) => r.retried).length, 2);
    assert.equal(run.results.filter((r) => !r.retried && r.timedOut).length, 3, 'nevešlé zůstanou žluté s původním timeoutem');
  });

  test('(e) jiná žlutá (5xx, 404) se neopakuje; abort „network“ opakování vypne', async () => {
    let calls = 0;
    const run = await runPlan([{ name: 'a', mode: 'http', url: fnUrl('a') }, { name: 'b', mode: 'callable', url: fnUrl('b') }, { name: 'c', mode: 'callable', url: fnUrl('c') }],
      { fetchImpl: async (url) => { calls += 1; return url.endsWith('/a') ? res(503) : url.endsWith('/b') ? res(404) : res(401); }, sleep: noSleep });
    assert.equal(calls, 3);
    assert.deepEqual(run.retry, { count: 0, passed: 0 });
    const net = await runPlan(plan.slice(0, 10), { fetchImpl: async () => { throw abortErr(); }, sleep: noSleep, concurrency: 1 });
    assert.equal(net.abort.kind, 'network');
    assert.deepEqual(net.retry, { count: 0, passed: 0 });
  });
});

describe('průběžný výpis, zavření těla, sken', () => {
  test('průběžný řádek: jméno a status/timeout, nikdy tělo; callback dostane každý nepřeskočený endpoint', async () => {
    assert.equal(progressLine({ level: 'ok', name: 'a', status: 401 }), '✅ a — 401');
    assert.equal(progressLine({ level: 'yellow', name: 'b', status: null, timedOut: true }), '🟡 b — timeout');
    assert.equal(progressLine({ level: 'red', name: 'c', status: 200, why: 'tajné tělo' }), '🔴 c — 200');
    const seen = [];
    await runPlan([{ name: 'a', mode: 'callable', url: fnUrl('a') }, { name: 's', mode: 'skip', reason: 'x' }], { fetchImpl: async () => res(401), sleep: noSleep, onResult: (r) => seen.push(r.name) });
    assert.deepEqual(seen, ['s', 'a']);
  });

  test('probeOne zahodí nepřečtené tělo úspěšné odpovědi (POUCENI #758), i když cancel selže', async () => {
    let cancelled = 0;
    const okGet = async () => ({ status: 200, body: { cancel: async () => { cancelled += 1; } } });
    assert.equal((await probeOne({ name: 'a', mode: 'get', url: fnUrl('a') }, { fetchImpl: okGet })).level, 'ok');
    assert.equal((await probeOne({ name: 'a', mode: 'callable', url: fnUrl('a') }, { fetchImpl: async () => ({ status: 200, body: { cancel: async () => { cancelled += 1; } } }) })).level, 'red');
    assert.equal(cancelled, 2);
    const locked = async () => ({ status: 401, text: async () => '{}', body: { cancel: async () => { throw new TypeError('locked'); } } });
    assert.equal((await probeOne({ name: 'a', mode: 'http', url: fnUrl('a') }, { fetchImpl: locked })).level, 'ok');
  });

  test('sken běží s timeoutem 60 s; překročení = chyba nástroje (ne visící běh)', () => {
    let opts;
    const out = loadScan(undefined, (_cmd, _args, o) => { opts = o; return { status: 0, stdout: '{"endpoints":[],"registry":[]}' }; }, { root: '/tmp/x' });
    assert.equal(SCAN_TIMEOUT_MS, 60_000);
    assert.equal(opts.timeout, SCAN_TIMEOUT_MS);
    assert.deepEqual(out, { endpoints: [], registry: [] });
    assert.throws(() => loadScan(undefined, () => ({ status: null, error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) })), /překročil 60 s/);
  });
});

describe('ukončení procesu', () => {
  const fakeStream = (cb) => ({ write: (_s, done) => cb(done) });

  test('exit až po vyprázdnění stdout i stderr; exitCode se nastaví', () => {
    const calls = { exit: [], pending: [] };
    const proc = { exitCode: undefined, exit: (c) => calls.exit.push(c) };
    exitAfterFlush(2, { proc, stdout: fakeStream((d) => calls.pending.push(d)), stderr: fakeStream((d) => calls.pending.push(d)), graceMs: 60_000 });
    assert.equal(proc.exitCode, 2);
    assert.deepEqual(calls.exit, []);
    calls.pending[0]();
    assert.deepEqual(calls.exit, []);
    calls.pending[1]();
    assert.deepEqual(calls.exit, [2]);
  });

  test('poslední záchrana: když se výstup nevyprázdní, exit vynutí časovač po graceMs', async () => {
    const exits = [];
    exitAfterFlush(1, { proc: { exit: (c) => exits.push(c) }, stdout: fakeStream(() => {}), stderr: fakeStream(() => {}), graceMs: 20 });
    await new Promise((r) => setTimeout(r, 120));
    assert.deepEqual(exits, [1]);
  });

  test('skutečný proces s visícím socketem a ~200 řádky do roury: výstup kompletní, exit kód 2, skončí do pár sekund', () => {
    const script = `
      import net from 'node:net';
      import { exitAfterFlush } from ${JSON.stringify(PROBE_MODULE)};
      const srv = net.createServer((s) => { s.on('error', () => {}); }).listen(0, '127.0.0.1', () => {
        const c = net.connect(srv.address().port, '127.0.0.1'); c.on('error', () => {}); // visící socket drží event loop
        for (let i = 0; i < 200; i++) console.log('řádek ' + i + ' ' + 'x'.repeat(200));
        console.error('konec-stderr');
        exitAfterFlush(2);
      });`;
    const t0 = Date.now();
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 20_000, maxBuffer: 8 * 1024 * 1024 });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout.split('\n').filter((l) => l.startsWith('řádek ')).length, 200);
    assert.match(r.stdout, /řádek 199 /);
    assert.match(r.stderr, /konec-stderr/);
    assert.ok(Date.now() - t0 < EXIT_GRACE_MS + 8000);
  });
});
