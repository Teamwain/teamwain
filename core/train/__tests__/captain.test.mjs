// Parity port of upstream scripts/release/__tests__/captain.test.mjs @ 8e2a265. Same cases and names; the project is the acme/demo fixture (core/fixtures/train-config.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { preparePr, mergePr, blockPr, deferPr, deferStep, DEFER_MARK } from '#core/train/captain.mjs';
import { prepareMode, masterOnlyToNormal, needsWorkflowsPath, localMergeCheck } from '#core/train/workflows-path.mjs';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { captainMessage, captainParts } from '#core/messages/captain.mjs';
import { windowMessage } from '#core/messages/window.mjs';

const cfg = trainConfig();
const SHA1 = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);

/** Falešný klient: `state` drží PR, `log` zapisuje zápisy. */
function fake(state) {
  const log = [];
  const gh = {
    repo: 'o/r',
    log,
    async call(method, path, body) {
      log.push([method, path, body]);
      if (method === 'GET' && path === '/pulls/7') return state.pull();
      // SHIP-SHA-1: po update-branch musí být hlava merge commit [původní hlava, předek masteru] (isMasterMergeOf)
      if (method === 'GET' && path.startsWith('/commits/')) return { parents: [{ sha: SHA1 }, { sha: 'm'.repeat(40) }] };
      if (method === 'GET' && path.endsWith(`...${'m'.repeat(40)}`)) return { status: 'behind' };
      if (method === 'GET' && path.startsWith('/compare/')) return { behind_by: state.behind ?? 0 };
      if (method === 'PATCH') { state.title = body.title; return {}; }
      if (method === 'PUT' && path === '/pulls/7/merge') return { sha: 'c'.repeat(40) };
      return {};
    },
    async raw(method, path, body) {
      log.push([method, path, body]);
      if (path === '/pulls/7/update-branch' && state.deny) return { status: 403, data: { message: state.deny } };
      if (path === '/pulls/7/update-branch') { if (state.conflict) return { status: 422, data: { message: 'merge conflict' } }; state.behind = 0; state.head = SHA2; return { status: 202, data: {} }; }
      if (path === '/pulls/7/merge') return state.mergeStatus ? { status: state.mergeStatus, data: { message: 'Head branch was modified' } } : { status: 200, data: { sha: 'c'.repeat(40) } };
      return { status: 200, data: {} };
    },
    async paginate(path) { if (path.endsWith('/comments')) return state.comments ?? []; return path.endsWith('/commits') ? state.commits.map((m) => ({ commit: { message: m } })) : []; },
    async graphql(q, v) { log.push(['GRAPHQL', v]); return {}; },
  };
  return gh;
}
const basePull = (s) => () => ({ state: 'open', draft: s.draft ?? false, node_id: 'N', title: s.title ?? 'T', head: { sha: s.head ?? SHA1, ref: 'feat/x', repo: { full_name: 'o/r' } }, base: { ref: 'master' }, labels: [{ name: 'ready-to-ship' }], mergeable: true, mergeable_state: 'clean' });

test('draft se označí jako ready, titulek dostane [docs-skip] z commitu, větev aktuální → ok', async () => {
  const s = { draft: true, commits: ['x [docs-skip] zápis otisků po nasazení z notebooku'], title: 'Titulek' };
  s.pull = basePull(s);
  const gh = fake(s);
  const r = await preparePr(gh, cfg, 7, { verifiedSha: SHA1, sleepFn: async () => {} });
  assert.equal(r.ok, true);
  assert.equal(r.sha, SHA1);
  assert.ok(gh.log.some((l) => l[0] === 'GRAPHQL'));
  assert.equal(s.title, 'Titulek [docs-skip] zápis otisků po nasazení z notebooku');
});

test('větev pozadu za masterem → update-branch a nová hlavička', async () => {
  const s = { behind: 3, commits: [] };
  s.pull = () => ({ ...basePull(s)(), head: { sha: s.head ?? SHA1, ref: 'feat/x', repo: { full_name: 'o/r' } } });
  const gh = fake(s);
  const r = await preparePr(gh, cfg, 7, { verifiedSha: SHA1, verifyMergeTree: async () => ({ ok: true }), sleepFn: async () => {} });
  assert.equal(r.ok, true);
  assert.equal(r.sha, SHA2);
});

test('konflikt při update-branch → ok:false s důvodem', async () => {
  const s = { behind: 1, conflict: true, commits: [] };
  s.pull = basePull(s);
  const r = await preparePr(fake(s), cfg, 7, { verifiedSha: SHA1, sleepFn: async () => {} });
  assert.equal(r.ok, false);
  assert.match(r.reason, /konflikt/);
});

test('PR z forku a PR bez štítku se nezpracují', async () => {
  const s = { commits: [] };
  s.pull = () => ({ ...basePull(s)(), head: { sha: SHA1, ref: 'x', repo: { full_name: 'cizi/fork' } } });
  assert.match((await preparePr(fake(s), cfg, 7, { verifiedSha: SHA1 })).reason, /fork/);
  s.pull = () => ({ ...basePull(s)(), labels: [] });
  const r = await preparePr(fake(s), cfg, 7, { verifiedSha: SHA1 });
  assert.equal(r.ok, false);
  assert.equal(r.quiet, true);
});

test('merge: squash s `sha` a předmětem „titulek (#N)“; hlavička změněná po bráně → odmítne', async () => {
  const s = { commits: [], title: 'Titulek [docs-skip] a b c d e' };
  s.pull = basePull(s);
  const gh = fake(s);
  const ok = await mergePr(gh, 7, SHA1);
  assert.equal(ok.ok, true);
  const put = gh.log.find((l) => l[0] === 'PUT' && l[1] === '/pulls/7/merge');
  assert.deepEqual(put[2], { sha: SHA1, merge_method: 'squash', commit_title: 'Titulek [docs-skip] a b c d e (#7)', commit_message: '' });
  const s2 = { commits: [], head: SHA2 }; s2.pull = basePull(s2);
  const bad = await mergePr(fake(s2), 7, SHA1);
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /hlavička PR se změnila/);
});

test('merge: GitHub odmítne (409) → ok:false', async () => {
  const s = { commits: [], mergeStatus: 409 }; s.pull = basePull(s);
  const r = await mergePr(fake(s), 7, SHA1);
  assert.equal(r.ok, false);
  assert.match(r.reason, /HTTP 409/);
});

const WF_403 = 'refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission';

test('403 „without workflows permission“ → deferred, ne ship-blocked', async () => {
  const s = { behind: 1, deny: WF_403, commits: [] };
  s.pull = basePull(s);
  const r = await preparePr(fake(s), cfg, 7, { verifiedSha: SHA1, sleepFn: async () => {} });
  assert.equal(r.ok, false);
  assert.equal(r.deferred, true);
  assert.equal(r.reason, 'odloženo (workflow, ruční update-branch)');
});

test('jiná 403 a konflikt 422 → dál běžné ship-blocked (ne deferred)', async () => {
  for (const st of [{ deny: 'Resource not accessible by integration' }, { conflict: true }]) {
    const s = { behind: 1, commits: [], ...st };
    s.pull = basePull(s);
    const r = await preparePr(fake(s), cfg, 7, { verifiedSha: SHA1, sleepFn: async () => {} });
    assert.equal(r.ok, false);
    assert.ok(!r.deferred);
  }
});

test('deferPr: jeden komentář s postupem a značkou, štítky se nemění; druhý běh nepíše nic', async () => {
  const s = { pull: () => ({}) };
  const gh = fake(s);
  assert.deepEqual(await deferPr(gh, 7, 'https://run'), { commented: true });
  assert.equal(gh.log.length > 0 && gh.log.every((l) => l[1] === '/issues/7/comments' || l[1].endsWith('/comments')), true);   // žádný štítek, žádný DELETE
  const post = gh.log.find((l) => l[0] === 'POST');
  assert.match(post[2].body, /gh pr update-branch 7/);
  assert.match(post[2].body, /Pak ji kapitán vezme v dalším běhu/);
  assert.ok(post[2].body.includes(DEFER_MARK));
  assert.match(post[2].body, /Generated by \[Claude Code\]/);
  const gh2 = fake({ pull: () => ({}), comments: [{ body: post[2].body }] });
  assert.deepEqual(await deferPr(gh2, 7, 'https://run'), { commented: false });
  assert.ok(!gh2.log.some((l) => l[0] === 'POST'));
});

test('TG-1 souhrn (VLAK-DROBNE-1, 9): odložené PR nese krátký důvod (shortWhy pro deferred), plný jde do detailu', () => {
  const t = (reason) => captainParts({ window: 'noon', results: [{ n: 9, status: 'deferred', reason }] }).text;
  assert.equal(t('odloženo (workflow, identita s právem workflows není připravená)'), '🟡 #9 odloženo (cesta workflow není nastavená) → napište to své AI');
  assert.equal(t('odloženo (workflow; master se během čekání na schválení pohnul o 2 commit(ů): x)'), '🟡 #9 odloženo (master se pohnul během čekání) → napište to své AI');
  assert.equal(t('v okně smí být nejvýš 1 PR se změnou workflow (schvaluje vlastník) — odloženo na další okno'), '🟡 #9 odloženo (v okně už je jiné PR s workflow) → napište to své AI');
  assert.equal(t(undefined), '🟡 #9 odloženo (mění workflow) → napište to své AI');
});

test('TG-1 souhrn: deferred (workflow) je 🟡 jedna akce, důvod jen v detailu', () => {
  const p = captainParts({ window: 'noon', results: [{ n: 428, status: 'deferred', reason: 'odloženo (workflow, ruční update-branch)' }] });
  assert.equal(p.text, '🟡 #428 odloženo (mění workflow) → napište to své AI');
  assert.match(p.detail, /odloženo 1/);
  assert.match(p.detail, /#428 — odloženo \(workflow, ruční update-branch\)/);
});

test('blockPr: štítek ship-blocked, sundá ready-to-ship, komentář s důvodem a podpisem', async () => {
  const gh = fake({ pull: () => ({ draft: false, node_id: 'N7', head: { sha: 'a'.repeat(40) } }) });
  await blockPr(gh, cfg, 7, 'brána červená', 'https://run');
  assert.deepEqual(gh.log[0], ['POST', '/issues/7/labels', { labels: ['ship-blocked'] }]);
  assert.equal(gh.log[1][0], 'DELETE');
  // SMYČKA-1: PR zpět do draftu, komentář nese značku s posouzenou hlavou a postup „push → štítek dolů → Recenzent“
  assert.deepEqual(gh.log.find((c) => c[0] === 'GRAPHQL'), ['GRAPHQL', { id: 'N7' }]);
  const body = gh.log.find((c) => c[0] === 'POST' && c[1] === '/issues/7/comments')[2].body;
  assert.match(body, /brána červená/);
  assert.ok(body.startsWith(`<!-- captain:blocked sha=${'a'.repeat(40)} -->`));
  assert.match(body, /PR je zpět v draftu/);
  assert.match(body, /teamwain-unblock-on-push\.yml/);
  assert.match(body, /Generated by \[Claude Code\]/);
});

test('blockPr: komentář kapitána v jazyce projektu (en), bez jazyka beze změny (T7r)', async () => {
  const mk = () => fake({ pull: () => ({ draft: false, node_id: 'N7', head: { sha: 'a'.repeat(40) } }) });
  const bodyOf = (gh) => gh.log.find((c) => c[0] === 'POST' && c[1] === '/issues/7/comments')[2].body;
  const en = mk();
  await blockPr(en, cfg, 7, 'gate red', 'https://run', { lang: 'en' });
  assert.match(bodyOf(en), /🚫 The merge captain did not take this PR into the window\.\n\n\*\*Reason:\*\* gate red\n\nRun: https:\/\/run\n/);
  const cs = mk();
  await blockPr(cs, cfg, 7, 'brána červená', 'https://run');
  assert.match(bodyOf(cs), /🚫 Kapitán sloučení tohle PR do okna nevzal\.\n\n\*\*Důvod:\*\* brána červená\n\nBěh: https:\/\/run\n/);
});

test('TG-1 zprávy do kanálu oznámení: kapitán a okno', () => {
  const m = captainMessage({ window: 'noon', results: [{ n: 1, status: 'merged' }, { n: 2, status: 'blocked', reason: 'konflikt s masterem' }], deferred: [{ number: 3, reason: 'strop' }], runUrl: 'https://run' });
  assert.equal(m, '✅ Kapitán 11:30 — sloučeno 1: #1\n🔴 #2 konflikt s masterem → opraví Opravář, nic nedělejte\nhttps://run');
  const w = windowMessage({ window: 'evening', planned: 12, conclusion: 'success', minutes: 14, actions: ['🟡 Admin funkce (1): /schvaluji deploy-admin 2026-10-16 → pak na serveru „Deploy svc-admin (WIF, AG-C)“'], runUrl: 'https://run' });
  assert.equal(w.split('\n')[0], '✅ Okno 20:00 — nasazeno 12 funkcí (14 min)');
  assert.doesNotMatch(w, /notebook/i);
  assert.equal(w.split('\n').at(-1), 'https://run');
});

// ── CAPTAIN-STALE-WF-1: PR, kterému workflow jen přinesl master → běžná cesta, lokální sloučení v bráně, kontrola masteru ve finish ──
const MASTER = 'd'.repeat(40);
const OWN_WF = ['.github/workflows/ci.yml'];

/** Falešný klient pro PR pozadu za masterem `MASTER`; `masterNow` = master při sloučení. */
function fakeLm({ prFiles = ['functions/a.ts'], masterFiles = OWN_WF, masterNow = MASTER } = {}) {
  const log = [];
  return {
    repo: 'o/r',
    log,
    async call(method, path, body) {
      log.push([method, path, body]);
      if (path === '/pulls/7') return { state: 'open', draft: false, node_id: 'N', title: 'T', head: { sha: SHA1, ref: 'feat/x', repo: { full_name: 'o/r' } }, base: { ref: 'master' }, labels: [{ name: 'ready-to-ship' }], mergeable: true, mergeable_state: 'clean' };
      if (path === '/git/ref/heads/master') return { object: { sha: masterNow } };
      if (path === `/compare/master...${SHA1}`) return { behind_by: 2 };
      if (path === `/compare/${SHA1}...${MASTER}`) return { files: masterFiles.map((filename) => ({ filename })) };
      return {};
    },
    async raw(method, path, body) {
      log.push([method, path, body]);
      if (path === '/pulls/7/update-branch') return { status: 403, data: { message: WF_403 } };
      if (path === '/pulls/7/merge') return { status: 200, data: { sha: 'c'.repeat(40) } };
      return { status: 200, data: {} };
    },
    async paginate(path) { return path.endsWith('/files') ? prFiles.map((filename) => ({ filename })) : []; },
    async graphql() { return {}; },
  };
}
const writes = (gh) => gh.log.filter((l) => l[0] !== 'GET');
const noSleep = async () => {};

test('CAPTAIN-STALE-WF-1 (a): PR bez workflow, master přinesl workflow → bez update-branch, hlava beze změny, výstup mergeMaster', async () => {
  const gh = fakeLm();
  const seen = [];
  const r = await preparePr(gh, cfg, 7, { verifiedSha: SHA1, sleepFn: noSleep, checkLocalMerge: async (x) => { seen.push(x); return { ok: true, tree: 'e'.repeat(40) }; } });
  assert.equal(r.ok, true);
  assert.equal(r.sha, SHA1, 'hlava se nemění → vazba review (review-sha) platí dál');
  assert.equal(r.mergeMaster, MASTER);
  assert.deepEqual(seen, [{ head: SHA1, master: MASTER, ref: 'feat/x' }], 'sloučení se ověří proti PŘIPNUTÉMU SHA masteru');
  assert.deepEqual(writes(gh), [], 'žádný update-branch ani jiný zápis (token s právem workflows není potřeba)');
});

test('CAPTAIN-STALE-WF-1 (a): plán — v sériovém toku master-only PR do běžných slotů, s --batch beze změny', () => {
  const mo = { number: 3, files: ['site/b.txt'], masterWorkflows: true };
  const own = { number: 2, files: OWN_WF, masterWorkflows: true };
  const serial = masterOnlyToNormal([mo, own]);
  assert.equal(needsWorkflowsPath(serial[0]), false);
  assert.equal(serial[0].localMerge, true);
  assert.equal(needsWorkflowsPath(serial[1]), true, 'PR, které workflow samo mění, zůstává na cestě „workflow“');
  assert.deepEqual(masterOnlyToNormal([mo, own], { batch: true }), [mo, own], 'dávka lokální sloučení nemá');
});

test('CAPTAIN-STALE-WF-1 (b): PR samo mění workflow → dál update-branch / cesta „workflow“ (403 tokenem běhu = odloženo jako dřív)', async () => {
  assert.equal(prepareMode({ prChanges: true, masterBrings: true }), 'update-branch');
  assert.equal(prepareMode({ prChanges: false, masterBrings: true, workflowsAllowed: true }), 'update-branch', 'prepare_wf (identita s právem workflows) beze změny');
  assert.equal(prepareMode({ prChanges: false, masterBrings: true }), 'local-merge');
  const gh = fakeLm({ prFiles: OWN_WF });
  const r = await preparePr(gh, cfg, 7, { verifiedSha: SHA1, sleepFn: noSleep, checkLocalMerge: async () => assert.fail('lokální sloučení jen u PR bez vlastní změny workflow') });
  assert.equal(r.deferred, true);
  assert.equal(r.how, 'workflows');
  assert.ok(gh.log.some((l) => l[1] === '/pulls/7/update-branch'));
});

test('CAPTAIN-STALE-WF-1 (c): master se mezi bránou a finish posunul / brána ohlásila jiný master → bez merge (skipped)', async () => {
  const moved = fakeLm({ masterNow: SHA2 });
  const a = await mergePr(moved, 7, SHA1, { testedMaster: MASTER, gateMaster: MASTER });
  assert.equal(a.ok, false);
  assert.equal(a.quiet, true, 'žádný ship-blocked, PR jde znovu v dalším běhu');
  assert.match(a.reason, /master se od brány pohnul/);
  assert.ok(!moved.log.some((l) => l[1] === '/pulls/7/merge'), 'netestovaný strom se nesloučí');
  for (const gateMaster of [null, SHA2]) {
    const gh = fakeLm();
    const b = await mergePr(gh, 7, SHA1, { testedMaster: MASTER, gateMaster });
    assert.equal(b.ok, false);
    assert.match(b.reason, /brána neohlásila/);
    assert.ok(!gh.log.some((l) => l[1] === '/pulls/7/merge'));
  }
  const ok = fakeLm();
  const c = await mergePr(ok, 7, SHA1, { testedMaster: MASTER, gateMaster: MASTER });
  assert.equal(c.ok, true);
  assert.equal(ok.log.find((l) => l[1] === '/pulls/7/merge')[2].merge_method, 'squash');
});

test('CAPTAIN-STALE-WF-1 (d): konflikt lokálního sloučení → odloženo s postupem; kontrola chybí / selže → přeskočeno (fail closed)', async () => {
  const gh = fakeLm();
  const r = await preparePr(gh, cfg, 7, { verifiedSha: SHA1, sleepFn: noSleep, checkLocalMerge: async () => ({ ok: false, conflict: true, files: ['site/x.ts'] }) });
  assert.equal(r.deferred, true);
  assert.equal(r.how, 'local-merge-conflict');
  assert.deepEqual(r.files, ['site/x.ts']);
  assert.deepEqual(writes(gh), []);
  assert.match(deferStep('local-merge-conflict', 7, { files: ['site/x.ts'], defaultBranch: 'main' }), /git merge origin\/main/);
  for (const checkLocalMerge of [null, async () => { throw new Error('síť'); }, async () => ({ ok: false, reason: 'x' })]) {
    const q = await preparePr(fakeLm(), cfg, 7, { verifiedSha: SHA1, sleepFn: noSleep, checkLocalMerge });
    assert.equal(q.ok, false);
    assert.equal(q.quiet, true);
    assert.ok(!q.mergeMaster);
  }
});

test('CAPTAIN-STALE-WF-1 (d): localMergeCheck nad skutečným gitem — konflikt pozná, čisté sloučení vrátí strom', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lm-'));
  try {
    const git = makeGit(dir);
    const commit = (file, text, msg) => { writeFileSync(join(dir, file), text); git(['add', '.']); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', msg]); return git(['rev-parse', 'HEAD']).stdout.trim(); };
    git(['init', '-q', '-b', 'master']);
    commit('a.txt', 'base\n', 'base');
    git(['checkout', '-qb', 'pr']);
    const head = commit('a.txt', 'pr\n', 'pr');
    git(['checkout', '-q', 'master']);
    const conflicting = commit('a.txt', 'master\n', 'm1');
    const c = localMergeCheck(git, { head, master: conflicting });
    assert.deepEqual([c.ok, c.conflict, c.files], [false, true, ['a.txt']]);
    git(['reset', '-q', '--hard', 'HEAD~1']);
    const clean = commit('b.txt', 'x\n', 'm2');
    const k = localMergeCheck(git, { head, master: clean });
    assert.equal(k.ok, true);
    assert.match(k.tree, /^[0-9a-f]{40}$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CAPTAIN-STALE-WF-1 (e): master workflow nepřinesl / SHA masteru nejde přečíst → update-branch jako dřív', async () => {
  for (const over of [{ masterFiles: ['site/y.ts'] }, { masterNow: 'není-sha' }]) {
    const gh = fakeLm(over);
    const r = await preparePr(gh, cfg, 7, { verifiedSha: SHA1, sleepFn: noSleep, checkLocalMerge: async () => assert.fail('bez lokálního sloučení') });
    assert.ok(gh.log.some((l) => l[1] === '/pulls/7/update-branch'));
    assert.ok(!r.mergeMaster);
  }
});

test('merge + vetoCheck (VETO-B2-5): až po kontrole hlavy, před PUT; block → ship-blocked, quiet / výjimka → quiet; captain-finish --workflows bez veta', async () => {
  const run = async (v, head) => { const s = { commits: [], head }; s.pull = basePull(s); const gh = fake(s); const calls = []; const r = await mergePr(gh, 7, SHA1, { vetoCheck: async (a) => { calls.push([a, gh.log.some((l) => l[0] === 'PUT')]); if (v instanceof Error) throw v; return v; } }); return { r, calls, put: gh.log.some((l) => l[0] === 'PUT') }; };
  assert.deepEqual((await run({ ok: false, block: true, reason: 'x' }, SHA2)).calls, [], 'změněná hlava → vetoCheck se nevolá');
  const ok = await run({ ok: true }); assert.equal(ok.r.ok, true); assert.deepEqual(ok.calls, [[{ n: 7, sha: SHA1 }, false]]);
  const b = await run({ ok: false, block: true, reason: 'veto vlastníka' }); assert.equal(b.put, false); assert.deepEqual([b.r.reason, b.r.quiet], ['veto: veto vlastníka', undefined]);
  for (const v of [{ ok: false, quiet: true, reason: 'q' }, { ok: false }, null, new Error('boom')]) { const q = await run(v); assert.equal(q.put, false); assert.equal(q.r.quiet, true); assert.match(q.r.reason, /^veto: /); }
});
