// Ported from <upstream> scripts/release/__tests__/captain-review.test.mjs (SHIP-SHA-1: job `verify` decision for one PR — reviewPr). The workflow-shape tests of that file move
// with the templates (T2c2b3), the batch script with #23. Port: `defaultBranch` is an explicit argument (main), fixtures from ./helpers.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewPr } from '#core/approval/review-verify.mjs';
import { cfg, REVIEW_KEY, status, reviewGh, repoWithPr, pullOf, BASE, OWNER } from './helpers.mjs';

const AOK = { level: 'A', reasons: ['ok'] };
const BAD = { level: 'B', reasons: ['core/x.mjs is a sensitive path'] };
/** Context of reviewPr: fake GitHub with the PR, a real git repo, the risk injected. */
function ctx(r, { pull, risk = AOK, planRisk = { 7: 'A' }, riskCfg = cfg, statuses, fetchObjects } = {}) {
  const sha = pull?.head?.sha ?? r.x;
  const gh = reviewGh({ commits: [r.x, sha], statuses: statuses ?? { [r.x]: [status(r.x)] }, pull: pull ?? pullOf(r.x) });
  return { gh, git: r.git, cfg: riskCfg, defaultBranch: BASE, key: REVIEW_KEY, planRisk, riskConfig: {}, computeRisk: async () => risk, fetchObjects, vetoOk: undefined };
}

test('bod 1: zavřené PR, fork, základ jiný než master a sundaný štítek = `skip` (tiše), NIKDY `accept` bez ověřené hlavy', async () => {
  const r = repoWithPr();
  try {
    for (const [over, why] of [
      [{ state: 'closed' }, /už není otevřené/],
      [{ head: { sha: r.x, ref: 'feat', repo: { full_name: 'cizi/fork' } } }, /fork/],
      [{ base: { ref: 'release' } }, new RegExp(`základ není ${BASE}`)],
      [{ labels: [] }, new RegExp(`štítek ${cfg.labels.ready} byl mezitím sundán`)],
    ]) {
      const o = await reviewPr(ctx(r, { pull: pullOf(r.x, over) }), 7);
      assert.equal(o.kind, 'skip', JSON.stringify(over));
      assert.match(o.reason, why);
      assert.notEqual(o.kind, 'accept');
    }
  } finally { r.cleanup(); }
});

test('reviewPr: zrevidované SHA + shodné riziko → accept s ověřenou hlavou; push po štítku → reject `changed`; bez záznamu → reject `missing`', async () => {
  const r = repoWithPr();
  try {
    const ok = await reviewPr(ctx(r), 7);
    assert.deepEqual([ok.kind, ok.sha, ok.by, ok.via, ok.risk.level], ['accept', r.x, OWNER, 'reviewed', 'A']);
    const pushed = r.commit({ 'src/feature.ts': 'export const f = 2;\n' }, 'po review');
    const ch = await reviewPr({ ...ctx(r), gh: reviewGh({ commits: [r.x, pushed], statuses: { [r.x]: [status(r.x)] }, pull: pullOf(pushed) }) }, 7);
    assert.equal(ch.kind, 'reject');
    assert.equal(ch.rejectKind, 'changed');
    assert.equal(ch.sha, pushed);
    assert.equal(ch.title, 'SHIP-SHA-1 x');
    const miss = await reviewPr(ctx(r, { statuses: {} }), 7);
    assert.deepEqual([miss.kind, miss.rejectKind], ['reject', 'missing']);
  } finally { r.cleanup(); }
});

test('bod 3: push H2 s novým štítkem — plán viděl A, ověřené SHA je B → `defer` (štítek zůstává); requireTap + B → `defer`; shoda → accept', async () => {
  const r = repoWithPr();
  try {
    const changed = await reviewPr(ctx(r, { risk: BAD, planRisk: { 7: 'A' } }), 7);
    assert.equal(changed.kind, 'defer');
    assert.match(changed.reason, /riziko se po plánu změnilo/);
    const tapCfg = { ...cfg, riskB: { requireTap: true } };
    const offCfg = { ...cfg, riskB: { requireTap: false } };
    const tap = await reviewPr(ctx(r, { risk: BAD, planRisk: { 7: 'B' }, riskCfg: tapCfg }), 7);
    assert.equal(tap.kind, 'defer');
    assert.match(tap.reason, /čeká na schválení B/);
    assert.equal((await reviewPr(ctx(r, { risk: AOK, planRisk: { 7: 'A' }, riskCfg: tapCfg }), 7)).kind, 'accept');
    assert.equal((await reviewPr(ctx(r, { risk: BAD, planRisk: { 7: 'B' }, riskCfg: offCfg }), 7)).kind, 'accept', 'B bez requireTap jde dál');
  } finally { r.cleanup(); }
});

test('bod 3: riziko se počítá nad OVĚŘENÝM SHA (pull.head.sha), ne nad hlavou z plánu', async () => {
  const r = repoWithPr();
  try {
    const seen = [];
    const c = ctx(r);
    c.computeRisk = async (gh, pull) => { seen.push(pull.head.sha); return AOK; };
    const o = await reviewPr(c, 7);
    assert.deepEqual(seen, [o.sha]);
  } finally { r.cleanup(); }
});

test('bod 6: chyba sítě při donačtení objektů nebo výpadek API = VÝJIMKA (PR se přeskočí, štítek zůstane), ne reject', async () => {
  const r = repoWithPr();
  try {
    r.git(['checkout', '-q', BASE]);
    r.commit({ 'other.md': 'm\n' }, 'main moved');
    r.git(['update-ref', `refs/remotes/origin/${BASE}`, BASE]);
    r.git(['checkout', '-q', 'feat']);
    r.git(['merge', '-q', '--no-edit', BASE]);
    const h = r.git(['rev-parse', 'HEAD']).stdout.trim();
    const c = ctx(r, { pull: pullOf(h), fetchObjects: () => { throw new Error('fetch selhal: Could not resolve host'); } });
    c.gh = reviewGh({ commits: [r.x, h], statuses: { [r.x]: [status(r.x)] }, pull: pullOf(h) });
    await assert.rejects(() => reviewPr(c, 7), /Could not resolve host/);
    const c2 = ctx(r);
    c2.gh = { ...c2.gh, async paginate() { throw new Error('HTTP 502'); } };
    await assert.rejects(() => reviewPr(c2, 7), /HTTP 502/);
  } finally { r.cleanup(); }
});
