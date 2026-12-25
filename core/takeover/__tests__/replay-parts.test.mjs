// T94g2 (#922): the comparison part by part and when a part may be called ready to switch.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { compareParts, DEFAULT_READY_PULLS, PARTS, summarizeParts } from '../replay/by-part.mjs';
import { compare } from '../replay/decide.mjs';
import { compareLines, reasonText } from '../replay/texts.mjs';
import { BEFORE, github, json, replayed, run, sha, TRAIN } from './replay-helpers.mjs';

const NOBODY = { counts: false, person: false };
const PERSON = { counts: true, person: true };
const reality = (o = {}) => ({ merged: true, approvals: NOBODY, byTrusted: false, ...o });
const decided = ({ stops = [], missing = [], approval = 'none' } = {}) => ({ stops, missing, approval, mayMerge: stops.length ? 'no' : missing.length ? 'unknown' : 'yes' });
const parts = (d, r, watched = true) => compareParts(decided(d), reality(r), { watched });
const short = (p) => Object.fromEntries(PARTS.map((k) => [k, [p[k].result, ...p[k].reasons].join(' ')]));
const WATCHED = { train: { ...TRAIN, redCheckWatch: ['test'] } };
const many = (n, o = {}) => Array.from({ length: n }, (_, i) => ({ n: i + 1, ...o }));
const by = (report) => Object.fromEntries(report.parts.map((p) => [p.part, p]));

describe('one PR, every part on its own', () => {
  const FINE = { checks: 'same', approval: 'same', merge: 'same', deploy: 'unknown deploy' };
  test('a difference in one part leaves the others alone', () => {
    assert.deepEqual(short(parts()), FINE);
    assert.deepEqual(short(parts({ stops: ['redTests'] })), { ...FINE, checks: 'stricter redTests' });
    assert.deepEqual(short(parts({ stops: ['fork', 'scope'] })), { ...FINE, merge: 'stricter fork scope' });
    assert.deepEqual(short(parts({ stops: ['readyLabel'] })), { ...FINE, approval: 'stricter readyLabel' });
    assert.deepEqual(short(parts({ approval: 'person' })), { ...FINE, approval: 'stricter waitsForPerson' });
    assert.deepEqual(short(parts({ approval: 'person' }, { approvals: PERSON })), FINE);
  });
  test('a red test does not hide that Teamwain would not ask a person', () => {
    const r = { approvals: PERSON };
    assert.equal(compare(decided({ stops: ['redTests'] }), reality(r)).result, 'stricter', 'one answer for the whole PR hides it');
    assert.deepEqual(short(parts({ stops: ['redTests'] }, r)), { ...FINE, checks: 'stricter redTests', approval: 'looser noPersonNeeded' });
    assert.equal(parts({ stops: ['readyLabel'] }, r).approval.result, 'looser', 'nor does the stricter half of the same part');
  });
  test('missing data is unknown in the part it belongs to, also next to a known difference', () => {
    for (const code of ['tests', 'noTests']) assert.deepEqual(short(parts({ missing: [code] })), { ...FINE, checks: `unknown ${code}` });
    for (const code of ['commits', 'scope', 'botPull']) assert.deepEqual(short(parts({ missing: [code] })), { ...FINE, merge: `unknown ${code}` });
    assert.deepEqual(short(parts({ missing: ['labels'] })), { ...FINE, approval: 'unknown labels', merge: 'unknown labels' });
    assert.deepEqual(short(parts({ missing: ['readyLabel'] })), { ...FINE, approval: 'unknown readyLabel' });
    assert.deepEqual(short(parts({ missing: ['risk'], approval: 'unknown' })), { ...FINE, approval: 'unknown risk' });
    assert.deepEqual(short(parts({}, { approvals: null })), { ...FINE, approval: 'unknown approvals' });
    assert.deepEqual(short(parts({ approval: 'veto' })), { ...FINE, approval: 'unknown veto' });
    assert.deepEqual(short(parts({ approval: 'person' }, { byTrusted: true })), { ...FINE, approval: 'unknown whoApproved' });
    assert.equal(parts({ stops: ['readyLabel'], approval: 'veto' }).approval.result, 'unknown', 'stricter does not hide it');
  });
  test('a PR the project closed: merging answers for the whole decision', () => {
    const closed = { merged: false };
    assert.deepEqual(short(parts({}, closed)), { ...FINE, merge: 'looser nothingStops' });
    assert.deepEqual(short(parts({ stops: ['redTests'] }, closed)), { ...FINE, checks: 'same redTests', merge: 'same redTests' });
    assert.deepEqual(short(parts({ stops: ['runningTests'] }, closed)), { ...FINE, checks: 'unknown runningTests', merge: 'unknown runningTests' });
    assert.deepEqual(short(parts({ approval: 'person' }, closed)), { ...FINE, approval: 'same waitsForPerson', merge: 'same waitsForPerson' });
    assert.deepEqual(short(parts({ approval: 'person' }, { ...closed, approvals: PERSON })), { ...FINE, merge: 'looser approvedNotMerged' });
    assert.equal(parts({}, { ...closed, approvals: PERSON }).approval.result, 'looser');
    assert.deepEqual(short(parts({ stops: ['fork'] }, { ...closed, approvals: null })), { ...FINE, approval: 'unknown approvals', merge: 'same fork' }, 'refused either way: unread approvals change nothing');
  });
  test('without redCheckWatch the checks neither agree nor stop anything', () => {
    for (const d of [{}, { stops: ['redTests'] }, { missing: ['noTests'] }]) assert.deepEqual(short(parts(d, {}, false)), { ...FINE, checks: 'unknown noCheckWatch' });
    assert.equal(parts({ stops: ['redTests'] }, { merged: false }, false).merge.result, 'unknown', 'the captain would not stop it');
    assert.deepEqual(short(parts({ stops: ['fork', 'redTests'] }, { merged: false }, false)).merge, 'same fork');
  });
  test('whatever is looser or unknown for the whole PR keeps some part from being ready', () => {
    const lists = [[], ['redTests'], ['runningTests'], ['fork'], ['readyLabel'], ['fork', 'runningTests']];
    const gaps = [[], ['tests'], ['labels'], ['risk'], ['scope'], ['readyLabel']];
    for (const stops of lists) for (const missing of gaps) for (const need of ['none', 'person', 'veto']) for (const merged of [true, false]) for (const approvals of [null, NOBODY, PERSON]) for (const byTrusted of [true, false, null]) for (const watched of [true, false]) {
      const d = decided({ stops, missing, approval: missing.includes('risk') ? 'unknown' : need });
      const whole = compare(d, { merged, approvals, byTrusted }).result;
      if (!['looser', 'unknown'].includes(whole)) continue;
      const { deploy, ...rest } = compareParts(d, { merged, approvals, byTrusted }, { watched });
      assert.equal(deploy.result, 'unknown');
      assert.ok(Object.values(rest).some((p) => ['looser', 'unknown'].includes(p.result)), JSON.stringify({ d, merged, approvals, byTrusted, watched, rest }));
    }
  });
});

describe('ready to switch', () => {
  const row = (number, over = {}, merged = true) => ({ number, merged, parts: { ...Object.fromEntries(PARTS.map((p) => [p, { result: 'same', reasons: [] }])), ...over } });
  const rows = (n, last) => [...Array.from({ length: n - 1 }, (_, i) => row(i + 1)), row(n, last)];
  const checks = (list, o = {}) => summarizeParts(list, { readyPulls: 10, complete: true, ...o }).find((p) => p.part === 'checks');
  test('only with enough PRs, nothing looser, nothing unknown and everything read', () => {
    assert.equal(DEFAULT_READY_PULLS, 10);
    assert.deepEqual([checks(rows(10)).ready, checks(rows(10)).waits], [true, []]);
    assert.deepEqual([checks(rows(9)).ready, checks(rows(9)).waits], [false, ['fewPulls']]);
    assert.equal(checks(rows(9), { readyPulls: 9 }).ready, true, 'the number is a setting');
    assert.equal(checks([], { readyPulls: 1 }).ready, false);
    for (const result of ['looser', 'unknown']) assert.deepEqual([checks(rows(20, { checks: { result, reasons: ['x'] } })).ready, checks(rows(20, { checks: { result, reasons: ['x'] } })).waits], [false, [result]]);
    assert.deepEqual(checks(rows(20), { complete: false }).waits, ['incomplete']);
    assert.equal(checks(rows(20, { checks: { result: 'stricter', reasons: ['x'] } })).ready, true, 'stricter is a difference, not a danger');
  });
  test('only merged PRs count towards the number; one that was not merged is still compared, and only a missing test is forgiven', () => {
    const closed = (n, over) => Array.from({ length: n }, (_, i) => row(100 + i, over, false));
    const all = (list) => summarizeParts(list, { readyPulls: 10, complete: true }).filter((p) => p.part !== 'deploy');
    for (const p of all(closed(10))) assert.deepEqual([p.pulls, p.merged, p.ready, p.waits], [10, 0, false, ['fewPulls']], p.part);
    for (const p of all([...rows(9), ...closed(5)])) assert.deepEqual([p.pulls, p.merged, p.ready, p.waits], [14, 9, false, ['fewPulls']], p.part);
    for (const p of all([...rows(10), ...closed(5)])) assert.deepEqual([p.pulls, p.merged, p.ready], [15, 10, true], p.part);
    const waits = (result, ...reasons) => checks([...rows(10), ...closed(1, { checks: { result, reasons } })]).waits;
    for (const code of ['noTests', 'runningTests']) assert.deepEqual([waits('unknown', code), waits('looser', code)], [[], ['looser']], code);
    for (const code of ['tests', 'noCheckWatch', 'x']) assert.deepEqual([waits('unknown', code), waits('unknown', 'noTests', code)], [['unknown'], ['unknown']], code);
  });
  test('deployment is never ready, not even when every PR would say the same', () => {
    const deploy = summarizeParts(rows(200), { readyPulls: 1, complete: true }).find((p) => p.part === 'deploy');
    assert.deepEqual([deploy.ready, deploy.waits], [false, ['notComparable']]);
  });
  test('unknown is counted on its own: not a match, not a difference', () => {
    const p = checks([...rows(3, { checks: { result: 'unknown', reasons: ['tests'] } }), row(4, { checks: { result: 'stricter', reasons: ['redTests'] } })]);
    assert.deepEqual([p.pulls, p.differences, p.counts], [4, 1, { looser: 0, stricter: 1, unknown: 1, same: 2 }]);
    assert.deepEqual(p.list, [{ number: 3, result: 'unknown', reasons: ['tests'] }, { number: 4, result: 'stricter', reasons: ['redTests'] }]);
  });
});

describe('over GitHub', () => {
  test('ten equal PRs: three parts are ready, deployment is not; one failed read or one looser PR takes it back', async (t) => {
    const ready = async (gh, o = WATCHED) => (await json(t, gh, o)).parts.filter((p) => p.ready).map((p) => p.part);
    assert.deepEqual(await ready(github(many(10))), ['checks', 'approval', 'merge']);
    assert.deepEqual(await ready(github(many(10), { broken: { '/pulls/3/reviews': { status: 403 } } })), ['checks', 'merge']);
    assert.deepEqual(await ready(github([...many(10), { n: 11, merged: false }])), ['checks', 'approval']);
    assert.deepEqual(await ready(github(many(9))), []);
    assert.deepEqual(await ready(github(many(10)), {}), ['approval', 'merge'], 'nobody said which checks to watch');
    assert.deepEqual(await ready(github(many(12), { broken: { '/pulls/1/files': { status: 429 } } })), [], 'not complete');
  });
  test('PRs the project closed without merging never make a part ready', async (t) => {
    const ready = async (prs) => (await json(t, github(prs), WATCHED)).parts.filter((p) => p.ready).map((p) => p.part);
    const closedB = (n, from = 0) => many(n + from, { merged: false, files: ['auth/a.js'] }).slice(from);
    assert.deepEqual(await ready(closedB(10)), [], 'risk B, green, nobody approved');
    assert.deepEqual(await ready(many(10, { merged: false })), [], 'risk A');
    assert.deepEqual(await ready([...many(9), ...closedB(5, 9)]), []);
    assert.deepEqual(await ready([...many(10), ...closedB(5, 10)]), ['checks', 'approval', 'merge']);
    assert.match(await run(t, github([...many(3), ...closedB(5, 3)]), WATCHED), /Kontroly: PR 8, z toho sloučených 3, .*\n {2}Zatím nepřepínat: málo sloučených PR \(3, potřeba 10\): zavřených PR je v projektu celkem 8, víc jich není\n/);
  });
  test('takeover.readyPulls is the number, and enough PRs are read for it', async (t) => {
    const cfg = (readyPulls) => ({ ...WATCHED, cfg: { takeover: { readyPulls } } });
    assert.equal(by(await json(t, github(many(3)), cfg(3))).merge.ready, true);
    const report = await json(t, github(many(80)), cfg(70));
    assert.deepEqual([report.limit, by(report).merge.pulls, by(report).merge.ready], [70, 70, true]);
    for (const bad of [0, 201, '10']) await assert.rejects(replayed(t, github([]), cfg(bad)), /readyPulls/);
  });
  test('the text: every part, the looser first, what is missing, and that nothing switches', async (t) => {
    const approved = [{ state: 'APPROVED', submitted_at: BEFORE, commit_id: sha(1), author_association: 'OWNER', user: { login: 'boss', type: 'User' } }];
    const text = await run(t, github([{ n: 1, reviews: approved }, { n: 2, files: ['auth/a.js'] }, ...many(12).slice(2)]), WATCHED);
    assert.match(text, /Kontroly: PR 12, z toho sloučených 12, rozdílů 0 \(volnější 0, přísnější 0\), nejde určit 0\n {2}Připraveno k přepnutí\. Samo se nic nepřepne\./);
    assert.match(text, /Recenze a schválení: PR 12, z toho sloučených 12, rozdílů 2 \(volnější 1, přísnější 1\), nejde určit 0\n {2}Zatím nepřepínat: Teamwain by byl volnější \(1\)\n {2}- Teamwain volnější, .*: #1\n {2}- Teamwain přísnější, .*: #2\n/);
    assert.match(text, /Nasazování: PR 12, zpětně to určit nejde\. Za připravené to nikdy neoznačíme/);
    assert.match(await run(t, github(many(2))), /málo sloučených PR \(2, potřeba 10\): zavřených PR je v projektu celkem 2, víc jich není; něco nejde určit \(2\)\n {2}- nejde určit, .*redCheckWatch\): všechna PR/);
  });
  test('one PR: only it is read, every part answers, nothing is called ready', async (t) => {
    const gh = github([...many(20), { n: 30, fork: true }]);
    const report = await replayed(t, gh, { ...WATCHED, cfg: { takeover: { readyPulls: 1 } }, pull: 30 });
    assert.deepEqual([report.pull, report.parts, report.pulls.map((p) => p.number)], [30, undefined, [30]]);
    assert.ok(!gh.calls.some((c) => c.path === '/pulls' || /\/(pulls|issues)\/(?!30\b)\d/.test(c.path)), 'no other PR');
    const text = compareLines(report, 'cs').join('\n');
    assert.match(text, /PR #30\nStav: sloučené, riziko A\nKontroly: stejně\nRecenze a schválení: stejně\nSlučování: Teamwain přísnější \(PR z forku Teamwain nikdy neslučuje\)\nNasazování: nejde určit/);
    assert.ok(!text.includes('Připraveno'));
    await assert.rejects(replayed(t, github([{ n: 1, open: true, merged: false }]), { pull: 1 }), { code: 'notClosed' });
    await assert.rejects(replayed(t, github([]), { pull: 1 }), { code: 'notFound' });
    const cut = await replayed(t, github([{ n: 1 }], { broken: { '/pulls/1/files': { status: 429 } } }), { pull: 1 });
    assert.match(compareLines(cut, 'cs').join('\n'), /Neporovnáno/);
  });
});

test('every text exists in every language', async (t) => {
  resetMissing();
  const CODES = ['fork', 'otherBase', 'stopLabel', 'readyLabel', 'scope', 'docsSkip', 'redTests', 'runningTests', 'waitsForPerson', 'nothingStops', 'approvedNotMerged', 'noPersonNeeded', 'labels', 'commits', 'tests', 'noTests', 'risk', 'approvals', 'veto', 'whoApproved', 'botPull', 'deploy', 'noCheckWatch'];
  const gh = () => github([{ n: 1, merged: false }, { n: 2, runs: [] }, { n: 3, files: ['auth/a.js'] }], { broken: { '/pulls/2/reviews': { status: 403 } } });
  const reports = [await replayed(t, gh()), await replayed(t, gh(), { pull: 1 }), await replayed(t, github([{ n: 1 }], { broken: { '/pulls': { status: 429 } } }))];
  for (const lang of ['en', 'cs', 'de']) {
    for (const r of reports) for (const line of compareLines(r, lang)) assert.doesNotMatch(line, /\{[a-z]+\}|undefined|takeover\.compare/i, line);
    for (const c of CODES) for (const result of ['stricter', 'unknown']) assert.ok(!reasonText(c, result, lang).startsWith('takeover.'), c);
  }
  assert.deepEqual(missingKeys().filter((k) => k.startsWith('takeover.')), []);
  assert.notEqual(reasonText('scope', 'unknown', 'cs'), reasonText('scope', 'stricter', 'cs'));
});
