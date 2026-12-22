// Parity port of upstream scripts/ops/__tests__/pulse.test.mjs @ 8de3c40 (HLIDAC-TOKU-2A, #1542): the pulse log (append, concurrency, rotation), evaluate for every automaton, the probe with a fake API.
// Test titles are the upstream ones; Czech reason texts became English (the journal vocabulary `ok|pozde|mrtvy|neznamy`, `ceka`, `chyba`, `preskoceno:*` is unchanged). No network, no systemd.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { appendPulse, withLock, evaluate, evaluateOne, onlyNew, readPulse, sanitizePulse, summarize, summaryLine } from '../pulse.mjs';
import { RHYTHMS } from '../pulse-rhythms.mjs';
import { captainPulses, routinePulses, showArgs, showTs, systemdPulses, tapPulses, windowPulses } from '../pulse-collect.mjs';
import { apiClient, probe, validatePaths } from '../pulse-probe.mjs';
import { pulseSettings, pulseValues, systemdUnits } from '../pulse-config.mjs';
import { projectConfig } from './timer-helper.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';

const run = promisify(execFile);
const LIB = pathToFileURL(fileURLToPath(new URL('../pulse.mjs', import.meta.url))).href;
// Wednesday 18 Nov 2026 14:05 Prague (13:05 UTC) — inside the active hours of the window.
const NOW = new Date('2026-11-18T13:05:00Z');
const min = (m) => new Date(NOW.getTime() + m * 60_000).toISOString();
const ev = (automat, m, vysledek = 'ok', duvod) => ({ ts: min(m), automat, vysledek, ...(duvod ? { duvod } : {}) });
const tmp = () => mkdtempSync(join(tmpdir(), 'pulse-'));
const stavOf = (automat, evs, ctx = {}, now = NOW) => evaluateOne(automat, RHYTHMS[automat], evs, now, { timezone: 'Europe/Prague', ...ctx });
const SETTINGS = { timezone: 'Europe/Prague', slotMinute: 30, windowHours: [7, 8, 10, 12, 14, 16, 18, 20] };

describe('deník pulsů', () => {
  test('append + read, sanitizace (text z API ani jiná pole neprojdou)', () => {
    const d = tmp(); const f = join(d, 'events.jsonl');
    appendPulse(f, [ev('okno', -5), { ...ev('okno', -4), token: 'ghp_x' }, { ts: min(-3), automat: 'Okno; rm', vysledek: 'ok' }, { ...ev('okno', -2), vysledek: 'cokoli' }], { now: NOW });
    const got = readPulse(f);
    assert.equal(got.length, 2);
    assert.deepEqual(Object.keys(got[1]), ['ts', 'automat', 'vysledek']);
    assert.equal(sanitizePulse({ ...ev('okno', 0), duvod: 'a\nb'.repeat(100) }).duvod.length, 120);
    rmSync(d, { recursive: true });
  });

  test('rotace 14 dní: staré řádky zmizí, nové zůstanou', () => {
    const d = tmp(); const f = join(d, 'events.jsonl');
    appendPulse(f, [ev('okno', -15 * 1440), ev('okno', -13 * 1440)], { now: new Date(NOW.getTime() - 20 * 86_400_000) });
    appendPulse(f, ev('okno', 0), { now: NOW });
    assert.deepEqual(readPulse(f).map((e) => e.ts), [min(-13 * 1440), min(0)]);
    rmSync(d, { recursive: true });
  });

  test('souběžný append ze 2 procesů neztratí ani nerozbije řádek (i s rotací)', async () => {
    const d = tmp(); const f = join(d, 'events.jsonl');
    appendPulse(f, ev('okno', -20 * 1440), { now: new Date(NOW.getTime() - 30 * 86_400_000) }); // an old line → a rotation during the race
    // POUCENI(#1637): the race test must not measure the speed of the machine — a small load (40 writes per process); the result = no lost line, not time.
    const N = 40;
    const script = `import { appendPulse } from ${JSON.stringify(LIB)};
      const [f, who] = process.argv.slice(1);
      for (let i = 0; i < ${N}; i++) appendPulse(f, { ts: new Date(Date.UTC(2026, 10, 18, 12, 0, i % 60, i)).toISOString(), automat: 'p-' + who, vysledek: 'ok', duvod: String(i) }, { now: new Date('2026-11-18T13:05:00Z') });`;
    await Promise.all(['a', 'b'].map((w) => run(process.execPath, ['--input-type=module', '-e', script, f, w])));
    const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
    assert.equal(lines.length, 80, 'každý proces 40 řádků, starý řádek odrotován');
    for (const l of lines) assert.ok(sanitizePulse(JSON.parse(l)));
    assert.equal(lines.filter((l) => l.includes('"p-a"')).length, 40);
    rmSync(d, { recursive: true });
  });

  test('zámek: držený zámek → timeout s hláškou (malý timeoutMs), stale zámek se smaže', () => {
    const d = tmp(); const f = join(d, 'events.jsonl');
    writeFileSync(`${f}.lock`, '');
    assert.throws(() => withLock(f, () => 1, { timeoutMs: 50 }), /was not released within 50 ms/);
    assert.equal(withLock(f, () => 'ok', { timeoutMs: 50, staleMs: -1 }), 'ok');
    rmSync(d, { recursive: true });
  });

  test('onlyNew: tentýž běh z dalšího průchodu sondy se nezdvojí', () => {
    assert.equal(onlyNew([ev('okno', -5)], [ev('okno', -5), ev('okno', -5), ev('okno', -5, 'chyba')]).length, 1);
  });
});

describe('evaluate — každý automat z tabulky (návrh oddíl 3)', () => {
  const timed = [
    ['dispecer-tick', 10, 25, 40], ['bot-poll', 1, 4, 6], ['dispatch-update', 10, 25, 40], ['kapitan-udalost', 5, 20, 30],
    ['ctl-runner', 5, 25, 35], ['heartbeat', 2, 12, 20], ['stav-1210', 10, 40, 50], ['nocni-smena', 60, 26 * 60, 49 * 60],
  ];
  for (const [a, ok, late, dead] of timed) {
    test(`${a}: ok / pozde / mrtvy podle stáří`, () => {
      assert.equal(stavOf(a, [ev(a, -ok)]).stav, 'ok');
      assert.equal(stavOf(a, [ev(a, -late)]).stav, 'pozde');
      assert.equal(stavOf(a, [ev(a, -dead)]).stav, 'mrtvy');
    });
  }

  test('kapitán hodinový: dokončený slot před 40 min ok, 66 pozdě, 75 + ready PR mrtvý, 75 bez ready ok', () => {
    assert.equal(stavOf('kapitan-hodinovy', [ev('kapitan-hodinovy', -40)], { readyPrs: 2 }).stav, 'ok');
    assert.equal(stavOf('kapitan-hodinovy', [ev('kapitan-hodinovy', -66)], { readyPrs: 2 }).stav, 'pozde');
    const dead = stavOf('kapitan-hodinovy', [ev('kapitan-hodinovy', -75)], { readyPrs: 2 });
    assert.equal(dead.stav, 'mrtvy');
    assert.match(dead.duvod, /75 min.*2 ready PR/);
    assert.equal(stavOf('kapitan-hodinovy', [ev('kapitan-hodinovy', -75)], { readyPrs: 0 }).stav, 'ok');
  });

  test('kapitán hodinový: přeskočení 2× za sebou = mrtvy s důvodem; 1× = pozde', () => {
    const one = [ev('kapitan-hodinovy', -95), ev('kapitan-hodinovy', -35, 'preskoceno:okno-bezi', 'slot skipped, the window was running')];
    assert.equal(stavOf('kapitan-hodinovy', one, { readyPrs: 1 }).stav, 'pozde');
    const two = [...one, ev('kapitan-hodinovy', -5, 'preskoceno:okno-bezi', 'slot skipped, the window was running')];
    const r = stavOf('kapitan-hodinovy', two, { readyPrs: 1 });
    assert.equal(r.stav, 'mrtvy');
    assert.match(r.duvod, /skipped 2× in a row \(slot skipped, the window was running\)/);
  });

  test('okno: slot bez běhu = mrtvy; mimo 07–21 h stáří nevadí', () => {
    assert.equal(stavOf('okno', [ev('okno', -65)]).stav, 'ok');
    assert.equal(stavOf('okno', [ev('okno', -65), ev('okno', -5, 'chyba', 'window slot without a run within 15 min')]).stav, 'mrtvy');
    assert.equal(stavOf('okno', [ev('okno', -130)]).stav, 'ok', 'slot 14:00 has a tolerance up to 14:15');
    assert.equal(stavOf('okno', [ev('okno', -145)]).stav, 'pozde');
    assert.equal(stavOf('okno', [ev('okno', -155)]).stav, 'mrtvy');
    const morning = new Date('2026-11-18T06:30:00Z'); // 07:30 Prague, the last slot 20:00 yesterday
    assert.equal(stavOf('okno', [{ ts: '2026-11-17T19:00:00.000Z', automat: 'okno', vysledek: 'ok' }], {}, morning).stav, 'ok');
    const night = new Date('2026-11-18T23:00:00Z'); // 00:00 Prague
    assert.equal(stavOf('okno', [{ ts: '2026-11-18T19:00:00.000Z', automat: 'okno', vysledek: 'ok' }], {}, night).stav, 'ok');
  });

  test('klepnutí B: chybějící potvrzení do 5 min = mrtvy; čeká 3 min = ok; potvrzeno = ok', () => {
    assert.equal(stavOf('klepnuti-b', [ev('klepnuti-b', -3, 'ceka')]).stav, 'ok');
    const r = stavOf('klepnuti-b', [ev('klepnuti-b', -6, 'ceka')]);
    assert.equal(r.stav, 'mrtvy');
    assert.match(r.duvod, /without confirmation within 5 min/);
    assert.equal(stavOf('klepnuti-b', [ev('klepnuti-b', -6, 'chyba', 'the confirmation of the tap was not delivered')]).stav, 'mrtvy');
    assert.equal(stavOf('klepnuti-b', [ev('klepnuti-b', -600)]).stav, 'ok', 'event driven: the age does not matter');
  });

  test('routines: fire bez stopy > 60 min = mrtvy, neprevzato = mrtvy, uspech = ok', () => {
    assert.equal(stavOf('routines', [ev('routines', -61, 'ceka')]).stav, 'mrtvy');
    assert.equal(stavOf('routines', [ev('routines', -30, 'ceka')]).stav, 'ok');
    assert.equal(stavOf('routines', [ev('routines', -5, 'chyba', 'implementator neprevzato')]).stav, 'mrtvy');
    assert.equal(stavOf('routines', [ev('routines', -5, 'chyba'), ev('routines', -1)]).stav, 'ok');
  });

  test('prázdný deník = neznamy pro všechny (ne mrtvy)', () => {
    const r = evaluate(RHYTHMS, [], NOW, { readyPrs: 3 });
    assert.equal(r.length, Object.keys(RHYTHMS).length);
    assert.ok(r.every((x) => x.stav === 'neznamy'));
  });

  test('souhrn a řádek „Hlídač (stín)“ ukáže nejhorší', () => {
    const r = evaluate(RHYTHMS, [ev('dispecer-tick', -5), ev('okno', -5, 'chyba', 'window slot without a run within 15 min')], NOW);
    const s = summarize(r);
    assert.equal(s.count.mrtvy, 1);
    assert.equal(s.nejhorsi.automat, 'okno');
    assert.match(summaryLine(s), /^Pulse \(shadow\): 1 ok, 0 late, 1 dead, \d+ unknown — okno mrtvy: window slot without a run/);
  });
});

describe('sběr sondy (bez sítě)', () => {
  const runAt = (m, extra = {}) => ({ id: 1000 + m + 10_000, created_at: min(m), updated_at: min(m + 3), status: 'completed', conclusion: 'success', ...extra });

  test('kapitán: slot s během = ok, bez běhu za běžícího okna = preskoceno:okno-bezi, podnět v :40 se za :30 nepočítá', () => {
    // NOW 14:05 Prague → slots 13:30 (-35), 12:30 (-95), 11:30 (-155) …
    const cap = [runAt(-95), runAt(-25)]; // -25 = 13:40 (the event), not the slot 13:30
    const win = [runAt(-65, { updated_at: min(-20) })]; // the window 13:00–13:45
    const p = captainPulses(cap, win, NOW, SETTINGS);
    assert.deepEqual(p.filter((x) => x.ts === min(-35)).map((x) => x.vysledek), ['preskoceno:okno-bezi']);
    assert.ok(p.some((x) => x.vysledek === 'ok' && x.ts === min(-92)));
  });

  test('okno: chybějící slot 12:00 = chyba, 07:00 bez běhu se nehlásí', () => {
    const p = windowPulses([], NOW, SETTINGS);
    assert.ok(p.some((x) => x.vysledek === 'chyba' && x.ts === min(-125)));
    assert.ok(!p.some((x) => new Date(x.ts).getUTCHours() === 6), '07:00 Prague = 06:00 UTC');
  });

  test('klepnutí: anotace Notification = chyba, bez anotace = ok, běžící = ceka', async () => {
    const job = (p) => ({ jobs: [{ id: p.includes('/11001/') ? 7 : 8, name: 'Verify and write the tap' }] });
    const api = { get: async (p) => (p.includes('/jobs') ? job(p) : p.includes('/7/') ? [{ message: 'Notification unreachable: fetch failed' }] : []) };
    const runs = [{ id: 11001, created_at: min(-30), updated_at: min(-28), status: 'completed', conclusion: 'success' }, { id: 11002, created_at: min(-20), updated_at: min(-18), status: 'completed', conclusion: 'success' }, { id: 11003, created_at: min(-2), updated_at: min(-1), status: 'in_progress', conclusion: null }];
    assert.deepEqual((await tapPulses(api, runs, NOW)).map((x) => x.vysledek), ['chyba', 'ok', 'ceka']);
  });

  test('routines z knihy, systemd z `systemctl show` (falešný)', () => {
    const r = routinePulses([{ mode: 'live', druh: 'implementator', ts: min(-90), vysledek: 'ceka' }, { mode: 'shadow', druh: 'recenzent', ts: min(-5), vysledek: 'stin' }, { mode: 'live', druh: 'stitek', ts: min(-5), vysledek: 'uspech' }], NOW);
    assert.deepEqual(r.map((x) => x.vysledek), ['ceka']);
    const show = (unit) => (unit.endsWith('.timer') ? { ActiveState: unit.startsWith('teamwain-dispatch-update') ? 'inactive' : 'active', LastTriggerUSec: `@${Math.floor(NOW.getTime() / 1000) - 120}` } : { Result: unit.startsWith('teamwain-release') ? 'exit-code' : 'success', ActiveState: 'inactive' });
    const units = systemdUnits(projectConfig({ pulse: {} }), pulseValues(projectConfig({ pulse: {} })));
    const s = systemdPulses(NOW, units, (u, props) => (u.endsWith('-ctl-runner.service') ? { ActiveState: 'active' } : show(u, props)));
    const by = Object.fromEntries(s.map((x) => [x.automat, x.vysledek]));
    assert.deepEqual(by, { 'dispecer-tick': 'ok', 'bot-poll': 'ok', 'dispatch-update': 'chyba', 'kapitan-udalost': 'chyba', 'ctl-runner': 'ok' });
  });

  test('systemd 249: bez --timestamp=unix, výchozí formát utc → epocha', () => {
    assert.ok(!showArgs('x.timer', ['A']).includes('--timestamp=unix'));
    assert.equal(showTs('Sat 2026-11-21 09:50:00 UTC').getTime(), Date.UTC(2026, 10, 21, 9, 50, 0));
    assert.equal(showTs('@1763718600').getTime(), 1763718600000);
    assert.equal(showTs('n/a'), null);
  });

  test('anotace: 403 → nezjištěno (oprávnění), bez výjimky; jiná chyba se propíše', async () => {
    const mk = (fail) => ({ get: async (p) => { if (p.includes('/jobs')) return { jobs: [{ id: 7, name: 'Verify and write the tap' }] }; throw new Error(fail); } });
    const runs = [{ id: 1, created_at: min(-30), updated_at: min(-28), status: 'completed', conclusion: 'success' }];
    const p = await tapPulses(mk('GET /check-runs/7/annotations → HTTP 403'), runs, NOW);
    assert.equal(p[0].vysledek, 'ok');
    assert.match(p[0].duvod, /permission/);
    await assert.rejects(tapPulses(mk('GET /x → HTTP 500'), runs, NOW));
  });

  test('API: jen GET, strop volání, token jen v hlavičce', async () => {
    const seen = [];
    const api = apiClient({ token: 'tok_abcdefghijklmnopqrst', repo: 'o/r', maxCalls: 2, fetchImpl: async (url, o) => { seen.push([o.method, url, o.headers.Authorization]); return { ok: true, json: async () => ({}) }; } });
    await api.get('/a'); await api.get('/b');
    await assert.rejects(api.get('/c'), /cap of 2/);
    assert.ok(seen.every(([m, u]) => m === 'GET' && !u.includes('tok_')));
  });

  test('validatePulse: zápis jen pod /var/lib/pm-pulse, strop API ≤ 60', () => {
    const ok = { stateDir: '/var/lib/teamwain-pulse', paths: { events: '/var/lib/teamwain-pulse/events.jsonl', report: '/var/lib/teamwain-pulse/report.json' } };
    assert.equal(validatePaths(ok), ok);
    assert.throws(() => validatePaths({ ...ok, paths: { ...ok.paths, report: '/etc/x.json' } }));
    assert.throws(() => validatePaths({ ...ok, paths: { ...ok.paths, events: '/var/lib/teamwain-pulse/../x' } }));
    assert.throws(() => pulseValues(projectConfig({ pulse: { maxApiCalls: 61 } })) && projectConfig({ pulse: { maxApiCalls: 61 } }), /maxApiCalls/); // the cap 1–60 is in the schema
  });

  test('probe end-to-end s falešným GitHubem: report.json, strop API, druhý běh nic nezdvojí', async () => {
    const d = tmp();
    const pulse = { ...pulseValues(projectConfig({ pulse: {} })), stateDir: d, paths: { events: join(d, 'events.jsonl'), report: join(d, 'report.json') } };
    const config = projectConfig({ pulse: {} });
    const settings = pulseSettings(config, trainConfig());
    const units = systemdUnits(config, pulse);
    const ledger = [{ mode: 'live', druh: 'implementator', ts: min(-50), vysledek: 'uspech', vysledekTs: min(-20) }];
    const calls = [];
    const fetchImpl = async (url, o) => {
      calls.push([o.method, url]);
      const body = url.includes('/issues/1210') ? { updated_at: min(-10) } : url.includes('/issues?') ? [{ number: 5, pull_request: {} }, { number: 6 }] : { workflow_runs: url.includes('window') ? [{ id: 1, created_at: min(-125), updated_at: min(-100), status: 'completed', conclusion: 'success' }] : [] };
      return { ok: true, json: async () => body };
    };
    const systemd = () => { throw new Error('no systemd'); };
    await assert.rejects(probe({ pulse: { ...pulse, paths: { ...pulse.paths, report: '/etc/x.json' } }, settings, units, ledger, now: NOW, fetchImpl, systemd }), /must lie directly in/, 'a path outside the state directory is refused before anything is written');
    assert.equal(calls.length, 0);
    const r = await probe({ pulse, settings, units, stateIssue: 1210, ledger, now: NOW, fetchImpl, systemd });
    assert.equal(r.shadow, true);
    assert.equal(r.readyPrs, 1);
    assert.ok(r.apiCalls <= 60 && calls.every(([m]) => m === 'GET'));
    assert.deepEqual(JSON.parse(readFileSync(pulse.paths.report, 'utf8')).count, r.count);
    const st = Object.fromEntries(r.automaty.map((x) => [x.automat, x.stav]));
    assert.equal(st['stav-1210'], 'ok');
    assert.equal(st.routines, 'ok');
    assert.equal(st['kapitan-hodinovy'], 'mrtvy', 'the captain slots without runs 2× in a row');
    assert.equal(st.heartbeat, 'neznamy');
    const n = readPulse(pulse.paths.events).length;
    const r2 = await probe({ pulse, settings, units, stateIssue: 1210, ledger, now: NOW, fetchImpl, systemd });
    assert.equal(r2.noveZaznamy, 0);
    assert.equal(readPulse(pulse.paths.events).length, n);
    rmSync(d, { recursive: true });
  });
});
