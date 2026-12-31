// T94g4 (#959): what has to be known before the first real run side by side: enough merged PRs are looked up, a PR closed without tests does not block forever, the signature of the reviewer is never "ready".
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { compareLines } from '../replay/texts.mjs';
import { BEFORE, github, json, replayed, run, sha, TRAIN } from './replay-helpers.mjs';

const WATCHED = { train: { ...TRAIN, redCheckWatch: ['test'] } };
const publicKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64'); // the mode counts only with a key
const VETO = { train: { ...WATCHED.train, riskB: { requireTap: true, mode: 'veto', recenzent: { publicKey } } } };
const SIGNED = { files: ['auth/a.js'], by: 'boss' };
const need = (readyPulls, o = WATCHED) => ({ ...o, cfg: { takeover: { readyPulls } } });
/** `n` PRs from the number `from`; `closed(i)` = the i-th was not merged. */
const many = (n, o = {}, from = 1) => Array.from({ length: n }, (_, i) => ({ n: from + i, ...o }));
const mixed = (n, closed, o = {}) => Array.from({ length: n }, (_, i) => ({ n: i + 1, ...(closed(i) ? { merged: false, runs: [], ...o } : {}) }));
const part = (report, name) => report.parts.find((p) => p.part === name);
const readyParts = (report) => report.parts.filter((p) => p.ready).map((p) => p.part);

describe('enough merged PRs are looked up', () => {
  test('every other PR was not merged: reading goes on until the number is found, and not further', async (t) => {
    const report = await json(t, github(mixed(180, (i) => i % 2 === 0)), need(60));
    assert.deepEqual([report.found, report.limit, report.stoppedBy, part(report, 'merge').merged], [120, 120, 'enough', 60]);
    assert.deepEqual(readyParts(report), ['checks', 'approval', 'merge']);
  });
  test('the usual number reads 50 as before, also when merged PRs are rare among them', async (t) => {
    const usual = await json(t, github(many(80)), WATCHED);
    assert.deepEqual([usual.found, usual.limit, usual.stoppedBy], [50, 50, 'enough']);
    const rare = await json(t, github(mixed(150, (i) => i < 90)), WATCHED);
    assert.deepEqual([rare.found, rare.stoppedBy, part(rare, 'merge').merged], [100, 'enough', 10]);
  });
  test('200 is the ceiling, and the sentence says it was reached', async (t) => {
    const gh = github(mixed(230, (i) => i === 0));
    const report = await replayed(t, gh, need(200));
    assert.deepEqual([report.found, report.stoppedBy, part(report, 'merge').merged, readyParts(report)], [200, 'max', 199, []]);
    assert.match(compareLines(report, 'cs').join('\n'), /málo sloučených PR \(199, potřeba 200\): prošli jsme posledních 200 zavřených PR a víc jich najednou nečteme; pomůže nižší takeover\.readyPulls/);
  });
  test('the number a person gave is kept, and the sentence names it', async (t) => {
    const report = await replayed(t, github(many(20)), { ...WATCHED, limit: 4 });
    assert.deepEqual([report.found, report.limit, report.stoppedBy], [4, 4, 'limit']);
    assert.match(compareLines(report, 'cs').join('\n'), /málo sloučených PR \(4, potřeba 10\): přečetli jsme jen tolik zavřených PR, kolik říká --limit \(4\)/);
    assert.equal((await json(t, github(many(230)), { ...need(200), limit: 200 })).stoppedBy, 'max', 'no higher number can be given');
    assert.equal((await json(t, github(many(3)), { ...WATCHED, limit: 4 })).stoppedBy, 'all');
  });
  test('a comparison cut short by GitHub does not claim it saw everything', async (t) => {
    const text = await run(t, github(many(3), { broken: { '/pulls/2/files': { status: 429 } } }), WATCHED);
    assert.match(text, /Zatím nepřepínat: porovnání není úplné; málo sloučených PR \(\d, potřeba 10\)\n/);
  });
});

describe('a PR closed without merging', () => {
  test('without any test it is listed, but the parts are ready', async (t) => {
    const gh = () => github([...many(10), { n: 11, merged: false, runs: [] }]);
    const report = await json(t, gh(), WATCHED);
    assert.deepEqual(readyParts(report), ['checks', 'approval', 'merge']);
    assert.deepEqual([part(report, 'checks').counts.unknown, part(report, 'checks').unmergedUnknown, part(report, 'checks').list], [1, 1, [{ number: 11, result: 'unknown', reasons: ['noTests'] }]]);
    assert.match(await run(t, gh(), WATCHED), /nejde určit 1\n {2}Připraveno k přepnutí\..*\n {2}- nejde určit, .*: #11\n {2}Nesloučená PR, u kterých to nejde určit: 1\. Přepnutí nebrání\./);
  });
  test('a merged one without a test still blocks, and only it is counted', async (t) => {
    const report = await json(t, github([...many(10), { n: 11, runs: [] }, { n: 12, merged: false, runs: [] }]), WATCHED);
    assert.deepEqual([part(report, 'checks').waits, part(report, 'checks').waiting.unknown, part(report, 'checks').unmergedUnknown], [['unknown'], 1, 1]);
  });
  test('"looser" blocks always', async (t) => {
    const report = await json(t, github([...many(10), { n: 11, merged: false }]), WATCHED);
    assert.deepEqual([part(report, 'merge').waits, part(report, 'merge').ready], [['looser'], false]);
  });
});

describe('a PR closed without merging whose facts could not be read', () => {
  const waits = (report) => Object.fromEntries(['checks', 'approval', 'merge'].map((name) => [name, part(report, name).waits]));
  const closed = (o, broken) => github([...many(10), { n: 11, merged: false, ...o }], { broken });
  const SHA = sha(11);
  const RUNNING = [{ id: 1, name: 'test', status: 'in_progress', conclusion: null, started_at: BEFORE, completed_at: null }];
  const READS = [
    ['/pulls/11/files', { checks: [], approval: ['unknown'], merge: ['unknown'] }],
    ['/pulls/11/reviews', { checks: [], approval: ['unknown'], merge: ['unknown'] }],
    [`/commits/${SHA}/check-runs`, { checks: ['unknown'], approval: [], merge: ['unknown'] }],
    [`/commits/${SHA}/statuses`, { checks: ['unknown'], approval: ['unknown'], merge: ['unknown'] }],
    ['/issues/11/events', { checks: [], approval: ['unknown'], merge: ['unknown'] }],
    [`/compare/${sha(9999)}...${SHA}`, { checks: [], approval: ['unknown'], merge: ['unknown'] }],
  ];
  // `forgiven` = the checks part when everything was read: only the missing test is excused, never the read next to it.
  for (const [name, o, merge, forgiven] of [['a green test', {}, ['looser'], 0], ['no test on record', { runs: [] }, [], 1], ['a test still running', { runs: RUNNING }, [], 1]]) {
    test(`${name}: no failed read may end as "ready"`, async (t) => {
      const fine = await json(t, closed(o), WATCHED);
      assert.deepEqual([waits(fine), part(fine, 'checks').unmergedUnknown, part(fine, 'merge').unmergedUnknown], [{ checks: [], approval: [], merge }, forgiven, forgiven]);
      for (const [path, expected] of READS) {
        const report = await json(t, closed(o, { [path]: { status: 500 } }), WATCHED);
        assert.ok(report.failedReads > 0, path);
        assert.deepEqual(waits(report), expected, path);
        assert.deepEqual(report.parts.map((p) => p.unmergedUnknown), [expected.checks.length ? 0 : forgiven, 0, 0, 0], path);
      }
    });
    test(`${name}: an unread author of the task in a team blocks too, also when the scope is only reported`, async (t) => {
      const team = (mode) => ({ train: { ...WATCHED.train, scopeCheck: { mode } }, cfg: { trust: { actors: ['boss', 'mate'] } } });
      for (const mode of ['report', 'block']) {
        const report = await json(t, closed({ ...o, body: 'Refs #7' }, { '/issues/7': { status: 500 } }), team(mode));
        assert.deepEqual(waits(report), { checks: [], approval: ['unknown'], merge: ['unknown'] }, mode);
      }
    });
  }
  test('the unread approvals are named next to the missing test, once', async (t) => {
    const reasons = async (o) => part(await json(t, closed(o, { '/pulls/11/reviews': { status: 500 } }), WATCHED), 'merge').list[0].reasons;
    assert.deepEqual([await reasons({}), await reasons({ runs: [] }), await reasons({ runs: RUNNING })], [['approvals'], ['noTests', 'approvals'], ['runningTests', 'approvals']]);
  });
  test('without redCheckWatch nobody knows what a test is, so nothing is forgiven, with or without a green check', async (t) => {
    for (const o of [{}, { runs: [] }]) {
      const report = await replayed(t, closed(o));
      assert.deepEqual(waits(report), { checks: ['unknown'], approval: [], merge: ['unknown'] });
      assert.doesNotMatch(compareLines(report, 'cs').join('\n'), /Přepnutí nebrání/);
    }
  });
});

describe('an approval the reviewer would sign', () => {
  const approval = async (t, prs, o = VETO) => part(await json(t, github(prs), o), 'approval');
  test('is never ready and says that only running side by side shows it', async (t) => {
    const p = await approval(t, [...many(10), { n: 11, ...SIGNED }]);
    assert.deepEqual([p.ready, p.waits, p.waiting.liveOnly], [false, ['liveOnly'], 1]);
    const text = await run(t, github([...many(10), { n: 11, ...SIGNED }]), VETO);
    assert.match(text, /Zatím nepřepínat: o schválení by rozhodl podpis recenzenta \(1\), tuhle část ukáže jen živý souběh\n/);
    assert.doesNotMatch(text, /něco nejde určit/);
    assert.match(await run(t, github([{ n: 1, ...SIGNED }]), { ...VETO, pull: 1 }), /Recenze a schválení: nejde určit \(rozhodl by podpis recenzenta, tuhle část ukáže jen živý souběh\)/);
  });
  test('also when the only such PR was not merged; merging is not held back by it', async (t) => {
    const report = await json(t, github([...many(10), { n: 11, ...SIGNED, merged: false }]), VETO);
    assert.deepEqual([part(report, 'approval').waits, part(report, 'approval').unmergedUnknown], [['liveOnly'], 0]);
    assert.deepEqual(part(report, 'merge').waits, []);
  });
  test('another gap next to it is said too', async (t) => {
    const bot = { event: 'labeled', label: { name: 'ready' }, actor: { login: 'some[bot]' }, created_at: BEFORE };
    assert.deepEqual((await approval(t, [...many(10), { n: 11, ...SIGNED, events: [bot] }])).waits, ['liveOnly', 'unknown']);
  });
  test('an approval of a person on record is still the same', async (t) => {
    const reviews = [{ state: 'APPROVED', submitted_at: BEFORE, commit_id: sha(11), author_association: 'OWNER', user: { login: 'boss', type: 'User' } }];
    assert.equal((await approval(t, [...many(10), { n: 11, ...SIGNED, reviews }])).ready, true);
  });
});

test('without redCheckWatch the note says what counts as a test meanwhile, in every language', async (t) => {
  const report = await replayed(t, github(many(1)));
  for (const [lang, words] of [['cs', /redCheckWatch.*se v celkovém počtu bere za test každá zelená kontrola/], ['en', /redCheckWatch.*every green check counts as a test/], ['de', /redCheckWatch.*jede grüne Prüfung als Test/]]) assert.match(compareLines(report, lang).join('\n'), words);
});

test('the new sentences exist in every language', async (t) => {
  resetMissing();
  const reports = [
    await replayed(t, github([...many(2), { n: 3, ...SIGNED }, { n: 4, merged: false, runs: [] }]), VETO),
    await replayed(t, github(many(3)), { ...WATCHED, limit: 2 }),
    { ...await replayed(t, github(many(2)), WATCHED), stoppedBy: 'max' },
  ];
  for (const lang of ['en', 'cs', 'de']) for (const r of reports) for (const line of compareLines(r, lang)) assert.doesNotMatch(line, /\{[a-z]+\}|undefined|takeover\.compare/i, line);
  assert.deepEqual(missingKeys().filter((k) => k.startsWith('takeover.')), []);
});
