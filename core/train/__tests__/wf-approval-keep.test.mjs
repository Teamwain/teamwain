// Parity port of upstream scripts/release/__tests__/wf-approval-keep.test.mjs @ 8e2a265. Same cases and names; the project is the acme/demo fixture (core/fixtures/train-config.mjs).
// Scénáře (falešné GitHub API, žádná síť): (a) master se pohnul, bez konfliktu, jiné soubory → regate, status schválení se neuzavírá;
// (b) master změnil tentýž workflow → odloženo; (c) jiná hlava → blokováno; (d) konflikt → odloženo; (e) třetí přebrana → odloženo;
// (f) approvedWorkflowWaiting → sloty ≥ 2 přeskočit. Mutace (vrácení „pohnul se → failure“, bez kontroly týchž souborů) shodí (a) / (b).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { mergePr } from '#core/train/captain.mjs';
import { staleDecision, checkTestMerge, approvedWorkflowWaiting, staleVerdict, STALE_TRIES, STALE_POLL_MS, skipSlot, runsWaiting, MAX_REGATES, regateNote } from '#core/train/wf-priority.mjs';

const H = 'a'.repeat(40);       // schválená hlava PR
const OLD = 'b'.repeat(40);     // master při bráně / testovaný master přebrany
const NOW = 'c'.repeat(40);     // aktuální master
const TM = 'd'.repeat(40);      // testovací sloučení GitHubu (refs/pull/7/merge)
const TREE = 'e'.repeat(40);
const WF = ['.github', 'workflows', 'release-ship-workflows.yml'].join('/');
const OTHER = ['functions', 'src', 'index.ts'].join('/');

/** Falešný klient: PR #7 mění workflow; master se pohnul o `masterFiles`. */
function fake({ head = H, mergeable = true, state = 'clean', masterFiles = [OTHER], parents = [NOW, H], master = NOW, prFiles = [{ filename: WF }] } = {}) {
  const calls = [];
  const pull = { number: 7, state: 'open', title: 'X', head: { sha: head, ref: 'feat', repo: { full_name: 'o/r' } }, base: { ref: 'master' }, mergeable, mergeable_state: state, merge_commit_sha: TM };
  const call = async (m, p) => {
    calls.push(`${m} ${p}`);
    if (p === '/pulls/7') return pull;
    if (p === '/git/ref/heads/master') return { object: { sha: master } };
    if (p === `/compare/master...${H}`) return { behind_by: 3 };
    if (p.startsWith('/compare/')) return { status: 'ahead', behind_by: 0, files: masterFiles.map((filename) => ({ filename })) };
    if (p === `/commits/${TM}`) return { parents: parents.map((sha) => ({ sha })), commit: { tree: { sha: TREE } } };
    throw new Error(`fake: ${m} ${p}`);
  };
  return {
    calls, repo: 'o/r', call,
    paginate: async (p) => { calls.push(`GET* ${p}`); return prFiles; },
    raw: async (m, p) => { calls.push(`${m} ${p}`); return { status: 200, data: { sha: 'f'.repeat(40) } }; },
  };
}
const opts = { requireUpToDate: true, workflowsAllowed: true };
const merged = (gh) => gh.calls.some((c) => c.startsWith('PUT /pulls/7/merge'));

test('(a) master se pohnul, bez konfliktu, jiné soubory → regate (testovací sloučení + strom), nic se nesloučí, žádný status', async () => {
  const gh = fake();
  const r = await mergePr(gh, 7, H, { ...opts, regatesLeft: 2 });
  assert.equal(r.regate, true, JSON.stringify(r));
  assert.equal(r.deferred, undefined);
  assert.deepEqual([r.master, r.testMerge, r.tree], [NOW, TM, TREE]);
  assert.match(r.reason, /nová brána \(schválení platí\)/);
  assert.ok(!merged(gh));
  assert.ok(!gh.calls.some((c) => c.startsWith('POST /statuses')), 'status schválení se neuzavírá');
});

test('bez --regates-left (kapitán, ship-one) beze změny: pohnutý master = odloženo workflows-stale', async () => {
  const r = await mergePr(fake(), 7, H, opts);
  assert.equal(r.deferred, true);
  assert.equal(r.how, 'workflows-stale');
});

test('(b) master změnil tentýž workflow soubor → odloženo (failure + nová žádost v dalším okně)', async () => {
  const r = await mergePr(fake({ masterFiles: [OTHER, WF] }), 7, H, { ...opts, regatesLeft: 2 });
  assert.equal(r.deferred, true, JSON.stringify(r));
  assert.match(r.reason, /tentýž workflow/);
  assert.ok(!r.regate);
});

test('P3: PR přejmenoval workflow, master změnil jeho STAROU cestu → odloženo (previous_filename souborů PR)', async () => {
  const renamed = ['.github', 'workflows', 'renamed-new.yml'].join('/');
  const r = await mergePr(fake({ masterFiles: [OTHER, WF], prFiles: [{ filename: renamed, previous_filename: WF }] }), 7, H, { ...opts, regatesLeft: 2 });
  assert.equal(r.deferred, true, JSON.stringify(r));
  assert.match(r.reason, /tentýž workflow/);
  const ok = await mergePr(fake({ prFiles: [{ filename: renamed, previous_filename: WF }] }), 7, H, { ...opts, regatesLeft: 2 });
  assert.equal(ok.regate, true, JSON.stringify(ok));
});

test('(c) hlava PR ≠ schválená SHA → blokováno, žádná přebrana', async () => {
  const gh = fake({ head: 'f'.repeat(40) });
  const r = await mergePr(gh, 7, H, { ...opts, regatesLeft: 2 });
  assert.equal(r.ok, false);
  assert.ok(!r.regate && !r.deferred);
  assert.match(r.reason, /hlavička PR se změnila/);
  assert.ok(!merged(gh));
});

test('(d) konflikt s novým masterem → odloženo jako dnes', async () => {
  for (const o of [{ mergeable: false }, { state: 'dirty' }]) {
    const r = await mergePr(fake(o), 7, H, { ...opts, regatesLeft: 2 });
    assert.equal(r.deferred, true);
    assert.match(r.reason, /konflikt/);
  }
});

test('(e) přebrana: master se pohnul znovu; s 1 zbývající = druhá přebrana, s 0 = odloženo (max 2)', async () => {
  const second = await mergePr(fake(), 7, H, { ...opts, testedMaster: OLD, gateMaster: OLD, regatesLeft: 1 });
  assert.equal(second.regate, true, JSON.stringify(second));
  const third = await mergePr(fake(), 7, H, { ...opts, testedMaster: OLD, gateMaster: OLD, regatesLeft: 0 });
  assert.equal(third.deferred, true);
  assert.match(third.reason, new RegExp(`max ${MAX_REGATES}`));
});

test('přebrana: master se od testovaného nepohnul → sloučí se s hlavou (sha) bez další kontroly rozvětvení', async () => {
  const gh = fake({ master: OLD });
  const r = await mergePr(gh, 7, H, { ...opts, testedMaster: OLD, gateMaster: OLD, regatesLeft: 1 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(merged(gh));
  assert.ok(!gh.calls.includes(`GET /compare/master...${H}`), 'bez masterDriftAllowed vůči rozvětvení');
});

test('testovací sloučení musí být přesně [aktuální master, schválená hlava], jinak odloženo (fail closed)', async (t) => {
  assert.deepEqual(checkTestMerge({ parents: [{ sha: NOW }, { sha: H }], commit: { tree: { sha: TREE } } }, { master: NOW, head: H }), { ok: true, tree: TREE });
  assert.equal(checkTestMerge({ parents: [{ sha: OLD }, { sha: H }], commit: { tree: { sha: TREE } } }, { master: NOW, head: H }).ok, false);
  // Simulated time: mergePr polls STALE_TRIES × STALE_POLL_MS (about a minute) before it gives up.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gh = fake({ parents: [OLD, H] });
  let r;
  const run = mergePr(gh, 7, H, { ...opts, regatesLeft: 2 }).finally(() => { r ??= true; });
  while (r === undefined) { await new Promise((done) => setImmediate(done)); t.mock.timers.tick(STALE_POLL_MS); }
  r = await run;
  assert.equal(gh.calls.filter((c) => c === `GET /commits/${TM}`).length, STALE_TRIES, 'all tries used before deferring');
  assert.equal(r.deferred, true);
  assert.match(r.reason, /rodiče/);
});

test('staleDecision: nečitelný / oříznutý výpis masteru a neznámé mergeable = odloženo', () => {
  const base = { headSha: H, gatedSha: H, mergeable: true, prFiles: [WF], masterFiles: [OTHER], complete: true, regatesLeft: 2 };
  assert.equal(staleDecision(base).action, 'regate');
  assert.equal(staleDecision({ ...base, complete: false }).action, 'defer');
  assert.equal(staleDecision({ ...base, mergeable: null }).action, 'defer');
  assert.equal(staleDecision({ ...base, regatesLeft: Number.NaN }).action, 'defer');
  // master změnil tentýž workflow (adaptér přidává i previous_filename přejmenování)
  assert.equal(staleDecision({ ...base, masterFiles: [WF] }).action, 'defer');
});

test('(f) approvedWorkflowWaiting: čekající běh → sloty ≥ 2 přeskočit; žádný / chyba API → beze změny', async () => {
  const gh = (runs) => ({ call: async (m, p) => { if (runs instanceof Error) throw runs; return { workflow_runs: p.includes(`status=${runs.status}`) ? [runs] : [] }; } });
  const yes = await approvedWorkflowWaiting(gh({ status: 'pending' }));
  assert.equal(yes.waiting, true);
  assert.deepEqual([1, 2, 8].map((slot) => skipSlot({ slot, waiting: yes.waiting })), [false, true, true]);
  const no = await approvedWorkflowWaiting(gh({ status: 'completed' }));
  assert.deepEqual([1, 2, 8].map((slot) => skipSlot({ slot, waiting: no.waiting })), [false, false, false]);
  assert.equal((await approvedWorkflowWaiting(gh(new Error('HTTP 502')))).waiting, false);
  assert.equal(runsWaiting([{ status: 'in_progress' }]), false);
});

// POUCENI(#1265) — kontrola aktuálního masteru v mergePr (captain-finish, cesta update-branch bez testedMaster): souběh kapitána, okna
// a workflow PR nesmí squashnout hlavu nad novějším masterem (netestovaný strom). Sdílený stav = jeden master pro dvě souběžná sloučení.
function race(st, { compareError = false } = {}) {
  const calls = [];
  const call = async (m, p) => {
    calls.push(`${m} ${p}`);
    if (/^\/pulls\/\d+$/.test(p)) return { state: 'open', title: 'X', head: { sha: st.heads[p.split('/')[2]], ref: 'feat', repo: { full_name: 'o/r' } }, base: { ref: 'master' } };
    if (p.startsWith('/compare/master...')) { if (compareError) throw new Error('HTTP 502'); return { behind_by: st.base[p.split('...')[1]] === st.master ? 0 : 1 }; }
    if (p.startsWith('/compare/')) return { files: (st.masterFiles ?? [OTHER]).map((filename) => ({ filename })) };
    throw new Error(`fake: ${m} ${p}`);
  };
  const raw = async (m, p) => { calls.push(`${m} ${p}`); if (m === 'PUT') st.master = `m${calls.length}`.padEnd(40, '0'); return { status: 200, data: { sha: st.master } }; };
  return { calls, repo: 'o/r', call, raw, paginate: async () => [] };
}
const cur = { requireCurrentMaster: true, allowlist: [{ pattern: 'docs/*.md', strategy: 'generated' }] }; // the project's conflict allowlist (core default = empty)
const put = (gh, n) => gh.calls.includes(`PUT /pulls/${n}/merge`);

test('aktuální master: hlava obsahuje master (behind_by 0) → sloučí se; pozadu mimo allowlist → quiet odklad, žádný PUT', async () => {
  const ok = race({ master: OLD, heads: { 7: H }, base: { [H]: OLD } });
  assert.equal((await mergePr(ok, 7, H, cur)).ok, true);
  assert.ok(put(ok, 7));
  const stale = race({ master: NOW, heads: { 7: H }, base: { [H]: OLD } });
  const r = await mergePr(stale, 7, H, cur);
  assert.equal(r.ok, false);
  assert.equal(r.quiet, true, 'odklad beze štítků (ne ship-blocked)');
  assert.match(r.reason, /master se pohnul po bráně — zkusí další běh/);
  assert.ok(!put(stale, 7));
});

test('aktuální master: master se pohnul jen o allowlist → sloučí se; chyba compare → quiet odklad (fail closed)', async () => {
  const drift = race({ master: NOW, heads: { 7: H }, base: { [H]: OLD }, masterFiles: [['docs', 'README.md'].join('/')] });
  assert.equal((await mergePr(drift, 7, H, cur)).ok, true);
  const err = race({ master: OLD, heads: { 7: H }, base: { [H]: OLD } }, { compareError: true });
  const r = await mergePr(err, 7, H, cur);
  assert.equal(r.quiet, true);
  assert.match(r.reason, /HTTP 502/);
  assert.ok(!put(err, 7));
});

test('aktuální master: dvě souběžná sloučení nad týmž masterem → první projde, druhé vidí pohnutý master a nesloučí', async () => {
  const st = { master: OLD, heads: { 7: H, 8: TM }, base: { [H]: OLD, [TM]: OLD } };
  const gh = race(st);
  assert.equal((await mergePr(gh, 7, H, cur)).ok, true);
  const second = await mergePr(gh, 8, TM, cur);
  assert.equal(second.quiet, true, JSON.stringify(second));
  assert.ok(!put(gh, 8));
});

test('bez requireCurrentMaster (dávka, přímé volání) beze změny; captain-finish kontrolu zapíná', async () => {
  const gh = race({ master: NOW, heads: { 7: H }, base: { [H]: OLD } });
  assert.equal((await mergePr(gh, 7, H)).ok, true);
});

// POUCENI(#1651): přepočet refs/pull/N/merge po sloučení souběžného PR trvá > 15 s → čekání až ~60 s.
/** Klient, jehož testovací sloučení dostane správné rodiče až na `okAt`-tém čtení PR (dřív rodiče starého masteru). */
function slowMerge(okAt) {
  const gh = fake();
  let reads = 0;
  const base = gh.call;
  gh.call = async (m, p) => {
    if (p === '/pulls/7') reads += 1;
    if (p === `/commits/${TM}`) return { parents: [{ sha: reads >= okAt ? NOW : OLD }, { sha: H }], commit: { tree: { sha: TREE } } };
    return base(m, p);
  };
  return gh;
}
const verdictArgs = { n: 7, gatedSha: H, base: 'master', regatesLeft: 2, sleepFn: async () => {} };

test('#1651: výchozí čekání na testovací sloučení je 20 × 3 s (≈ 60 s)', () => {
  assert.equal(STALE_TRIES, 20);
  assert.equal(STALE_POLL_MS, 3000);
});

test('#1651: testovací sloučení se správnými rodiči až na 10. pokus → regate', async () => {
  const r = await staleVerdict(slowMerge(10), verdictArgs);
  assert.equal(r.action, 'regate', JSON.stringify(r));
  assert.equal(r.master, NOW);
});

test('#1651: testovací sloučení se nikdy nepřepočítá → defer jako dnes', async () => {
  const r = await staleVerdict(slowMerge(1000), verdictArgs);
  assert.equal(r.action, 'defer');
  assert.equal(r.how, 'workflows-stale');
  assert.match(r.reason, /rodiče/);
});

test('#1651: mutace — tries 5 nestačí na 10. pokus (hlídá, že výchozí hodnota není 5)', async () => {
  const r = await staleVerdict(slowMerge(10), { ...verdictArgs, tries: 5 });
  assert.equal(r.action, 'defer');
});
