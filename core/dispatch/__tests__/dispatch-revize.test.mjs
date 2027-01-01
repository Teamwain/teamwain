// Ported from <upstream> scripts/ops/__tests__/dispatch-revize.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); parity notes in work-helpers.mjs, T2l2 changes in docs/rozhodnuti/T2l2-vyber-prace.md
// DLUH-105 (#1222): revize fronty jen při změně otisku fronty.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { validateDispatch, escalate, baseModel, opusPaths } from '../dispatch-model.mjs';
import { hourInZone, queueFingerprint, revizeCandidates } from '../dispatch-revize.mjs';
import { outcomeFromSnapshot } from '../dispatch-ledger.mjs';
import { gateByStage } from '../token-watch.mjs';
import { runTick } from '../dispatcher-tick.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { ACTORS, loadDispatch, releaseLabels, repair, wq as wqFix } from './work-helpers.mjs';

// The sample project's dispatch data has no `revize` section (project data); the values below are the upstream deploy/dispatch.json (9:00-22:00 Prague, 2 h apart, 4 a day).
const cfg = { ...loadDispatch(), revize: { enabled: true, target: 1210, hoursFrom: 7, hoursTo: 22, minIntervalMin: 120, maxPerDay: 4 } };
const wq = JSON.parse(JSON.stringify({ labels: { state: { navrh: 'prompt:navrh', pripraveno: 'prompt:pripraveno', bezi: 'prompt:bezi', review: 'prompt:review' } } }));
const at = (iso) => new Date(iso);
const NOW = at('2026-11-13T08:00:00Z'); // 9:00 Praha (zima)
const pr = (n, o = {}) => ({ number: n, draft: true, title: 'T', body: 'b', labels: ['x'], head: { sha: 'a'.repeat(40) }, ...o });
const issue = (n, o = {}) => ({ number: n, title: 'T', body: 'b', labels: ['prompt', 'prompt:pripraveno'], ...o });
const snapOf = (o = {}, now = NOW) => ({ now, prs: [pr(1)], issues: [issue(2)], ...o });
const run = (snap, entries = [], c = cfg) => revizeCandidates(snap, { cfg: c, entries, now: snap.now, wq });
const fp = (s) => queueFingerprint(s, { wq });
const live = (ago, key, now = NOW) => ({ mode: 'live', druh: 'revize', ts: new Date(now.getTime() - ago * 60_000).toISOString(), key });

describe('otisk', () => {
  test('16 hex; štítky jako řetězce i objekty dají totéž', () => {
    assert.match(fp(snapOf()), /^[0-9a-f]{16}$/);
    assert.equal(fp(snapOf()), fp(snapOf({ prs: [pr(1, { labels: [{ name: 'x' }] })], issues: [issue(2, { labels: [{ name: 'prompt' }, { name: 'prompt:pripraveno' }] })] })));
  });
  test('změna hlavy / štítku PR / štítku issue / nové / zmizelé PR = jiný otisk', () => {
    const base = fp(snapOf());
    assert.notEqual(base, fp(snapOf({ prs: [pr(1, { head: { sha: 'b'.repeat(40) } })] })));
    assert.notEqual(base, fp(snapOf({ prs: [pr(1, { labels: ['y'] })] })));
    assert.notEqual(base, fp(snapOf({ issues: [issue(2, { labels: ['prompt', 'prompt:bezi'] })] })));
    assert.notEqual(base, fp(snapOf({ prs: [pr(1), pr(3)] })));
    assert.notEqual(base, fp(snapOf({ prs: [] })));
  });
  test('titulek a tělo PR / issue otisk nemění', () => {
    assert.equal(fp(snapOf()), fp(snapOf({ prs: [pr(1, { title: 'jiný', body: 'jiné' })], issues: [issue(2, { title: 'jiný', body: 'jiné' })] })));
  });
});

describe('kandidát', () => {
  test('první tick v 9:00 → 1 kandidát s cílem 1210', () => {
    const c = run(snapOf()).candidates;
    assert.equal(c.length, 1);
    assert.equal(c[0].druh, 'revize'); assert.equal(c[0].target, 1210); assert.equal(c[0].keyPart, fp(snapOf()));
  });
  test('tentýž otisk po spuštění → nic; změna po odstupu → kandidát; před odstupem → nic', () => {
    const k = `revize:1210:${fp(snapOf())}`;
    assert.equal(run(snapOf(), [live(200, k)]).candidates.length, 0);
    const changed = snapOf({ prs: [pr(1), pr(3)] });
    assert.equal(run(changed, [live(200, k)]).candidates.length, 1);
    assert.equal(run(changed, [live(60, k)]).candidates.length, 0); // minIntervalMin 120
  });
  test('hodiny Praha: 6:59 a 23:00 nic, v lednu i v červenci', () => {
    for (const [a, b, c] of [['2026-01-13T05:59:00Z', '2026-01-13T22:00:00Z', '2026-01-13T06:00:00Z'], ['2026-07-13T04:59:00Z', '2026-07-13T21:00:00Z', '2026-07-13T05:00:00Z']]) {
      assert.equal(run(snapOf({}, at(a))).candidates.length, 0);
      assert.equal(run(snapOf({}, at(b))).candidates.length, 0);
      assert.equal(run(snapOf({}, at(c))).candidates.length, 1);
    }
  });
  test('maxPerDay vyčerpán → nic', () => {
    const es = [130, 260, 390, 520].map((m, i) => live(m, `revize:1210:old${i}`));
    assert.equal(run(snapOf(), es).candidates.length, 0);
  });
  test('revize.enabled false nebo chybí → nic', () => {
    assert.equal(run(snapOf(), [], { ...cfg, revize: { ...cfg.revize, enabled: false } }).candidates.length, 0);
    assert.equal(run(snapOf(), [], { ...cfg, revize: undefined }).candidates.length, 0);
  });
});

describe('model, kniha, validace', () => {
  test('výchozí stav: Routine revize vypnutá', () => assert.equal(cfg.routines.revize.enabled, false));
  test('escalate: sonnet, po maxFailuresPerHead null, nikdy opus', () => {
    assert.equal(escalate('sonnet', 1, cfg, { druh: 'revize' }), 'sonnet');
    assert.equal(escalate('sonnet', cfg.tick.maxFailuresPerHead, cfg, { druh: 'revize' }), null);
    assert.equal(baseModel({ druh: 'revize' }, { paths: [] }), 'sonnet');
  });
  test('outcomeFromSnapshot revize → uspech i bez PR', () => assert.equal(outcomeFromSnapshot({ druh: 'revize', target: 1210, ts: NOW.toISOString() }, { prs: [] }), 'uspech'));
  test('validateDispatch odmítne hoursFrom 25 a target 0', () => {
    assert.throws(() => validateDispatch({ ...cfg, revize: { ...cfg.revize, hoursFrom: 25 } }), /revize/);
    assert.throws(() => validateDispatch({ ...cfg, revize: { ...cfg.revize, target: 0 } }), /revize/);
  });
});

// 'revize v ticku Dispečera' (runTick) needs the tick of the Dispatcher: → #117. The stage rule of the revision and the zone of the hours are covered here:
describe('revize: stupeň a pásmo', () => {
  test('stupeň 🔴 → revize se nespouští', () => {
    assert.equal(gateByStage({ druh: 'revize', target: 1210 }, { model: 'sonnet', base: 'sonnet', stage: '🔴', paths: opusPaths(cfg, { limits: { day: { opusOnlyTouches: ['x/**'] } }, repoCheck: { security: { paths: [] }, haikuForbiddenTouches: [] } }) }), null);
  });
  test('T2l2: hodina podle pásma, ne natvrdo Praha (revize.timezone vyhrává nad pásmem projektu)', () => {
    assert.equal(hourInZone(new Date('2026-07-13T05:00:00Z'), 'Europe/Prague'), 7);
    assert.equal(hourInZone(new Date('2026-07-13T05:00:00Z'), 'UTC'), 5);
    const tokyo = { ...cfg, revize: { ...cfg.revize, timezone: 'Asia/Tokyo' } }; // 09:00 UTC = 18:00 Tokyo → inside 7-22
    assert.equal(run(snapOf({}, at('2026-07-13T09:00:00Z')), [], tokyo).candidates.length, 1);
    assert.equal(run(snapOf({}, at('2026-07-13T09:00:00Z')), [], { ...tokyo, revize: { ...tokyo.revize, timezone: 'America/New_York' } }).candidates.length, 0); // 05:00 New York is before hoursFrom 7
  });
});

// T2l5: the tick half (ported from the upstream describe `revize v ticku Dispečera`; the stage test above already covers the other test of it).
describe('revize v ticku Dispečera', () => {
  const paths = opusPaths(cfg, wqFix);
  const okSecret = () => ({ ok: true, tokenMtime: 1 });
  const snap = () => ({ now: NOW, repo: 'acme/proj', issues: [], closedOrMerged: new Set(), prs: [pr(60)], recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() } });
  const tickWith = (c, stage = '🟢') => runTick({ snap: snap(), entries: [], cfg: c, wq: wqFix, mode: 'shadow', now: NOW, paths, readSecret: okSecret, fire: async () => assert.fail('fire se nesmí volat'), releaseLabels, stage, train: trainConfig(), repair, actors: ACTORS });
  test('vypnutá Routine → řádek „není nebo je vypnutá“', async () => {
    const r = await tickWith(cfg);
    assert.ok(r.lines.some((l) => l.includes('Routine revize/sonnet není nebo je vypnutá')), r.lines.join('\n'));
  });
});
