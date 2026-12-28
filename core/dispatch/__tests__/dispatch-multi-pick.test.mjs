// Ported from <upstream> scripts/ops/__tests__/dispatch-multi-pick.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - T2z-DOLADENI-PARITA-JMENA.
// DISPECER-VICE-ZA-TICK (#1235): several implementations per tick into the free slots - pickDayClaim(limit) + implementatorCandidates(entries). Synthetic issues, no network.
// Port change: the sample project's data (work-helpers.mjs), the owner is the fixture actor, paths of the sample (`src/..`, `core/approval/..` = an Opus-only path); the repair data are work-helpers' upstream values.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { pickDayClaim } from '#core/queue/day-claim.mjs';
import { implementatorCandidates, selectWork } from '../dispatch-work.mjs';
import { ACTORS, OWNER, REPO, labels, loadDispatch, releaseLabels, repair, wq as baseWq } from './work-helpers.mjs';

const cfg = { ...loadDispatch(), repo: REPO };
const NOW = new Date('2026-11-13T10:00:00Z');
const SECTIONS = ['## KONTEXT', '## KROK 0 — stav', '## Kritéria přijetí', '## Ověření v produkci', '## STOP', '## DO NOT', '## REPORT'];
const wqWith = (cap) => ({ ...baseWq, limits: { ...baseWq.limits, maxParallelSessions: cap } });

function body({ touches, shared = '', model = 'sonnet', priority = 2, modelReason = '' }) {
  const head = `label: X\nmodel: ${model}${modelReason ? `\nmodelReason: ${modelReason}` : ''}\npriority: ${priority}\nrisk: A\ntouches: ${touches}${shared ? `\nshared: ${shared}` : ''}\nbudget: 60`;
  return [`<!-- prompt-meta v1\n${head}\n-->`, '', '# název', `MODEL: ${model}`, '', ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
}
const review = (b) => ({ id: 1000, author_association: 'OWNER', user: { login: OWNER }, created_at: '2026-11-13T08:00:00Z', updated_at: '2026-11-13T08:00:00Z', body: ['## REVIZE ZADÁNÍ', '', `- body-sha256: ${bodySha256(b)}`, '- Poslední zahrnutý komentář: žádný', '- Verdikt: **OK**'].join('\n') });
const issue = (number, opts = {}, lbls = ['prompt', 'prompt:pripraveno']) => {
  const b = body({ touches: `src/part${number}.ts`, ...opts });
  return { number, state: 'open', body: b, labels: lbls, author_association: 'OWNER', user: { login: OWNER }, comments: [review(b)] };
};
const snapOf = (issues) => ({ now: NOW, repo: REPO, issues, closedOrMerged: new Set(), prs: [], recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() } });
const keyOf = (i) => `implementator:${i.number}:${bodySha256(i.body)}`;
const waiting = (i) => ({ ts: '2026-11-13T09:50:00Z', mode: 'live', vysledek: 'ceka', druh: 'implementator', target: i.number, key: keyOf(i) });
const targets = (r) => r.candidates.map((c) => c.target);
const cand = (issues, { cap = 6, entries } = {}) => implementatorCandidates(snapOf(issues), { wq: wqWith(cap), releaseLabels, cfg, entries, actors: ACTORS });

describe('pickDayClaim: limit, exclude, kolize vybraných', () => {
  const wq = wqWith(6);
  const pick = (issues, extra = {}) => pickDayClaim(issues, { routineModel: 'sonnet', now: NOW, actors: ACTORS, ...extra }, wq, releaseLabels);
  const many = Array.from({ length: 4 }, (_, k) => issue(10 + k));

  test('bez limit = dnešní chování: jedno issue, number === numbers[0]', () => {
    const r = pick(many);
    assert.equal(r.number, 10);
    assert.deepEqual(r.numbers, [10]);
  });
  test('limit 3 → první 3 podle pořadí fronty', () => {
    assert.deepEqual(pick(many, { limit: 3 }).numbers, [10, 11, 12]);
  });
  test('limit 0 → nic', () => {
    const r = pick(many, { limit: 0 });
    assert.equal(r.number, null);
    assert.deepEqual(r.numbers, []);
  });
  test('exclude přeskočí issue a vezme další (ne nic)', () => {
    assert.deepEqual(pick(many, { limit: 2, exclude: [10] }).numbers, [11, 12]);
  });
  test('dvě kolidující issue → vybráno jen první, druhé se přeskočí a třetí projde', () => {
    const a = issue(20, { touches: 'src/shared-x.ts' });
    const b = issue(21, { touches: 'src/shared-x.ts' });
    const c = issue(22);
    assert.deepEqual(pick([a, b, c], { limit: 3 }).numbers, [20, 22]);
  });
  test('shared: na obou stranách kolizi vypne, jen na jedné ne', () => {
    const both = [issue(30, { touches: 'src/s.ts', shared: 'src/s.ts' }), issue(31, { touches: 'src/s.ts', shared: 'src/s.ts' })];
    assert.deepEqual(pick(both, { limit: 2 }).numbers, [30, 31]);
    const one = [issue(32, { touches: 'src/s.ts', shared: 'src/s.ts' }), issue(33, { touches: 'src/s.ts' })];
    assert.deepEqual(pick(one, { limit: 2 }).numbers, [32]);
  });
});

describe('implementatorCandidates: volná místa a blokovaní kandidáti', () => {
  const eight = Array.from({ length: 8 }, (_, k) => issue(100 + k));

  test('bez entries = přesně dnešní výstup: jedno issue na model', () => {
    assert.deepEqual(targets(cand(eight)), [100]);
  });
  test('strop 6, v letu 1, fronta 8 nekolidujících → 5 kandidátů (a ne víc než maxFiresPerTick)', () => {
    const running = issue(99, {}, ['prompt', 'prompt:bezi']);
    const r = cand([running, ...eight], { entries: [] });
    assert.deepEqual(targets(r), [100, 101, 102, 103, 104]);
    assert.ok(targets(r).length <= cfg.tick.maxFiresPerTick);
    assert.ok(cfg.tick.maxFiresPerTick >= 6); // #1780: the default is not capped
  });
  test('v letu podle evidence (ceka) se počítá také', () => {
    const live = [issue(98), issue(97)];
    const r = cand([...live, ...eight], { entries: live.map(waiting) });
    assert.equal(targets(r).filter((n) => n >= 100).length, 4);
  });
  test('strop plný → 0 kandidátů', () => {
    const live = Array.from({ length: 6 }, (_, k) => issue(80 + k));
    assert.deepEqual(targets(cand([...live, ...eight], { entries: live.map(waiting) })), []);
  });
  test('první issue fronty v letu / v cooldownu → vybere se další spustitelné (ne nic)', () => {
    const first = eight[0];
    const r = cand(eight, { cap: 2, entries: [waiting(first)] });
    assert.deepEqual(targets(r), [101]);
    const cool = { ...waiting(first), vysledek: 'nezname', ts: '2026-11-13T09:45:00Z' };
    assert.deepEqual(targets(cand(eight, { cap: 3, entries: [cool] })), [101, 102, 103]); // a cooldown does not take a slot
  });
  test('dvě kolidující issue → kandidát jen první', () => {
    const r = cand([issue(40, { touches: 'src/k.ts' }), issue(41, { touches: 'src/k.ts' }), issue(42)], { entries: [] });
    assert.deepEqual(targets(r), [40, 42]);
  });
  test('Opus + Sonnet mix podle hlavičky; kandidát nese svou hlavičku modelu', () => {
    const o = issue(50, { model: 'opus', modelReason: 'důvod' });
    const s = issue(51);
    const r = cand([o, s], { entries: [] });
    assert.deepEqual(targets(r).sort(), [50, 51]);
    assert.equal(r.candidates.find((c) => c.target === 50).headerModel, 'opus');
    assert.equal(r.candidates.find((c) => c.target === 51).headerModel, 'sonnet');
  });
  test('forbidden (opusOnlyTouches) jen Opus a jde před ostatními', () => {
    const rules = issue(60, { touches: 'core/approval/x.mjs', model: 'opus', modelReason: 'pravidla' });
    const r = cand([issue(61), rules], { entries: [] });
    assert.equal(r.candidates[0].target, 60);
    assert.equal(r.candidates[0].forbidden, true);
    assert.equal(r.candidates.find((c) => c.target === 61)?.forbidden, undefined);
  });
  test('selectWork předá entries (blokovaný klíč nezabere místo)', () => {
    const first = eight[0];
    const w = selectWork(snapOf(eight), { cfg, wq: wqWith(3), repair, labels, releaseLabels, actors: ACTORS, entries: [waiting(first)] });
    const impl = w.candidates.filter((c) => c.druh === 'implementator').map((c) => c.target);
    assert.ok(!impl.includes(100));
    assert.ok(impl.includes(101));
  });
});
