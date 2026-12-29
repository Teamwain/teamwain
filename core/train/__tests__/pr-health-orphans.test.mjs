// SIROTCI-PR-1 (#2097): the watcher returns a non-draft PR without ready-to-ship to draft and narrows the exception of #2093 to the strategy `master`.
// Ported from <upstream> scripts/release/__tests__/pr-health-orphans.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7. node --test, no network. GitHub = a mock `gh` (records every call).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prHealthConfig, isOrphan, run, allowlistOnlyConflict, ORPHAN_MARK, ORPHAN_MIN_AGE_MIN } from '#core/train/pr-health.mjs';

// Fixtures of the PR-repair data and the train labels (the CLI reads them from the default branch). Bot branches of the project data: `regenBranches`.
const cfg = prHealthConfig(
  { labels: { needsRebase: 'needs-rebase', needsHuman: 'needs-human', opravarAttempts: ['opravar-1', 'opravar-2'], dorovnaniAttempts: ['dorovnani-1', 'dorovnani-2'] }, ignore: { titleTags: ['[CVIČNÝ]'], numbers: [469] }, mergeableRetry: { retries: 3, delayMs: 5000 } },
  { labels: { ready: 'ready-to-ship', blocked: 'ship-blocked' }, regenBranches: ['docs-regen/auto'] },
);
// Project data of the conflict allowlist (the core default is empty): the strategies the tests need.
const ALLOWLIST = [
  { pattern: 'deploy/fingerprints/**', strategy: 'master' },
  { pattern: 'docs/audit/docs-skip-log.jsonl', strategy: 'master' },
  { pattern: 'docs/platform/zapojeni.md', strategy: 'union' },
  { pattern: 'pk_docs/**/*.md', strategy: 'generated' },
];
const MASTER = 'a'.repeat(40);
const HEAD = 'c'.repeat(40);
const BASE = 'd'.repeat(40);
const NOW = Date.parse('2026-12-03T12:00:00Z');
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const orphan = (number, extra = {}) => ({
  number, state: 'open', draft: false, title: `X: PR ${number}`, node_id: `N${number}`, body: 'Refs #12', labels: [],
  user: { login: 'acme-owner' }, updated_at: ago(40), head: { ref: 'claude/x', sha: HEAD, repo: { full_name: 'o/r' } }, ...extra,
});

function mockGh({ prs, comments = {}, failGraphql = [] }) {
  const calls = [];
  const gh = {
    repo: 'o/r',
    async call(method, path, body) {
      calls.push({ method, path, body });
      if (path === '/branches/main') return { commit: { sha: MASTER } };
      return {};
    },
    async raw(method, path) { calls.push({ method, path }); return { ok: true, status: 200 }; },
    async paginate(path) {
      calls.push({ method: 'GET', path });
      if (path.startsWith('/pulls')) return prs;
      const n = Number(path.match(/issues\/(\d+)\/comments/)?.[1]);
      return comments[n] ?? [];
    },
    async graphql(q, v) {
      calls.push({ method: 'POST', path: '/graphql', body: v });
      if (failGraphql.includes(v.id)) throw new Error('HTTP 502');
      return {};
    },
  };
  const w = () => calls.filter((c) => c.method !== 'GET');
  return { gh, calls, w, drafted: () => calls.filter((c) => c.path === '/graphql').map((c) => c.body.id), posted: () => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/comments')) };
}
const go = (m, extra = {}) => run({ gh: m.gh, cfg, branch: 'main', allowlist: ALLOWLIST, botPrefixes: ['deploy-records/'], send: async () => {}, sleep: async () => {}, log: () => {}, now: () => NOW, ...extra });

test('1: nedraft bez štítků, Refs #12, 40 min → draft + komentář se značkou; druhý běh na stejné hlavě komentář nepřidá', async () => {
  const m = mockGh({ prs: [orphan(7)] });
  const r = await go(m);
  assert.deepEqual(r.drafted, [7]);
  assert.deepEqual(m.drafted(), ['N7']);
  const c = m.posted();
  assert.equal(c.length, 1);
  assert.ok(c[0].body.body.includes(`${ORPHAN_MARK} ${HEAD} -->`));
  const m2 = mockGh({ prs: [orphan(7)], comments: { 7: [{ body: c[0].body.body }] } });
  const r2 = await go(m2);
  assert.deepEqual(r2.drafted, [7], 'převod proběhne znovu, komentář ne');
  assert.deepEqual(m2.posted(), []);
});

test('2 (mutace): s ready-to-ship → nic', async () => {
  const m = mockGh({ prs: [orphan(7, { labels: [{ name: cfg.ready }] })] });
  const r = await go(m);
  assert.deepEqual(r.drafted, []);
  assert.deepEqual(m.w(), []);
});

test('3 (mutace): needs-human / ship-blocked / needs-rebase → nic', async () => {
  for (const l of [cfg.needsHuman, cfg.blocked, cfg.needsRebase]) {
    const m = mockGh({ prs: [orphan(7, { labels: [{ name: l }] })] });
    assert.deepEqual((await go(m)).drafted, [], l);
    assert.deepEqual(m.drafted(), [], l);
  }
});

test('4 (mutace): starý 10 min → nic; hranice 30 min → ano', async () => {
  assert.equal(isOrphan(orphan(7, { updated_at: ago(10) }), cfg, 'o/r', NOW).ok, false);
  assert.equal(isOrphan(orphan(7, { updated_at: ago(ORPHAN_MIN_AGE_MIN) }), cfg, 'o/r', NOW).ok, true);
  assert.equal(isOrphan(orphan(7, { updated_at: 'nesmysl' }), cfg, 'o/r', NOW).ok, false, 'neplatné datum = fail-safe');
  const m = mockGh({ prs: [orphan(7, { updated_at: ago(10) })] });
  assert.deepEqual((await go(m)).drafted, []);
});

test('5 (mutace): bot, otisky / docs-regen (cfg.botBranches + prefix of the deploy adapter), bez Refs, cvičné, fork → nic', async () => {
  const cases = [
    orphan(7, { user: { login: 'github-actions[bot]' } }),
    orphan(7, { head: { ref: 'docs-regen/auto', sha: HEAD, repo: { full_name: 'o/r' } } }),
    orphan(7, { head: { ref: 'deploy-records/x', sha: HEAD, repo: { full_name: 'o/r' } } }),
    orphan(7, { body: 'bez odkazu' }),
    orphan(7, { title: `${cfg.ignoreTitleTags[0]} cvičné` }),
    orphan(7, { head: { ref: 'claude/x', sha: HEAD, repo: { full_name: 'fork/r' } } }),
  ];
  for (const p of cases) {
    const m = mockGh({ prs: [p] });
    assert.deepEqual((await go(m)).drafted, []);
    assert.deepEqual(m.w(), []);
  }
});

test('6: draft → nic', async () => {
  const m = mockGh({ prs: [orphan(7, { draft: true })] });
  assert.deepEqual((await go(m)).drafted, []);
  assert.deepEqual(m.w(), []);
});

test('7: selhání convertToDraft → v errors, bez komentáře, běh pokračuje dalším PR', async () => {
  const m = mockGh({ prs: [orphan(7), orphan(8)], failGraphql: ['N7'] });
  const r = await go(m);
  assert.deepEqual(r.drafted, [8]);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].n, 7);
  assert.deepEqual(m.posted().map((c) => c.path), ['/issues/8/comments']);
});

test('8: bezpečnost — hlídač nikdy nepřidává ready-to-ship ani neslučuje; dryRun nic nezapíše; notifikace ne', async () => {
  const sent = [];
  const m = mockGh({ prs: [orphan(7)] });
  await go(m, { send: async (t) => sent.push(t) });
  assert.deepEqual(sent, []);
  assert.ok(!m.w().some((c) => /ready-to-ship/.test(JSON.stringify(c.body ?? '')) && c.method === 'POST' && c.path.endsWith('/labels')));
  assert.ok(!m.w().some((c) => c.method === 'PUT' || c.path.includes('/merge')));
  const d = mockGh({ prs: [orphan(7)] });
  const r = await go(d, { dryRun: true });
  assert.deepEqual(d.w(), []);
  assert.deepEqual(r.drafted, []);
});

// --- Zúžení výjimky z #2093: jen strategie `master` ---
const files = (paths) => paths.map((filename) => ({ filename }));
function compareGh(shared) {
  return { async call(method, path) {
    if (path === `/compare/${MASTER}...${HEAD}`) return { merge_base_commit: { sha: BASE }, files: files(shared) };
    if (path === `/compare/${BASE}...${MASTER}`) return { files: files(shared) };
    return {};
  } };
}
test('9: průnik pk_docs/README.md (generated) → needs-rebase cesta; docs/platform/zapojeni.md (union) taky; jen log / otisky → bez akce', async () => {
  for (const p of ['pk_docs/README.md', 'docs/platform/zapojeni.md']) {
    const r = await allowlistOnlyConflict(compareGh([p]), { masterSha: MASTER, headSha: HEAD, allowlist: ALLOWLIST });
    assert.equal(r.ok, false, p);
  }
  const mixed = await allowlistOnlyConflict(compareGh(['docs/audit/docs-skip-log.jsonl', 'pk_docs/README.md']), { masterSha: MASTER, headSha: HEAD, allowlist: ALLOWLIST });
  assert.equal(mixed.ok, false, 'jedna generated cesta stačí k needs-rebase');
  for (const p of [['docs/audit/docs-skip-log.jsonl'], ['deploy/fingerprints/a.json', 'docs/audit/docs-skip-log.jsonl']]) {
    const r = await allowlistOnlyConflict(compareGh(p), { masterSha: MASTER, headSha: HEAD, allowlist: ALLOWLIST });
    assert.equal(r.ok, true, p.join());
  }
});

test('10 (port): the bot branch prefix comes from the caller; without it a records branch is not told from a factory PR, `botPrefixes: null` (adapter unreadable) = no orphan is touched', async () => {
  const records = orphan(7, { head: { ref: 'deploy-records/x', sha: HEAD, repo: { full_name: 'o/r' } } });
  assert.equal(isOrphan(records, cfg, 'o/r', NOW, ['deploy-records/']).ok, false);
  assert.equal(isOrphan(records, cfg, 'o/r', NOW, []).ok, true, 'no prefix known = not a bot by name (the [bot] login and Refs #N still decide)');
  const m = mockGh({ prs: [orphan(7)] });
  const r = await go(m, { botPrefixes: null });
  assert.deepEqual(r.drafted, []);
  assert.deepEqual(m.w(), []);
});
