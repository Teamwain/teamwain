// Parity port of upstream scripts/ops/__tests__/runner-wait-report.test.mjs @ 8de3c40 (SRV-RUNNER-POOL-1, #1521) — pure maths + the collector with a fake fetch (no network). Labels renamed to a synthetic one.
// No literal repo paths are used; names are synthetic.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { collect, main, summarize, toSample, maxConcurrency, labelKey, percentile, median, renderMarkdown } from '../wait-report.mjs';

const T0 = Date.parse('2026-11-18T10:00:00Z');
const iso = (sec) => new Date(T0 + sec * 1000).toISOString();
const job = (created, started, completed, labels = ['self-hosted', 'Linux', 'ARM64', 'teamwain-ci']) =>
  ({ name: 'j', created_at: iso(created), started_at: started === null ? null : iso(started), completed_at: completed === null ? null : iso(completed), labels });

describe('labelKey', () => {
  test('self-hosted uses the specific label, hosted is separate', () => {
    assert.equal(labelKey(['self-hosted', 'Linux', 'ARM64', 'teamwain-ci']), 'teamwain-ci');
    assert.equal(labelKey(['ubuntu-24.04']), 'hosted');
    assert.equal(labelKey(['self-hosted', 'Linux']), 'self-hosted');
  });
});

describe('percentile', () => {
  test('median and p90 of a small set', () => {
    assert.equal(median([5, 1, 3]), 3);
    assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
    assert.equal(percentile([], 50), null);
  });
});

describe('toSample', () => {
  test('wait and run durations in ms', () => {
    const s = toSample(job(0, 30, 90), 'r/a', 'wf');
    assert.equal(s.waitMs, 30000);
    assert.equal(s.runMs, 60000);
  });
  test('a job without started_at (cancelled in queue) gives no sample', () => {
    assert.equal(toSample(job(0, null, null), 'r/a', 'wf'), null);
  });
  test('a job still running has a wait but no run time', () => {
    const s = toSample(job(0, 10, null), 'r/a', 'wf');
    assert.equal(s.runMs, null);
  });
});

describe('maxConcurrency', () => {
  const mk = (a, b) => ({ startMs: T0 + a * 1000, endMs: T0 + b * 1000 });
  test('counts overlaps, not only starts', () => {
    assert.equal(maxConcurrency([mk(0, 100), mk(10, 20), mk(15, 30)]), 3);
    assert.equal(maxConcurrency([mk(0, 10), mk(20, 30)]), 1);
  });
  test('touching intervals do not overlap (end sorts before start)', () => {
    assert.equal(maxConcurrency([mk(0, 10), mk(10, 20)]), 1);
  });
  test('a job that ended long before another started is not counted with it', () => {
    assert.equal(maxConcurrency([mk(0, 5), mk(50, 60), mk(55, 70)]), 2);
  });
});

describe('summarize', () => {
  test('cancelled jobs are excluded from the median, hosted kept separately', () => {
    const samples = [job(0, 10, 100), job(0, 30, 130), job(0, null, null), job(0, 5, 50, ['ubuntu-24.04'])]
      .map((j) => toSample(j, 'r/a', 'wf')).filter(Boolean);
    const r = summarize(samples);
    const arm = r.byLabel.find((l) => l.label === 'teamwain-ci');
    assert.equal(arm.jobs, 2);
    assert.equal(arm.waitMedianSec, 10);
    assert.equal(r.byLabel.find((l) => l.label === 'hosted').jobs, 1);
    assert.equal(r.selfHostedMaxConcurrency, 2);
    assert.equal(r.longestWaits[0].waitSec, 30);
  });
});

function fakeFetch(pagesOfRuns, jobsByRun) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, method: init.method });
    const u = new URL(url);
    if (u.pathname.endsWith('/actions/runs')) {
      const page = Number(u.searchParams.get('page'));
      return { ok: true, status: 200, json: async () => ({ workflow_runs: pagesOfRuns[page - 1] ?? [] }) };
    }
    const id = Number(u.pathname.split('/').at(-2));
    return { ok: true, status: 200, json: async () => ({ jobs: jobsByRun[id] ?? [] }) };
  };
  return { impl, calls };
}
const runs = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from + i, name: 'wf' }));

describe('collect', () => {
  test('paginates runs and uses GET only', async () => {
    const { impl, calls } = fakeFetch([runs(1, 100), runs(101, 3)], {});
    const r = await collect({ repos: ['o/r'], fetchImpl: impl, maxCalls: 400, now: new Date(T0) });
    assert.equal(r.meta.runsListed, 103);
    assert.equal(calls.filter((c) => c.url.includes('/actions/runs?')).length, 2);
    assert.ok(calls.every((c) => c.method === 'GET'));
  });
  test('call cap ends with a reason instead of an exception', async () => {
    const { impl, calls } = fakeFetch([runs(1, 40)], { 1: [job(0, 5, 20)] });
    const r = await collect({ repos: ['o/r'], fetchImpl: impl, maxCalls: 6, now: new Date(T0) });
    assert.equal(r.meta.reason, 'call-cap');
    assert.ok(calls.length <= 6);
    assert.ok(r.meta.runsWithoutJobs > 0);
  });
  test('samples from several repos are merged', async () => {
    const { impl } = fakeFetch([runs(1, 1)], { 1: [job(0, 5, 20), job(0, 8, 25)] });
    const r = await collect({ repos: ['o/a', 'o/b'], fetchImpl: impl, maxCalls: 50, now: new Date(T0) });
    assert.equal(r.samples.length, 4);
  });
  test('an HTTP error surfaces without leaking the token', async () => {
    const impl = async () => ({ ok: false, status: 401, json: async () => ({}) });
    await assert.rejects(collect({ repos: ['o/r'], fetchImpl: impl, token: 'secret-token-value' }), (e) => /401/.test(e.message) && !e.message.includes('secret-token-value'));
  });
});

test('markdown table renders per label', () => {
  const rep = { meta: { since: '2026-11-13', calls: 3, maxCalls: 400, reason: null, runsWithoutJobs: 0 }, ...summarize([toSample(job(0, 10, 100), 'r/a', 'wf')]) };
  assert.match(renderMarkdown(rep), /\| teamwain-ci \| 1 \| 10 \|/);
});

describe('collect resilience', () => {
  test('a failing jobs call is counted as a run without jobs, not an exception', async () => {
    const impl = async (url) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/actions/runs')) return { ok: true, status: 200, json: async () => ({ workflow_runs: [{ id: 1, name: 'wf' }] }) };
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const r = await collect({ repos: ['o/r'], fetchImpl: impl, maxCalls: 50, now: new Date(T0) });
    assert.equal(r.meta.runsWithoutJobs, 1);
  });
});

describe('main (CLI body)', () => {
  test('the default repository comes from the caller; no repository at all is an error', async () => {
    const seen = [];
    const impl = async (url) => { seen.push(url); return { ok: true, status: 200, json: async () => ({ workflow_runs: [] }) }; };
    const out = [];
    await main(['--days', '1'], {}, { defaultRepos: ['acme/demo'], out: (t) => out.push(t), fetchImpl: impl });
    assert.ok(seen.every((u) => u.includes('/repos/acme/demo/')));
    assert.equal(JSON.parse(out[0]).byLabel.length, 0);
    await assert.rejects(main([], {}, { defaultRepos: [], out: () => {}, fetchImpl: impl }), /no repository/);
    await main(['--md', '--repos', 'a/b'], {}, { out: (t) => out.push(t), fetchImpl: impl });
    assert.match(out.at(-1), /^Period since /);
  });
});
