// T2r2 (new, no upstream counterpart): the veto interface of `reviewPr` (VETO-B2-4) and the label-on-tap helpers (TAP-STITEK-1).
// The Reviewer signature itself (recenzent-sign, veto-paths, b-veto*) is step T2v: here only the interface — a signature without an installed
// verifier (`vetoOk` missing) must never be accepted (fail closed). Real temp git repo, fake GitHub, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewPr } from '#core/approval/review-verify.mjs';
import { tapActor, tapLabel, applyTap, B_CONTEXT } from '#core/approval/b-approval.mjs';
import { reviewMark, REVIEW_CONTEXT } from '#core/approval/review-record.mjs';
import { cfg, BASE, REVIEW_KEY, status, reviewGh, repoWithPr, pullOf, KEY, SHA, NOW, CFG, TAP_URL, RUN, NONCE, OWNER, pendingFor } from './helpers.mjs';

const BAD = { level: 'B', reasons: ['scripts/ops/x.mjs patří mezi citlivé cesty (scripts/ops/**)'] };

function ctx(r, over = {}) {
  return {
    gh: reviewGh({ commits: [r.x], statuses: { [r.x]: [status(r.x)] }, pull: pullOf(r.x) }), git: r.git, cfg: { ...cfg, riskB: { requireTap: true } },
    defaultBranch: BASE, key: REVIEW_KEY, planRisk: { 7: 'B' }, riskConfig: {}, computeRisk: async () => BAD, ...over,
  };
}

test('T2r2: podpis Recenzenta bez ověřovatele (vetoOk chybí) = zamítnuto — riziko B bez klepnutí čeká (defer), nikdy accept', async () => {
  const r = repoWithPr();
  try {
    const d = await reviewPr(ctx(r, { tapOk: async () => false }), 7);
    assert.equal(d.kind, 'defer');
    assert.match(d.reason, /čeká na schválení B/);
    // Even a hand-made object that looks like a signature result does nothing without the verifier function.
    const sneaky = await reviewPr(ctx(r, { tapOk: async () => false, vetoOk: 'yes' }), 7);
    assert.equal(sneaky.kind, 'defer', 'vetoOk, který není funkce, se ignoruje');
  } finally { r.cleanup(); }
});

test('T2r2: vetoOk přijme B jen s platným { t, nb } (celá čísla) na ověřené hlavě; klepnutí má přednost; veto v řetězu ověřovatele ani nezavolá', async () => {
  const r = repoWithPr();
  try {
    const calls = [];
    const vetoOk = (res) => async (...a) => { calls.push(a); return res; };
    const ok = await reviewPr(ctx(r, { tapOk: async () => false, vetoOk: vetoOk({ t: 3, nb: 1 }) }), 7);
    assert.deepEqual([ok.kind, ok.tapped, ok.vetoed], ['accept', false, { t: 3, nb: 1 }]);
    assert.deepEqual(calls[0].slice(0, 2), [7, r.x], 'volá se s PR a ověřenou hlavou');
    for (const bad of [null, undefined, {}, { t: '3', nb: 1 }, { t: 3.5, nb: 1 }, { t: 3 }, { t: 1e21, nb: 1 }]) {
      assert.equal((await reviewPr(ctx(r, { tapOk: async () => false, vetoOk: vetoOk(bad) }), 7)).kind, 'defer', JSON.stringify(bad));
    }
    calls.length = 0;
    const tapped = await reviewPr(ctx(r, { tapOk: async () => true, vetoOk: vetoOk({ t: 3, nb: 1 }) }), 7);
    assert.deepEqual([tapped.kind, tapped.tapped, tapped.vetoed, calls.length], ['accept', true, undefined, 0], 'klepnutí má přednost, ověřovatel se nevolá');
    // A veto (b-reject / Zamítnout) anywhere in the chain: the verifier is not even asked.
    const g = reviewGh({ commits: [r.x], statuses: { [r.x]: [status(r.x), { context: B_CONTEXT, state: 'failure', description: 'x', created_at: '2026-10-20T10:00:00Z', creator: { login: 'github-actions[bot]' } }] }, pull: pullOf(r.x) });
    const vetoed = await reviewPr(ctx(r, { gh: g, tapOk: async () => false, vetoOk: vetoOk({ t: 3, nb: 1 }) }), 7);
    assert.equal(vetoed.kind, 'defer');
    assert.equal(calls.length, 0);
    // Risk A needs no tap and no verifier.
    const a = await reviewPr(ctx(r, { computeRisk: async () => ({ level: 'A', reasons: ['ok'] }), planRisk: { 7: 'A' }, vetoOk: vetoOk({ t: 3, nb: 1 }) }), 7);
    assert.equal(a.kind, 'accept');
  } finally { r.cleanup(); }
});

test('TAP-STITEK-1: tapActor — jen GITHUB_ACTOR z trust.actors a (je-li) shodný GITHUB_TRIGGERING_ACTOR; jinak null', () => {
  const trust = { actors: [OWNER] };
  assert.equal(tapActor({ GITHUB_ACTOR: OWNER }, trust), OWNER);
  assert.equal(tapActor({ GITHUB_ACTOR: OWNER, GITHUB_TRIGGERING_ACTOR: OWNER }, trust), OWNER);
  assert.equal(tapActor({ GITHUB_ACTOR: OWNER, GITHUB_TRIGGERING_ACTOR: 'evil' }, trust), null);
  assert.equal(tapActor({ GITHUB_ACTOR: 'evil' }, trust), null);
  assert.equal(tapActor({}, trust), null);
  assert.equal(tapActor({ GITHUB_ACTOR: OWNER }, { actors: [] }), null, 'prázdné trust.actors = nikdo');
});

/** Fake client for the label path: records posts / deletes, the head of PR 7 can move. */
function labelGh({ head = SHA, statuses = {} } = {}) {
  const posted = [], calls = [], st = { ...statuses };
  const self = {
    repo: 'acme/demo', posted, calls, st,
    async paginate(path) { return self.call('GET', path); },
    async raw(method, path) { calls.push([method, path]); return { status: 204 }; },
    async call(method, path, body) {
      calls.push([method, path]);
      if (method === 'GET' && /^\/pulls\/7$/.test(path)) return { state: 'open', head: { sha: self.head } };
      const sm = /^\/commits\/([0-9a-f]{40})\/statuses/.exec(path);
      if (method === 'GET' && sm) return st[sm[1]] ?? [];
      const wm = /^\/statuses\/([0-9a-f]{40})$/.exec(path);
      if (method === 'POST' && wm) { posted.push({ sha: wm[1], ...body }); st[wm[1]] = [{ ...body, created_at: new Date(NOW).toISOString(), creator: { login: 'github-actions[bot]' } }, ...(st[wm[1]] ?? [])]; return {}; }
      if (method === 'POST') { posted.push({ path, ...body }); return {}; }
      throw new Error(`neočekávané ${method} ${path}`);
    },
    head,
  };
  return self;
}

test('TAP-STITEK-1: tapLabel zapíše záznam review-sha za aktéra a štítek ready; změna hlavy během klepnutí → štítek zase dolů (false)', async () => {
  const gh = labelGh();
  assert.equal(await tapLabel(gh, CFG, { n: 7, sha: SHA, key: KEY, actor: OWNER }), true);
  const rec = gh.posted.find((p) => p.context === REVIEW_CONTEXT);
  assert.equal(rec.sha, SHA);
  assert.match(rec.description, new RegExp(`by=${OWNER} · r=${reviewMark(KEY, { n: 7, sha: SHA, login: OWNER })}`));
  assert.deepEqual(gh.posted.find((p) => p.path === '/issues/7/labels').labels, [CFG.labels.ready]);
  const moved = labelGh();
  moved.head = 'c'.repeat(40);
  assert.equal(await tapLabel(moved, CFG, { n: 7, sha: SHA, key: KEY, actor: OWNER }), false);
  assert.ok(moved.calls.some(([m, p]) => m === 'DELETE' && p === `/issues/7/labels/${CFG.labels.ready}`));
});

test('TAP-STITEK-1: applyTap dá štítek jen s aktérem z trust.actors A s kladným labelOk; bez labelOk (výchozí) nikdy', async () => {
  const run = async (extra) => {
    const gh = labelGh({ statuses: { [SHA]: [pendingFor({ n: 7, sha: SHA })] } });
    const r = await applyTap(gh, CFG, { action: 'approve', prs: [7], run: RUN, nonce: NONCE, key: KEY, now: NOW, runUrl: TAP_URL, ...extra });
    return { r, gh, labelled: gh.posted.some((p) => p.path === '/issues/7/labels') };
  };
  const dflt = await run({ actor: OWNER });
  assert.deepEqual([dflt.r.done, dflt.r.labeled, dflt.labelled], [[7], [], false], 'výchozí labelOk = false');
  const yes = await run({ actor: OWNER, labelOk: async () => true });
  assert.deepEqual([yes.r.done, yes.r.labeled, yes.labelled], [[7], [7], true]);
  const evil = await run({ actor: 'evil', labelOk: async () => true });
  assert.deepEqual([evil.r.done, evil.r.labeled, evil.labelled], [[7], [], false], 'cizí aktér štítek nedá, schválení zůstává');
  const boom = await run({ actor: OWNER, labelOk: async () => { throw new Error('HTTP 502'); } });
  assert.deepEqual([boom.r.done, boom.r.labeled], [[7], []]);
  assert.match(boom.r.dropped[0].reason, /štítek ne \(HTTP 502\)/);
  const no = await run({ actor: OWNER, labelOk: async () => false });
  assert.deepEqual([no.r.labeled, no.labelled], [[], false]);
});
