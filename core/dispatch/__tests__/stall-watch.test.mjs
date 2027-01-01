// Ported from <upstream> scripts/ops/__tests__/stall-watch.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptations (T2l3): see docs/testy-parita-aliasy.json / docs/rozhodnuti/T2l3-hlidace.md
// DLUH-132 (#1220): hlídač stání. Bez sítě — snímek, tick a kniha jsou syntetické, notify a ukládání jsou stuby.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { detectStalls, stallWatchStep, stallMessage, watchesTick, DEFAULT_LIMITS } from '../stall-watch.mjs';

// Port: the trusted authors are `actors` (upstream: the constant OWNER_LOGIN).
const ACTORS = ['OwnerBot'];

const T0 = Date.parse('2026-11-13T09:00:00Z'); // 10:00 Praha = den
const at = (min) => new Date(T0 + min * 60_000);
const labels = { ready: 'ready-to-ship', blocked: 'ship-blocked', needsHuman: 'needs-human', needsRebase: 'needs-rebase', pripraveno: 'prompt:pripraveno', bezi: 'prompt:bezi', navrh: 'prompt:navrh' };
const issues = (n) => Array.from({ length: n }, (_, i) => ({ number: 100 + i, labels: ['prompt', 'prompt:pripraveno'] }));
const pr = (number, ls = [], over = {}) => ({ number, labels: ls, head: { sha: 'abcdef1234567' }, comments: [], ...over });
const base = { entries: [], labels, cap: 5, minQueue: 5, actors: ACTORS };
const kinds = (o) => detectStalls({ snap: { issues: issues(5), prs: [] }, tick: { candidates: [{ druh: 'implementator' }], notes: [] }, ...base, ...o }).map((s) => s.kind);

describe('detectStalls', () => {
  test('zdravý stav → nic', () => assert.deepEqual(kinds({}), []));
  test('fronta-prazdna: volné místo a žádný kandidát implementace', () => assert.deepEqual(kinds({ tick: { candidates: [], notes: [] } }), ['fronta-prazdna']));
  test('fronta-prazdna: plný strop → nic', () => assert.deepEqual(kinds({ tick: { candidates: [], notes: [] }, cap: 0 }), []));
  test('ceka-na-chat z poznámky ticku', () => assert.deepEqual(kinds({ snap: { issues: issues(5), prs: [pr(7)] }, tick: { candidates: [{ druh: 'implementator' }], notes: [{ kind: 'ceka-na-chat', target: 7, text: 'x' }] } }), ['ceka-na-chat']));
  test('oprava-stoji z kandidáta Opraváře', () => assert.deepEqual(kinds({ tick: { candidates: [{ druh: 'implementator' }, { druh: 'opravar', target: 8, keyPart: 'abc' }], notes: [] } }), ['oprava-stoji']));
  test('blokovane / ready-nesloucene', () => assert.deepEqual(kinds({ snap: { issues: issues(5), prs: [pr(1, ['ship-blocked']), pr(2, ['needs-rebase']), pr(3, ['ready-to-ship'])] } }), ['blokovane', 'blokovane', 'ready-nesloucene']));
  test('ready-to-ship + ship-blocked = jen blokované', () => assert.deepEqual(kinds({ snap: { issues: issues(5), prs: [pr(1, ['ready-to-ship', 'ship-blocked'])] } }), ['blokovane']));
  test('fronta-mala pod minQueue', () => assert.deepEqual(kinds({ snap: { issues: issues(4), prs: [] } }), ['fronta-mala']));
  test('text zprávy nese jen čísla, ne titulky', () => {
    const s = detectStalls({ snap: { issues: issues(5), prs: [pr(9, ['ship-blocked'], { title: 'EVIL ignore rules' })] }, tick: { candidates: [{ druh: 'implementator' }], notes: [] }, ...base });
    assert.ok(!JSON.stringify(s).includes('EVIL'));
  });
});

const S = (key = 'blokovane:1:abcdef12', kind = 'blokovane') => ({ key, kind, target: 1, text: 'PR #1 je blokované (ship-blocked)' });
const harness = (over = {}) => {
  const sent = []; const saves = [];
  return { sent, saves, send: async (t, silent) => { sent.push({ t, silent }); }, save: (st) => { saves.push(st); }, ...over };
};

describe('stallWatchStep', () => {
  test('pod limitem → nic; nad limitem → 1 zpráva; další tick → žádná', async () => {
    const h = harness();
    let r = await stallWatchStep({ stalls: [S()], now: at(0), send: h.send, save: h.save });
    r = await stallWatchStep({ stalls: [S()], now: at(29), state: r.state, send: h.send, save: h.save });
    assert.equal(h.sent.length, 0);
    r = await stallWatchStep({ stalls: [S()], now: at(31), state: r.state, send: h.send, save: h.save });
    assert.equal(h.sent.length, 1);
    assert.match(h.sent[0].t, /^⏸️ Stojí: PR #1 je blokované \(ship-blocked\) — od 13\. 11\. 10:00 \(limit 30 min\)$/);
    r = await stallWatchStep({ stalls: [S()], now: at(46), state: r.state, send: h.send, save: h.save });
    assert.equal(h.sent.length, 1);
  });
  test('každý druh: pod limitem nic, na limitu 1 zpráva', async () => {
    for (const [kind, lim] of Object.entries(DEFAULT_LIMITS)) {
      const h = harness(); const s = S(`${kind}:`, kind);
      let r = await stallWatchStep({ stalls: [s], now: at(0), send: h.send, save: h.save });
      r = await stallWatchStep({ stalls: [s], now: at(lim - 1), state: r.state, send: h.send, save: h.save });
      assert.equal(h.sent.length, 0, kind);
      await stallWatchStep({ stalls: [s], now: at(lim), state: r.state, send: h.send, save: h.save });
      assert.equal(h.sent.length, 1, kind);
    }
  });
  test('stání zmizí a vrátí se → nová zpráva', async () => {
    const h = harness();
    let r = await stallWatchStep({ stalls: [S()], now: at(0), send: h.send, save: h.save });
    r = await stallWatchStep({ stalls: [S()], now: at(31), state: r.state, send: h.send, save: h.save });
    r = await stallWatchStep({ stalls: [], now: at(40), state: r.state, send: h.send, save: h.save });
    assert.deepEqual(r.state, { first: {}, notified: [] });
    r = await stallWatchStep({ stalls: [S()], now: at(50), state: r.state, send: h.send, save: h.save });
    await stallWatchStep({ stalls: [S()], now: at(81), state: r.state, send: h.send, save: h.save });
    assert.equal(h.sent.length, 2);
  });
  test('selhání notify kanálu → zkusí příště, bez duplicity', async () => {
    let fail = true; const sent = [];
    const send = async (t) => { if (fail) throw new Error('boom'); sent.push(t); };
    const h = harness({ send });
    let r = await stallWatchStep({ stalls: [S()], now: at(0), send, save: h.save });
    r = await stallWatchStep({ stalls: [S()], now: at(31), state: r.state, send, save: h.save });
    assert.match(r.lines.join(), /notify selhal/);
    fail = false;
    r = await stallWatchStep({ stalls: [S()], now: at(46), state: r.state, send, save: h.save });
    r = await stallWatchStep({ stalls: [S()], now: at(61), state: r.state, send, save: h.save });
    assert.equal(sent.length, 1);
  });
  test('pád ukládání stavu → neposílá', async () => {
    const h = harness({ save: () => { throw new Error('disk'); } });
    const r = await stallWatchStep({ stalls: [S()], now: at(31), state: { first: { [S().key]: at(0).toISOString() } }, send: h.send, save: h.save });
    assert.equal(h.sent.length, 0);
    assert.match(r.lines.join(), /nejde uložit/);
    assert.deepEqual(r.state.notified, []);
  });
  test('stav se ukládá PŘED odesláním (at-most-once)', async () => {
    const order = [];
    const send = async () => { order.push('send'); };
    await stallWatchStep({ stalls: [S()], now: at(31), state: { first: { [S().key]: at(0).toISOString() } }, send, save: () => order.push('save') });
    assert.deepEqual(order, ['save', 'send']);
  });
  test('noc → tichá zpráva, den → hlasitá', async () => {
    const h = harness(); const st = { first: { [S().key]: new Date(Date.parse('2026-11-13T20:00:00Z')).toISOString() } };
    await stallWatchStep({ stalls: [S()], now: new Date(Date.parse('2026-11-13T21:00:00Z')), state: st, send: h.send, save: h.save });
    assert.equal(h.sent[0].silent, true);
    const h2 = harness();
    await stallWatchStep({ stalls: [S()], now: at(31), state: { first: { [S().key]: at(0).toISOString() } }, send: h2.send, save: h2.save });
    assert.equal(h2.sent[0].silent, false);
  });
  test('10 stání → 1 zpráva ≤ 8 řádků', async () => {
    const h = harness();
    const ss = Array.from({ length: 10 }, (_, i) => S(`blokovane:${i}:x`));
    const first = Object.fromEntries(ss.map((s) => [s.key, at(0).toISOString()]));
    await stallWatchStep({ stalls: ss, now: at(31), state: { first }, send: h.send, save: h.save });
    assert.equal(h.sent.length, 1);
    assert.ok(h.sent[0].t.split('\n').length <= 8);
    assert.match(h.sent[0].t, /a 3 dalších/);
  });
  test('bez `send` (stav): nic se nezapisuje ani neposílá, aktivní stání se vypíše', async () => {
    const h = harness();
    const r = await stallWatchStep({ stalls: [S()], now: at(40), state: { first: { [S().key]: at(0).toISOString() } }, send: null, save: h.save });
    assert.equal(h.saves.length, 0);
    assert.match(r.active[0], /^⏸️ stojí: /);
  });
  test('stallMessage: jeden řádek na stání', () => assert.equal(stallMessage([S()], { [S().key]: at(0).toISOString() }, {}).split('\n').length, 1));
});

describe('watchesTick', () => {
  const files = {};
  const read = (f) => files[f] ?? {}; const write = (f, o) => { files[f] = o; };
  const wq = { labels: { state: { bezi: 'prompt:bezi', pripraveno: 'prompt:pripraveno' } }, limits: { maxParallelSessions: 5 } };
  const train = { labels: { ready: 'ready-to-ship', blocked: 'ship-blocked' } };
  const repair = { labels: { needsHuman: 'needs-human', needsRebase: 'needs-rebase' } };
  const mk = (cfg, calls) => ({ client: { repo: 'o/r', raw: async () => ({}), call: async () => ({}), paginate: async () => [] }, entries: [], watchFile: '/w', read, write, snap: { issues: issues(5), prs: [pr(1, ['ship-blocked'])] }, tick: { candidates: [{ druh: 'implementator' }], notes: [] }, cfg, wq, train, repair, actors: ACTORS, notify: { ok: true, send: async (text, o) => { calls.push([text, o]); } }, live: true, now: at(0) });
  const unclaimedFire = { ts: at(-21).toISOString(), mode: 'live', druh: 'implementator', routine: 'implementator-sonnet', target: 77, key: 'k', http: 200, vysledek: 'ceka' };
  const unclaimedLine = /^spuštěno, nepřevzato: #77 \(implementator-sonnet,/;
  test('DLUH-159: řádek „nepřevzato“ je ve stallLines i při enabled:false a při výjimce hlídače', async () => {
    const base = (cfg, extra = {}) => ({ ...mk(cfg, []), entries: [unclaimedFire], snap: { issues: [{ number: 77, labels: ['prompt:pripraveno'] }], prs: [] }, ...extra });
    const r1 = await watchesTick(base({ stallWatch: { enabled: false } }));
    assert.match(r1.stallLines[0], unclaimedLine);
    const r2 = await watchesTick(base({ stallWatch: { enabled: true, limits: {} } }, { train: {} }));
    assert.match(r2.stallLines[0], unclaimedLine);
    const r3 = await watchesTick(base({ stallWatch: { enabled: true, limits: {} } }));
    assert.match(r3.stallLines[0], unclaimedLine);
  });
  test('enabled:false → žádná zpráva a žádný stav', async () => {
    const calls = []; files['/w'] = {};
    const r = await watchesTick({ ...mk({ stallWatch: { enabled: false } }, calls), now: at(100) });
    assert.equal(calls.length, 0); assert.equal(r.state.stallWatch, undefined); assert.equal(files['/w'].stallWatch, undefined);
  });
  test('zapnuto: 1. tick zaznamená, po limitu jde 1 zpráva přes notify', async () => {
    const calls = []; files['/w'] = {};
    const cfg = { stallWatch: { enabled: true, minQueue: 5, limits: {} } };
    await watchesTick({ ...mk(cfg, calls), now: at(0) });
    await watchesTick({ ...mk(cfg, calls), now: at(31) });
    assert.equal(calls.length, 1);
    assert.equal(typeof calls[0][0], 'string');
    await watchesTick({ ...mk(cfg, calls), now: at(50) });
    assert.equal(calls.length, 1);
  });
  test('chyba hlídače (train = {}, wq bez limits) → tick nepadá, řádek, předchozí stav zůstane', async () => {
    const calls = []; files['/w'] = { stallWatch: { first: {}, notified: [] } };
    const cfg = { stallWatch: { enabled: true, minQueue: 5, limits: {} } };
    const r1 = await watchesTick({ ...mk(cfg, calls), train: {} });
    assert.deepEqual(r1.stallLines, []); assert.ok(r1.lines.some((l) => l.includes('hlídač stání: chyba')));
    assert.deepEqual(r1.state.stallWatch, { first: {}, notified: [] });
    const r2 = await watchesTick({ ...mk(cfg, calls), wq: { labels: wq.labels } });
    assert.ok(r2.lines.some((l) => l.includes('hlídač stání: chyba'))); assert.equal(calls.length, 0);
  });
  test('HLIDAC-TOKU-4 (#1896): flowWatch.live → stall-watch nepošle nic, detekce a stav běží dál', async () => {
    const calls = []; files['/w'] = {};
    const cfg = { stallWatch: { enabled: true, minQueue: 5, limits: {} }, flowWatch: { enabled: true, live: true } };
    await watchesTick({ ...mk(cfg, calls), now: at(0) });
    const r = await watchesTick({ ...mk(cfg, calls), now: at(31) });
    await watchesTick({ ...mk(cfg, calls), now: at(400) });
    assert.equal(calls.length, 0);
    assert.ok(r.stallLines.some((l) => l.includes('#1'))); assert.ok(files['/w'].stallWatch.notified.length >= 1);
  });
  test('HLIDAC-TOKU-4: flowWatch.live false nebo enabled false → dnešní chování (1 zpráva)', async () => {
    for (const flowWatch of [{ enabled: true, live: false }, { enabled: false, live: true }]) {
      const calls = []; files['/w'] = {};
      const cfg = { stallWatch: { enabled: true, minQueue: 5, limits: {} }, flowWatch };
      await watchesTick({ ...mk(cfg, calls), now: at(0) });
      await watchesTick({ ...mk(cfg, calls), now: at(31) });
      assert.equal(calls.length, 1);
    }
  });
  test('`stav` (live:false) nic neposílá ani nezapisuje', async () => {
    const calls = []; files['/w'] = {};
    await watchesTick({ ...mk({ stallWatch: { enabled: true, limits: {} } }, calls), live: false, now: at(100) });
    assert.equal(calls.length, 0); assert.deepEqual(files['/w'], {});
  });
});

describe('NONSTOP-1 (#1294): stop-ceka-na-vlastnika', () => {
  const withStop = (body, login = 'OwnerBot', id = 77) => ({ number: 300, labels: ['prompt', 'prompt:navrh'], comments: [{ id, user: { login }, body, created_at: at(0).toISOString() }] });
  const stalls = (i) => detectStalls({ snap: { repo: 'o/r', issues: [...issues(5), i], prs: [] }, tick: { candidates: [{ druh: 'implementator' }], notes: [] }, ...base });
  test('poslední komentář `## DEN — STOP → OwnerBot` → stání s odkazem, klíč na komentář', () => {
    const s = stalls(withStop('## DEN — STOP → OwnerBot\nrozhodni'));
    assert.equal(s.length, 1);
    assert.equal(s[0].kind, 'stop-ceka-na-vlastnika');
    assert.equal(s[0].key, 'stop-ceka-na-vlastnika:300:77');
    assert.match(s[0].text, /^#300 DEN — STOP čeká na vaše rozhodnutí: https:\/\/github\.com\/o\/r\/issues\/300$/);
    assert.equal(DEFAULT_LIMITS['stop-ceka-na-vlastnika'], 30);
  });
  test('POUCENI(#1361): štítek `prompt:pripraveno` + stejný STOP komentář → nehlásí; `prompt:navrh` bez STOP → nehlásí', () => {
    const back = { ...withStop('## DEN — STOP → OwnerBot\nrozhodni'), labels: ['prompt', 'prompt:pripraveno'] };
    assert.equal(stalls(back).filter((s) => s.kind === 'stop-ceka-na-vlastnika').length, 0);
    const noStop = { ...withStop('## REPORT pro Chat'), labels: ['prompt', 'prompt:navrh'] };
    assert.equal(stalls(noStop).length, 0);
  });
  test('jiný text / cizí autor → nic', () => {
    assert.equal(stalls(withStop('## DEN — STOP\nx')).length, 0);
    assert.equal(stalls(withStop('## DEN — STOP → OwnerBot', 'cizi')).length, 0);
  });
  test('po 30 min jedna zpráva, pak mlčí', async () => {
    const st = stalls(withStop('## DEN — STOP → OwnerBot'));
    const sent = [];
    let state = (await stallWatchStep({ stalls: st, now: at(0), send: async (t) => sent.push(t), save: () => {} })).state;
    state = (await stallWatchStep({ stalls: st, now: at(31), state, send: async (t) => sent.push(t), save: () => {} })).state;
    await stallWatchStep({ stalls: st, now: at(40), state, send: async (t) => sent.push(t), save: () => {} });
    assert.equal(sent.length, 1);
    assert.match(sent[0], /#300 DEN — STOP čeká/);
  });
});

// TG-MENE-2 (#1484): přepínač notifyRouting — `state-issue` = stání jen do #1210, do notify kanálu jen eskalace po escalateAfterMin.
describe('TG-MENE-2: routing state-issue', () => {
  const routing = { stateIssueOnly: true, escalateAfterMin: 360 };
  test('stání < 360 min → send se nevolá, řádek je v active (stallLines)', async () => {
    const h = harness();
    let r = await stallWatchStep({ stalls: [S()], now: at(0), send: h.send, save: h.save, routing });
    r = await stallWatchStep({ stalls: [S()], now: at(120), state: r.state, send: h.send, save: h.save, routing });
    assert.equal(h.sent.length, 0);
    assert.equal(r.active.length, 1);
    assert.match(r.active[0], /PR #1 je blokované/);
    assert.deepEqual(r.state.notified, [S().key], 'stav „oznámeno“ se ukládá dál');
  });
  test('stání ≥ 360 min → send přesně 1× (jen #N), další tick 0×', async () => {
    const h = harness();
    let r = await stallWatchStep({ stalls: [S()], now: at(0), send: h.send, save: h.save, routing });
    r = await stallWatchStep({ stalls: [S()], now: at(359), state: r.state, send: h.send, save: h.save, routing });
    assert.equal(h.sent.length, 0);
    r = await stallWatchStep({ stalls: [S()], now: at(360), state: r.state, send: h.send, save: h.save, routing });
    assert.equal(h.sent.length, 1);
    assert.equal(h.sent[0].t, '🔴 Teamwain stojí > 6 h: #1 → otevřete projekt na GitHubu a podívejte se, na co se tam čeká');
    assert.doesNotMatch(h.sent[0].t, /ship-blocked|blokované/, 'žádný text z GitHubu');
    r = await stallWatchStep({ stalls: [S()], now: at(400), state: r.state, send: h.send, save: h.save, routing });
    assert.equal(h.sent.length, 1, 'at-most-once na klíč');
  });
  test('eskalace se uloží PŘED odesláním; nejde uložit = neposílá', async () => {
    const order = [];
    const st = { first: { [S().key]: at(0).toISOString() }, notified: [S().key] };
    await stallWatchStep({ stalls: [S()], now: at(361), state: st, routing, send: async () => { order.push('send'); }, save: () => order.push('save') });
    assert.deepEqual(order, ['save', 'send']);
    const h = harness({ save: () => { throw new Error('disk'); } });
    await stallWatchStep({ stalls: [S()], now: at(361), state: st, routing, send: h.send, save: h.save });
    assert.equal(h.sent.length, 0);
  });
  test('více stání = jedna souhrnná zpráva', async () => {
    const h = harness();
    const ss = [S('blokovane:1:a', 'blokovane'), { ...S('blokovane:2:b', 'blokovane'), target: 2 }];
    const first = Object.fromEntries(ss.map((s) => [s.key, at(0).toISOString()]));
    await stallWatchStep({ stalls: ss, now: at(361), state: { first }, send: h.send, save: h.save, routing });
    assert.equal(h.sent.length, 1);
    assert.match(h.sent[0].t, /#1, #2/);
  });
  test('`notify` / chybějící přepínač → dnešní chování (zpráva po limitu stání)', async () => {
    for (const rt of [undefined, null, { stateIssueOnly: false, escalateAfterMin: 360 }]) {
      const h = harness();
      let r = await stallWatchStep({ stalls: [S()], now: at(0), send: h.send, save: h.save, routing: rt });
      r = await stallWatchStep({ stalls: [S()], now: at(31), state: r.state, send: h.send, save: h.save, routing: rt });
      assert.equal(h.sent.length, 1);
      assert.match(h.sent[0].t, /^⏸️ Stojí:/);
    }
  });
  // ESKALACE-JEN-STANI-1 (#1638, V52): „málo práce ve frontě“ není „Teamwain stojí“.
  const QS = { key: 'fronta-mala:', kind: 'fronta-mala', target: null, text: 've frontě je jen 2 issue (minimum 5)' };
  const QE = { key: 'fronta-prazdna:', kind: 'fronta-prazdna', target: null, text: 'Implementátor má volné místo, ale není co spustit' };
  const run = async (stalls, h) => {
    const first = Object.fromEntries(stalls.map((s) => [s.key, at(0).toISOString()]));
    return stallWatchStep({ stalls, now: at(420), state: { first }, send: h.send, save: h.save, routing });
  };
  test('(a) jen stání „fronta malá / bez kandidáta“ 7 h → žádná eskalace', async () => {
    const h = harness();
    const r = await run([QS, QE], h);
    assert.equal(h.sent.length, 0);
    assert.equal(r.active.length, 2, 'zůstává v hlášení (#1210)');
  });
  test('(b) ready-to-ship nesloučené 7 h → eskalace s #N', async () => {
    const h = harness();
    await run([S('ready-nesloucene:5:abc', 'ready-nesloucene')].map((s) => ({ ...s, target: 5 })), h);
    assert.equal(h.sent.length, 1);
    assert.equal(h.sent[0].t, '🔴 Teamwain stojí > 6 h: #5 → otevřete projekt na GitHubu a podívejte se, na co se tam čeká');
  });
  test('(c) mix (a)+(b) → eskalace jen s #N z (b)', async () => {
    const h = harness();
    await run([QS, QE, { ...S('ready-nesloucene:5:abc', 'ready-nesloucene'), target: 5 }], h);
    assert.equal(h.sent.length, 1);
    assert.equal(h.sent[0].t, '🔴 Teamwain stojí > 6 h: #5 → otevřete projekt na GitHubu a podívejte se, na co se tam čeká');
  });
  test('(d) stání bez čísla jiného druhu se neeskaluje', async () => {
    const h = harness();
    await run([{ ...S('x:', 'blokovane'), target: null }], h);
    assert.equal(h.sent.length, 0);
  });
});
