// Ported from <upstream> scripts/release/__tests__/{dluh-1a-kapitan,gate-status}.test.mjs @ 8e2a265 (UPSTREAM.md).
// DLUH-1A / DISPECER-PR-TESTY-1: retry of 5xx on check-runs, gate verdict (cancelled / infra), PR tests check runs — node --test, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getRetry5xx, docsVerifyRuns, prTestsRuns, stampGate, gateVerdict, countGateCancels, gateCancelNote, countGateInfra, gateInfraNote,
  GATE_CANCEL_MARK, GATE_INFRA_MARK, DOCS_VERIFY_CONTEXT, PR_TESTS_CONTEXT, CHECK_RUNS_BACKOFF_MS,
} from '#core/gate/gate-status.mjs';

const S = (c) => c.repeat(40);
const httpErr = (status) => Object.assign(new Error(`GET … → HTTP ${status}: x`), { status });

/** gh, které vrací postupně `seq` (číslo = HTTP chyba, objekt = data). */
function seqGh(seq) {
  const calls = [];
  return {
    calls,
    async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'POST') return {};
      const next = seq.length ? seq.shift() : { check_runs: [] };
      if (typeof next === 'number') throw httpErr(next);
      return next;
    },
  };
}

test('bod 31: 5xx 2× pak 200 → data, čekání 2 s a 4 s; nic neblokuje', async () => {
  const slept = [];
  const gh = seqGh([502, 503, { check_runs: [] }]);
  assert.deepEqual(await getRetry5xx(gh, '/x', { sleep: async (ms) => { slept.push(ms); } }), { check_runs: [] });
  assert.deepEqual(slept, [2000, 4000]);
  assert.deepEqual(CHECK_RUNS_BACKOFF_MS, [2000, 4000, 8000]);
});

test('bod 31: 4xx → chyba hned (beze změny); 5xx 4× → chyba po 3 opakováních (2/4/8 s)', async () => {
  for (const s of [403, 404, 422]) {
    const slept = [];
    await assert.rejects(getRetry5xx(seqGh([s]), '/x', { sleep: async (ms) => { slept.push(ms); } }), (e) => e.status === s);
    assert.deepEqual(slept, [], `${s} se neopakuje`);
  }
  const slept = [];
  const gh = seqGh([500, 500, 500, 500, { check_runs: [] }]);
  await assert.rejects(getRetry5xx(gh, '/x', { sleep: async (ms) => { slept.push(ms); } }), (e) => e.status === 500);
  assert.deepEqual(slept, [2000, 4000, 8000]);
  assert.equal(gh.calls.length, 4);
  // Adaptér `gh api` nese status jen v textu chyby.
  const cli = { calls: 0, async call() { this.calls += 1; if (this.calls === 1) throw new Error('gh: Server Error (HTTP 502)'); return { check_runs: [] }; } };
  assert.deepEqual(await getRetry5xx(cli, '/x', { sleep: async () => {} }), { check_runs: [] });
});

test('bod 31 scénář: stampGate — check-runs 5xx 2× → Docs Verify zapsán (dřív ok=false → ruleset 405 → ship-blocked)', async () => {
  const gh = seqGh([502, 502, { check_runs: [] }]);
  const r = await stampGate(gh, { sha: S('a'), result: 'success', sleep: async () => {} });
  assert.equal(r.ok, true);
  assert.deepEqual(r.wrote, ['brana/check-full=success', 'Docs Verify=success']);
  assert.equal(gh.calls.filter((c) => c.method === 'POST' && c.body?.context === DOCS_VERIFY_CONTEXT).length, 1);
  // 4xx → jako dřív: ok=false, Docs Verify nezapsán.
  const bad = await stampGate(seqGh([403]), { sha: S('a'), result: 'success', sleep: async () => {} });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.wrote, ['brana/check-full=success']);
  const runs = await docsVerifyRuns(seqGh([500, { check_runs: [{ name: DOCS_VERIFY_CONTEXT, status: 'completed', conclusion: 'success' }] }]), S('a'), { sleep: async () => {} });
  assert.deepEqual(runs, { count: 1, completed: true, success: true });
});

// ── bod 17: zrušená brána ─────────────────────────────────────────────────────────────────────────────────────

test('bod 17: gateVerdict — jen failure blokuje; cancelled / skipped / prázdné štítky nemění; nikdy merge bez success', () => {
  assert.deepEqual(gateVerdict('success'), { action: 'merge' });
  assert.equal(gateVerdict('failure').action, 'block');
  for (const r of ['cancelled', 'skipped', '', undefined, 'timed_out']) {
    const v = gateVerdict(r);
    assert.equal(v.action, 'skip', String(r));
    assert.match(v.reason, /štítky beze změny/);
  }
});

test('recenze #1086 bod 3: druhé cancelled na téže hlavě = ship-blocked; počet jen ze značky kapitána na téže SHA', () => {
  const sha = S('c');
  const note = { user: { login: 'github-actions[bot]' }, body: gateCancelNote(sha, 'https://run') };
  assert.ok(note.body.startsWith(`${GATE_CANCEL_MARK}${sha} -->`));
  assert.equal(countGateCancels([], sha), 0);
  assert.equal(countGateCancels([note], sha), 1);
  assert.equal(countGateCancels([note], S('d')), 0, 'jiná hlava = znovu první zrušení');
  assert.equal(countGateCancels([{ ...note, user: { login: 'some-user' } }], sha), 0, 'jen komentář kapitána (bot)');
  assert.equal(gateVerdict('cancelled', { priorCancels: 0 }).action, 'skip', 'první zrušení = skip');
  const second = gateVerdict('cancelled', { priorCancels: countGateCancels([note], sha) });
  assert.equal(second.action, 'block');
  assert.match(second.reason, /brána 2× zrušena \(timeout\?\)/);
  assert.equal(gateVerdict('skipped', { priorCancels: 5 }).action, 'skip', 'přeskočená brána se nepočítá');
  assert.equal(gateVerdict('success', { priorCancels: 5 }).action, 'merge');
});


// ── DISPECER-PR-TESTY-1 (#1916): check runs `PR testy` ──────────────────────────────────────────────────────────────

const run = (status, conclusion, name = PR_TESTS_CONTEXT) => ({ name, status, conclusion });
/** gh returning `seq` in turn (number = HTTP error, object = data) and recording the paths. */
const seqGhPaths = (seq) => {
  const calls = [];
  return { calls, call: async (m, path) => {
    calls.push(`${m} ${path}`);
    const x = seq.shift();
    if (typeof x === 'number') throw Object.assign(new Error(`HTTP ${x}`), { status: x });
    return x;
  } };
};
const go = (seq) => prTestsRuns(seqGhPaths(seq), S, { sleep: async () => {} });

test('prTestsRuns: success (i neutral) → success; skipped není úspěch (#629)', async () => {
  assert.deepEqual(await go([{ check_runs: [run('completed', 'success')] }]), { count: 1, completed: true, success: true });
  assert.equal((await go([{ check_runs: [run('completed', 'neutral')] }])).success, true);
  assert.equal((await go([{ check_runs: [run('completed', 'skipped')] }])).success, false);
  assert.equal((await go([{ check_runs: [run('completed', 'skipped'), run('completed', 'success')] }])).success, false, 'mix skipped+success');
});
test('prTestsRuns: cancelled run next to another run is ignored (concurrency, same head)', async () => {
  const c = run('completed', 'cancelled');
  assert.deepEqual(await go([{ check_runs: [c, run('completed', 'success')] }]), { count: 1, completed: true, success: true });
  assert.equal((await go([{ check_runs: [c] }])).success, false, 'only cancelled → fail closed');
  assert.deepEqual(await go([{ check_runs: [c, run('in_progress', null)] }]), { count: 1, completed: false, success: false });
  assert.equal((await go([{ check_runs: [c, run('completed', 'skipped')] }])).success, false, 'cancelled + skipped');
});
test('prTestsRuns: pending → completed i success false', async () => {
  assert.deepEqual(await go([{ check_runs: [run('in_progress', null)] }]), { count: 1, completed: false, success: false });
});
test('prTestsRuns: failure / cancelled → success false', async () => {
  for (const c of ['failure', 'cancelled', 'timed_out']) assert.equal((await go([{ check_runs: [run('completed', c)] }])).success, false, c);
  assert.equal((await go([{ check_runs: [run('completed', 'success'), run('completed', 'failure')] }])).success, false, 'jeden červený stačí');
});
test('prTestsRuns: žádný běh (fail closed) a cizí jména se ignorují', async () => {
  assert.deepEqual(await go([{ check_runs: [] }]), { count: 0, completed: false, success: false });
  assert.equal((await go([{ check_runs: [run('completed', 'success', 'Docs Verify')] }])).success, false);
});
test('prTestsRuns: 5xx se opakuje, 4xx hned vyhodí; dotaz míří na přesné jméno', async () => {
  const g = seqGhPaths([502, 503, { check_runs: [run('completed', 'success')] }]);
  assert.equal((await prTestsRuns(g, S, { sleep: async () => {} })).success, true);
  assert.equal(g.calls.length, 3);
  assert.match(g.calls[0], new RegExp(`check_name=${encodeURIComponent(PR_TESTS_CONTEXT)}`));
  await assert.rejects(go([403]), /403/);
});

// ── DLUH-131 (#1219): gate failure on infrastructure (ported pure part of gateVerdict; the classifier of jobs is not part of this step) ──

test('DLUH-131: gateVerdict — infra pád = 1× znovu (skip), podruhé na téže hlavě block; nikdy merge; infra jen přesně true', () => {
  const first = gateVerdict('failure', { infra: true, infraStep: 'Set up job' });
  assert.equal(first.action, 'skip');
  assert.match(first.reason, /infrastruktuře \(krok Set up job\)/);
  const second = gateVerdict('failure', { infra: true, priorInfra: 1 });
  assert.deepEqual([second.action, second.infra], ['block', true]);
  assert.equal(gateVerdict('failure', { infra: 'true' }).action, 'block', 'jen přesně true je infra');
  assert.equal(gateVerdict('failure', { infra: false }).action, 'block');
  const sha = S('e');
  const note = { user: { login: 'github-actions[bot]' }, body: gateInfraNote(sha, 'https://run', 'Set up job') };
  assert.ok(note.body.startsWith(`${GATE_INFRA_MARK}${sha} -->`));
  assert.equal(countGateInfra([note], sha), 1);
  assert.equal(countGateInfra([note], S('f')), 0, 'jiná hlava');
  assert.equal(countGateInfra([{ ...note, user: { login: 'x' } }], sha), 0, 'jen komentář kapitána');
});
