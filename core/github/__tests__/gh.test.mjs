// Ported from <upstream> scripts/release/__tests__/gh-paginate.test.mjs @ a323f90beacd3515ab2185e7d936e8ce78f4dec2 (UPSTREAM.md)
// SHIP-B-2: ghClient.paginate — strict režim nesmí potichu oříznout výpis delší než 30 stránek (statusy schválení) — node --test, bez sítě.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ghClient } from '#core/github/gh.mjs';

const item = (i) => ({ id: i });
/** Falešný fetch: `pages` stránek po `perPage` položkách (poslední může být kratší), počítá volání. */
const fake = (fullPages, lastLen = 0) => {
  const calls = [];
  const fetchImpl = async (url) => {
    const page = Number(/[?&]page=(\d+)/.exec(url)[1]);
    calls.push(page);
    const len = page <= fullPages ? 100 : (page === fullPages + 1 ? lastLen : 0);
    return { status: 200, ok: true, text: async () => JSON.stringify(Array.from({ length: len }, (_, i) => item(page * 1000 + i))), headers: new Map() };
  };
  return { gh: ghClient({ token: 't', repo: 'o/r', fetchImpl, retries: 0 }), calls };
};

test('paginate: krátká poslední stránka skončí a vrátí všechno; strict ji nechá projít', async () => {
  const { gh, calls } = fake(2, 7);
  assert.equal((await gh.paginate('/commits/x/statuses', { strict: true })).length, 207);
  assert.deepEqual(calls, [1, 2, 3]);
});

test('paginate: 30 plných stránek — výchozí režim ořízne (jako dosud), strict vyhodí výjimku (fail closed)', async () => {
  const a = fake(30);
  assert.equal((await a.gh.paginate('/commits/x/statuses')).length, 3000);
  assert.equal(a.calls.length, 30);
  const b = fake(30);
  await assert.rejects(() => b.gh.paginate('/commits/x/statuses', { strict: true }), /víc než 30 stránek/);
  // 29 plných + prázdná 30. stránka = konec výpisu, strict neselže.
  const c = fake(29);
  assert.equal((await c.gh.paginate('/commits/x/statuses', { strict: true })).length, 2900);
});

test('repo defaults to config.project.repo from the project root', async () => {
  const { FIXTURE_PROJECT } = await import('#core/fixtures/project.mjs');
  const saved = { r: process.env.GITHUB_REPOSITORY, p: process.env.TEAMWAIN_PROJECT_ROOT };
  delete process.env.GITHUB_REPOSITORY;
  process.env.TEAMWAIN_PROJECT_ROOT = FIXTURE_PROJECT;
  try {
    assert.equal(ghClient({ token: 't', fetchImpl: async () => ({}) }).repo, 'acme/demo');
  } finally {
    if (saved.r !== undefined) process.env.GITHUB_REPOSITORY = saved.r;
    if (saved.p === undefined) delete process.env.TEAMWAIN_PROJECT_ROOT; else process.env.TEAMWAIN_PROJECT_ROOT = saved.p;
  }
});

test('missing token fails closed', () => {
  assert.throws(() => ghClient({ token: '', repo: 'o/r' }), /GH_TOKEN/);
});
