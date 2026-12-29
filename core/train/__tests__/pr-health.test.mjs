// PR conflict watcher (core/train/pr-health.mjs) — node --test, no network. GitHub is a fake fetch under the real ghClient (pattern of master-health.test.mjs), the notify channel is a spy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ghClient } from '#core/github/gh.mjs';
import { convertToDraft } from '#core/train/captain.mjs';
import { prHealthConfig, candidate, verdictOf, conflictComment, alreadyCommented, CONFLICT_MARK, summaryDetail, run } from '#core/train/pr-health.mjs';

// Fixtures of the PR-repair data and the train labels (the CLI reads them from the default branch).
const cfg = prHealthConfig(
  { labels: { needsRebase: 'needs-rebase', needsHuman: 'needs-human', opravarAttempts: ['opravar-1', 'opravar-2'], dorovnaniAttempts: ['dorovnani-1', 'dorovnani-2'] }, ignore: { titleTags: ['[CVIČNÝ]'], numbers: [469] }, mergeableRetry: { retries: 3, delayMs: 5000 } },
  { labels: { ready: 'ready-to-ship', blocked: 'ship-blocked' } },
);
const MASTER = 'a'.repeat(40);
const MASTER2 = 'b'.repeat(40);
const json = (data, status = 200) => new Response(data == null ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const pr = (number, labels, extra = {}) => ({ number, state: 'open', title: `PR ${number}`, labels: labels.map((name) => ({ name })), head: { repo: { full_name: 'o/r' } }, ...extra });

/** Fake GitHub. sc = { open: [PR], states: { n: ['unknown', 'dirty'] } (successive answers of GET /pulls/n), comments: { n: [{ body }] }, master, status: { 'METHOD /path': HTTP } } */
function fakeGithub(sc = {}) {
  const calls = [];
  const asked = {};
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method ?? 'GET';
    const path = u.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '');
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path, body });
    const forced = sc.status?.[`${method} ${path}`];
    if (forced) return json({ message: 'forced' }, forced);
    let m;
    if (method === 'GET' && path === '/branches/master') return json({ commit: { sha: sc.master ?? MASTER } });
    if (method === 'POST' && path === '/graphql') return sc.graphqlFail ? json({ message: 'Resource not accessible' }, 403) : json({ data: { convertPullRequestToDraft: { pullRequest: { isDraft: true } } } });
    if (method === 'GET' && path === '/pulls') return json(u.searchParams.get('page') === '1' ? (sc.open ?? []) : []);
    if (method === 'GET' && (m = path.match(/^\/pulls\/(\d+)$/))) {
      const seq = sc.states?.[m[1]] ?? ['clean'];
      const i = asked[m[1]] = (asked[m[1]] ?? -1) + 1;
      const st = seq[Math.min(i, seq.length - 1)];
      return json({ number: Number(m[1]), mergeable_state: st === 'null' ? null : st });
    }
    if (method === 'GET' && path.startsWith('/labels/')) return json({ name: 'x' });
    if (method === 'POST' && (m = path.match(/^\/issues\/(\d+)\/labels$/))) return json([]);
    if (method === 'DELETE' && /^\/issues\/\d+\/labels\//.test(path)) return json(null, sc.deleteStatus ?? 200);
    if (method === 'GET' && (m = path.match(/^\/issues\/(\d+)\/comments$/))) return json(u.searchParams.get('page') === '1' ? (sc.comments?.[m[1]] ?? []) : []);
    if (method === 'POST' && /^\/issues\/\d+\/comments$/.test(path)) return json({}, 201);
    return json({ message: 'unexpected' }, 418);
  };
  const gh = ghClient({ token: 't', repo: 'o/r', fetchImpl, retries: 0 });
  const writes = () => calls.filter((c) => c.method !== 'GET');
  return { gh, calls, writes, asked };
}
const fakeNotify = () => { const sent = []; return { sent, send: async (text, opts = {}) => { sent.push(text); void opts; } }; };
const quiet = () => {};
const noSleep = async () => {};
const go = (g, tg, extra = {}) => run({ gh: g.gh, cfg, branch: 'master', send: tg.send, sleep: noSleep, log: quiet, runUrl: 'https://github.com/o/r/actions/runs/9', ...extra });

test('konstanty: štítky z jednoho místa (pr-repair.json + release-train.json), limit 3 opakování, #469 mezi ignorovanými', () => {
  assert.equal(cfg.ready, 'ready-to-ship');
  assert.equal(cfg.blocked, 'ship-blocked');
  assert.equal(cfg.needsRebase, 'needs-rebase');
  assert.equal(cfg.needsHuman, 'needs-human');
  assert.deepEqual(cfg.opravarAttempts, ['opravar-1', 'opravar-2']);
  assert.equal(cfg.retries, 3);
  assert.ok(cfg.ignoreNumbers.includes(469));
  assert.ok(cfg.ignoreTitleTags.includes('[CVIČNÝ]'));
});

test('výběr PR: jen ready-to-ship, ne cvičné, ne fork', () => {
  assert.equal(candidate(pr(1, ['ready-to-ship']), cfg, 'o/r').ok, true);
  assert.equal(candidate(pr(2, ['ship-blocked']), cfg, 'o/r').ok, false);
  assert.equal(candidate(pr(469, ['ready-to-ship']), cfg, 'o/r').ok, false);
  assert.equal(candidate(pr(5, ['ready-to-ship'], { title: '[CVIČNÝ] zkouška' }), cfg, 'o/r').ok, false);
  assert.equal(candidate(pr(6, ['ready-to-ship'], { head: { repo: { full_name: 'cizi/r' } } }), cfg, 'o/r').ok, false);
  assert.equal(verdictOf('dirty'), 'conflict');
  for (const s of ['unknown', null, undefined]) assert.equal(verdictOf(s), 'unknown');
  for (const s of ['behind', 'clean', 'blocked', 'unstable', 'has_hooks']) assert.equal(verdictOf(s), 'ok');
});

test('dirty → + needs-rebase, − ready-to-ship, komentář se SHA masteru, oznámení s čísly PR', async () => {
  const g = fakeGithub({ open: [pr(475, ['ready-to-ship']), pr(481, ['ready-to-ship']), pr(490, ['ready-to-ship'])], states: { 475: ['dirty'], 481: ['dirty'], 490: ['behind'] } });
  const tg = fakeNotify();
  const r = await go(g, tg);
  assert.deepEqual(r.moved, [475, 481]);
  const w = g.writes().map((c) => `${c.method} ${c.path}`);
  assert.deepEqual(w, [
    'POST /issues/475/labels', 'DELETE /issues/475/labels/ready-to-ship', 'POST /issues/475/comments',
    'POST /issues/481/labels', 'DELETE /issues/481/labels/ready-to-ship', 'POST /issues/481/comments',
  ]);
  assert.deepEqual(g.writes()[0].body, { labels: ['needs-rebase'] });
  const comment = g.writes()[2].body.body;
  assert.ok(comment.startsWith(`${CONFLICT_MARK} ${MASTER} -->`));
  assert.match(comment, /🔀 Konflikt s masterem \(master `aaaaaaaa`\) — Dorovnání se spustí samo; po vyřešení dá Chat štítek zpět\./);
  assert.equal(tg.sent.length, 1);
  // TG-1: jeden řádek 🔴 s PR a jednou „akcí“ (nic nedělejte), bez SHA masteru a počtů (ty jsou v souhrnu běhu)
  assert.equal(tg.sent[0], '🔴 Konflikt s masterem: #475 PR, #481 PR → opraví Dorovnání, nic nedělejte\nhttps://github.com/o/r/actions/runs/9'); // „PR“ = první slovo titulku „PR 475“, prošlo kontrolou kódu
  assert.ok(!/@/.test(tg.sent[0]), 'žádné osobní údaje');
  assert.match(summaryDetail({ moved: [475, 481], totalConflicts: 2, masterSha: 'a'.repeat(40) }), /Celkem otevřených PR se štítkem needs-rebase: 2/);
});

test('behind / clean: žádný zápis, žádné oznámení', async () => {
  const g = fakeGithub({ open: [pr(1, ['ready-to-ship']), pr(2, ['ready-to-ship'])], states: { 1: ['behind'], 2: ['clean'] } });
  const tg = fakeNotify();
  const r = await go(g, tg);
  assert.deepEqual(r.moved, []);
  assert.equal(g.writes().length, 0);
  assert.equal(tg.sent.length, 0);
});

test('unknown → čeká a ptá se znovu; po 3 opakováních bez výsledku přeskočí', async () => {
  const slept = [];
  const g = fakeGithub({ open: [pr(10, ['ready-to-ship']), pr(11, ['ready-to-ship'])], states: { 10: ['unknown', 'null', 'dirty'], 11: ['unknown'] } });
  const r = await go(g, fakeNotify(), { sleep: async (ms) => slept.push(ms) });
  assert.deepEqual(r.moved, [10]);
  assert.equal(r.checked.find((c) => c.n === 10).asks, 3);
  assert.equal(r.checked.find((c) => c.n === 11).asks, 4, '1 dotaz + 3 opakování');
  assert.equal(r.checked.find((c) => c.n === 11).state, 'unknown');
  assert.equal(slept.length, 2 + 3);
  assert.ok(slept.every((ms) => ms === cfg.delayMs));
  assert.ok(!g.writes().some((c) => c.path.startsWith('/issues/11/')));
});

test('stejný SHA masteru: štítky ano, druhý komentář ne; nový master = nový komentář', async () => {
  const old = [{ body: conflictComment(MASTER) }];
  // draft: true — převod do draftu se nezkouší; doplněk při jeho selhání hlídá test #1027 níž.
  const g = fakeGithub({ open: [pr(7, ['ready-to-ship', 'needs-rebase'], { draft: true })], states: { 7: ['dirty'] }, comments: { 7: old } });
  await go(g, fakeNotify());
  assert.ok(!g.writes().some((c) => c.path === '/issues/7/comments'));
  assert.ok(alreadyCommented(old, MASTER));
  assert.ok(!alreadyCommented(old, MASTER2));
  const g2 = fakeGithub({ master: MASTER2, open: [pr(7, ['ready-to-ship'])], states: { 7: ['dirty'] }, comments: { 7: old } });
  await go(g2, fakeNotify());
  assert.ok(g2.writes().some((c) => c.path === '/issues/7/comments'));
});

test('PR bez ready-to-ship, cvičné #469 a [CVIČNÝ]: hlídač se na ně ani neptá', async () => {
  const g = fakeGithub({
    open: [pr(1, ['ship-blocked']), pr(2, []), pr(469, ['ready-to-ship']), pr(3, ['ready-to-ship'], { title: '[CVIČNÝ] nácvik' })],
    states: { 1: ['dirty'], 2: ['dirty'], 469: ['dirty'], 3: ['dirty'] },
  });
  const tg = fakeNotify();
  const r = await go(g, tg);
  assert.deepEqual(r.moved, []);
  assert.ok(!g.calls.some((c) => /^\/pulls\/\d+$/.test(c.path)));
  assert.equal(g.writes().length, 0);
  assert.equal(tg.sent.length, 0);
  assert.deepEqual(r.skipped.map((s) => s.n), [3, 469]);
});

test('dry-run: nic nezapíše, nic nepošle', async () => {
  const g = fakeGithub({ open: [pr(475, ['ready-to-ship'])], states: { 475: ['dirty'] } });
  const tg = fakeNotify();
  const r = await go(g, tg, { dryRun: true });
  assert.deepEqual(r.moved, [475]);
  assert.equal(g.writes().length, 0);
  assert.equal(tg.sent.length, 0);
});

test('chyba u jednoho PR neshodí ostatní; chybějící štítek ready-to-ship (404) není chyba', async () => {
  const g = fakeGithub({ open: [pr(1, ['ready-to-ship']), pr(2, ['ready-to-ship'])], states: { 1: ['dirty'], 2: ['dirty'] }, status: { 'POST /issues/1/labels': 403 }, deleteStatus: 404 });
  const r = await go(g, fakeNotify());
  assert.deepEqual(r.moved, [2]);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].n, 1);
});

// PR-STAV-1A (#1004, past 5): konflikt vrátí nedraft PR do draftu (invariant „nedraft = v péči kapitána“); selhání GraphQL štítky nepřeruší.
test('#1004 markConflict: nedraft → draft (convertPullRequestToDraft), komentář to řekne; draft PR se nepřevádí', async () => {
  const g = fakeGithub({ open: [pr(70, ['ready-to-ship'], { draft: false, node_id: 'PR_70' }), pr(71, ['ready-to-ship'], { draft: true, node_id: 'PR_71' })], states: { 70: ['dirty'], 71: ['dirty'] } });
  const r = await go(g, fakeNotify());
  assert.deepEqual(r.moved, [70, 71]);
  const gql = g.calls.filter((c) => c.path === '/graphql');
  assert.equal(gql.length, 1);
  assert.deepEqual(gql[0].body.variables, { id: 'PR_70' });
  assert.match(gql[0].body.query, /convertPullRequestToDraft/);
  const comment70 = g.calls.find((c) => c.method === 'POST' && c.path === '/issues/70/comments');
  assert.match(comment70.body.body, /PR je zpět v draftu/);
});
test('#1004 markConflict: selhání převodu do draftu → štítky a komentář s varováním proběhnou, PR není v errors', async () => {
  const g = fakeGithub({ open: [pr(72, ['ready-to-ship'], { draft: false, node_id: 'PR_72' })], states: { 72: ['dirty'] }, graphqlFail: true });
  const r = await go(g, fakeNotify());
  assert.deepEqual(r.moved, [72]);
  assert.deepEqual(r.errors, []);
  assert.ok(g.calls.some((c) => c.method === 'POST' && c.path === '/issues/72/labels' && c.body.labels.includes('needs-rebase')));
  const comment = g.calls.find((c) => c.method === 'POST' && c.path === '/issues/72/comments');
  assert.match(comment.body.body, /Převod PR do draftu se nepovedl/);
});
test('#1027 markConflict: komentář ke stejnému masteru už je + převod selže → doplněk s varováním v PR, jednou za master', async () => {
  const old = { body: conflictComment(MASTER) };
  const g = fakeGithub({ open: [pr(73, ['ready-to-ship'], { draft: false, node_id: 'PR_73' })], states: { 73: ['dirty'] }, graphqlFail: true, comments: { 73: [old] } });
  await go(g, fakeNotify());
  const posted = g.calls.filter((c) => c.method === 'POST' && c.path === '/issues/73/comments');
  assert.equal(posted.length, 1);
  assert.match(posted[0].body.body, /Převod PR do draftu se nepovedl/);
  assert.ok(posted[0].body.body.includes(`<!-- pr-health:draft-failed ${MASTER} -->`));
  const again = fakeGithub({ open: [pr(73, ['ready-to-ship'], { draft: false, node_id: 'PR_73' })], states: { 73: ['dirty'] }, graphqlFail: true, comments: { 73: [old, posted[0].body] } });
  await go(again, fakeNotify());
  assert.equal(again.calls.filter((c) => c.method === 'POST' && c.path === '/issues/73/comments').length, 0);
  const ok = fakeGithub({ open: [pr(74, ['ready-to-ship'], { draft: false, node_id: 'PR_74' })], states: { 74: ['dirty'] }, comments: { 74: [{ body: conflictComment(MASTER) }] } });
  await go(ok, fakeNotify());
  assert.equal(ok.calls.filter((c) => c.method === 'POST' && c.path === '/issues/74/comments').length, 0, 'převod OK → nic navíc');
});
test('#1004 convertToDraft (sdílí kapitán): draft = true bez volání, bez node_id / graphql = false', async () => {
  const calls = [];
  const gh = { graphql: async (q, v) => { calls.push(v); return {}; } };
  assert.equal(await convertToDraft(gh, { draft: true, node_id: 'x' }), true);
  assert.equal(await convertToDraft(gh, { draft: false }), false);
  assert.equal(await convertToDraft({}, { draft: false, node_id: 'x' }), false);
  assert.equal(await convertToDraft(gh, { draft: false, node_id: 'PR_1' }), true);
  assert.deepEqual(calls, [{ id: 'PR_1' }]);
});
