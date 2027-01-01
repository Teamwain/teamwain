// Ported from <upstream> scripts/ops/__tests__/branches-cleanup.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Port change (T4e): the default branch is a parameter (`main`), the safeguards come from the project config, the workflow test lives in scripts/workflows/__tests__/ops-workflows.test.mjs.
// VETVE-AUTO-1 (#984): plán úklidu větví (čistá logika), stránkování a pořadí „nejdřív načíst, pak mazat“ a konfigurace.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ARCHIVE_PREFIX, applyPlan, githubClient, loadState, main, planCleanup, summarize } from '../branches-cleanup.mjs';
import { HARD_KEEP, loadConfig } from '../branches-cleanup.mjs';

const NOW = Date.parse('2026-11-06T03:00:00Z');
const H = 3600_000;
const iso = (hAgo) => new Date(NOW - hAgo * H).toISOString();
const sha = (c) => c.repeat(40);
const br = (name, c, hAgo = 100) => ({ name, sha: sha(c), committedAt: iso(hAgo) });
const pr = (number, headRef, c, state, merged = false) => ({ number, headRef, headSha: sha(c), state, merged });
const act = (plan, name) => plan.find((p) => p.branch === name);

test('plán: všechny případy ze zadání', () => {
  const plan = planCleanup({
    now: NOW,
    branches: [br('main', 'a'), br('open', 'b'), br('young', 'c', 2), br('old-nopr', 'd'), br('closed', 'e'), br('merged-same', 'f'), br('merged-diff', '1'),
      br('docs-regen/auto', '2'), br('deploy-records/y', '3'), br('custom/keep', '4'), br('closed-young', '5', 3)],
    prs: [pr(1, 'open', 'b', 'open'), pr(2, 'closed', 'e', 'closed'), pr(3, 'merged-same', 'f', 'closed', true), pr(4, 'merged-diff', '0', 'closed', true), pr(5, 'closed-young', '5', 'closed')],
    config: { keep: ['custom/*'] }, defaultBranch: 'main',
  });
  assert.equal(act(plan, 'main').action, 'keep');
  assert.equal(act(plan, 'open').action, 'keep');
  assert.equal(act(plan, 'young').action, 'keep');
  assert.equal(act(plan, 'closed-young').action, 'keep');
  assert.equal(act(plan, 'docs-regen/auto').action, 'keep');
  assert.equal(act(plan, 'deploy-records/y').action, 'keep');
  assert.equal(act(plan, 'custom/keep').action, 'keep');
  assert.deepEqual([act(plan, 'old-nopr').action, act(plan, 'old-nopr').tag], ['archive', 'archiv/old-nopr']);
  assert.equal(act(plan, 'closed').action, 'archive');
  assert.equal(act(plan, 'merged-same').action, 'delete');
  assert.equal(act(plan, 'merged-diff').action, 'archive');
  assert.equal(summarize(plan), 'smazáno 1 · archivováno 3 · ponecháno 7');
});

test('plán: otevřené PR vyhrává i nad starším zavřeným/sloučeným a nad stářím', () => {
  const plan = planCleanup({ now: NOW, branches: [br('x', 'a', 1000)], prs: [pr(1, 'x', 'a', 'closed', true), pr(2, 'x', 'a', 'open')] , defaultBranch: 'main' });
  assert.equal(plan[0].action, 'keep');
});

test('plán: poslední PR rozhoduje (novější zavřené po sloučeném = archiv)', () => {
  const plan = planCleanup({ now: NOW, branches: [br('x', 'a')], prs: [pr(1, 'x', 'a', 'closed', true), pr(2, 'x', 'a', 'closed')] , defaultBranch: 'main' });
  assert.equal(plan[0].action, 'archive');
});

test('plán: kolize tagu — stejná SHA = jen smazat, jiná SHA = přípona, dvě větve se stejným jménem tagu', () => {
  const plan = planCleanup({
    now: NOW,
    branches: [br('a/b', '1'), br('a-b', '2'), br('c/d', '3'), br('e', '4')],
    prs: [], defaultBranch: 'main',
    tags: { 'archiv/c-d': sha('3'), 'archiv/e': sha('9') },
  });
  assert.equal(act(plan, 'c/d').tag, undefined);
  assert.equal(act(plan, 'c/d').tagExists, 'archiv/c-d');
  assert.equal(act(plan, 'e').tag, `archiv/e-${'4'.repeat(7)}`);
  assert.notEqual(act(plan, 'a/b').tag, act(plan, 'a-b').tag);
});

test('plán: neznámé datum commitu = ponechat; PR z forku se neřeší (filtr v loadState)', () => {
  const plan = planCleanup({ now: NOW, branches: [{ name: 'x', sha: sha('a'), committedAt: 'nesmysl' }], prs: [] , defaultBranch: 'main' });
  assert.equal(plan[0].action, 'keep');
});

// --- falešný GitHub: 250 větví přes 3 stránky, záznam volání v pořadí ---
function fakeFetch({ branches, pulls, tags = [], defaultBranch = 'main', dates = {}, failTag = new Set() }) {
  const calls = [];
  const json = (d, status = 200) => new Response(d == null ? null : JSON.stringify(d), { status });
  const page = (arr, u) => { const p = Number(u.searchParams.get('page')); const n = Number(u.searchParams.get('per_page')); return arr.slice((p - 1) * n, p * n); };
  const fetchFn = async (url, init = {}) => {
    const u = new URL(url); const method = init.method ?? 'GET'; const path = u.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '');
    calls.push({ method, path, page: u.searchParams.get('page') });
    let m;
    if (path === '' ) return json({ default_branch: defaultBranch });
    if (path === '/branches') return json(page(branches.map((b) => ({ name: b.name, commit: { sha: b.sha } })), u));
    if (path === '/pulls') return json(page(pulls, u));
    if (path.startsWith('/git/matching-refs/tags/archiv')) return json(tags.map(([t, s]) => ({ ref: `refs/tags/${t}`, object: { sha: s } })));
    if ((m = path.match(/^\/commits\/(.+)$/))) return json({ commit: { committer: { date: dates[m[1]] ?? iso(500) } } });
    if ((m = path.match(/^\/git\/ref\/heads\/(.+)$/))) { const b = branches.find((x) => x.name === decodeURIComponent(m[1])); return b ? json({ object: { sha: b.sha } }) : json({}, 404); }
    if (method === 'POST' && path === '/git/refs') { const b = JSON.parse(init.body); if (failTag.has(b.ref)) return json({}, 403); tags.push([b.ref.replace('refs/tags/', ''), b.sha]); return json({}, 201); }
    if (method === 'DELETE' && (m = path.match(/^\/git\/refs\/heads\/(.+)$/))) return json(null, 204);
    return json({}, 418);
  };
  return { fetchFn, calls };
}

test('250 větví přes 3 stránky: plán je úplný a první mazání přijde až po posledním čtení', async () => {
  const branches = [br('main', 'a')];
  for (let i = 0; i < 249; i++) branches.push({ name: `claude/b${String(i).padStart(3, '0')}`, sha: i.toString(16).padStart(40, '0'), committedAt: iso(100) });
  const { fetchFn, calls } = fakeFetch({ branches, pulls: [] });
  const out = [];
  const code = await main(['--ostre'], { env: { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r' }, fetchFn, log: (s) => out.push(s), err: () => {}, now: NOW, config: { minAgeH: 48, keep: [] } });
  assert.equal(code, 0);
  assert.equal(calls.filter((c) => c.path === '/branches').length, 3);
  const firstMutation = calls.findIndex((c) => c.method !== 'GET');
  const lastRead = calls.map((c) => c.method === 'GET' && (c.path === '/branches' || c.path === '/pulls' || c.path.startsWith('/commits/'))).lastIndexOf(true);
  assert.ok(firstMutation > lastRead, 'mazání až po načtení všeho');
  assert.equal(calls.filter((c) => c.method === 'DELETE').length, 249);
  assert.ok(!calls.some((c) => c.method === 'DELETE' && /main/.test(c.path)));
  assert.match(out.at(-1), /archivováno 249 · ponecháno 1/);
});

test('dry-run (výchozí) nic nemění', async () => {
  const { fetchFn, calls } = fakeFetch({ branches: [br('main', 'a'), br('old', 'b')], pulls: [] });
  const code = await main([], { env: { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r' }, fetchFn, log: () => {}, err: () => {}, now: NOW, config: { minAgeH: 48, keep: [] } });
  assert.equal(code, 0);
  assert.ok(calls.every((c) => c.method === 'GET'));
});

test('selhání založení tagu = větev se nesmaže a běh skončí chybou', async () => {
  const { fetchFn, calls } = fakeFetch({ branches: [br('main', 'a'), br('old', 'b')], pulls: [], failTag: new Set(['refs/tags/archiv/old']) });
  const code = await main(['--ostre'], { env: { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r' }, fetchFn, log: () => {}, err: () => {}, now: NOW, config: { minAgeH: 48, keep: [] } });
  assert.equal(code, 1);
  assert.ok(!calls.some((c) => c.method === 'DELETE'));
});

test('applyPlan: nikdy nemaže main ani výjimku, ani větev se změněnou hlavou', async () => {
  const { fetchFn, calls } = fakeFetch({ branches: [br('main', 'a'), br('moved', 'c')], pulls: [] });
  const gh = githubClient({ token: 't', repo: 'o/r', fetchFn });
  const failed = await applyPlan(gh, [
    { branch: 'main', sha: sha('a'), action: 'delete', reason: 'x' },
    { branch: 'docs-regen/auto', sha: sha('a'), action: 'delete', reason: 'x' },
    { branch: 'moved', sha: sha('d'), action: 'delete', reason: 'x' },
  ], { log: () => {}, defaultBranch: 'main' });
  assert.equal(failed, 2);
  assert.ok(!calls.some((c) => c.method === 'DELETE'));
});

test('loadState: PR z forku se ignoruje, datum commitu se nečte u větví s otevřeným PR', async () => {
  const pulls = [
    { number: 1, state: 'open', merged_at: null, created_at: '', head: { ref: 'x', sha: sha('a'), repo: { full_name: 'o/r' } } },
    { number: 2, state: 'open', merged_at: null, created_at: '', head: { ref: 'y', sha: sha('b'), repo: { full_name: 'fork/r' } } },
  ];
  const { fetchFn, calls } = fakeFetch({ branches: [br('main', 'a'), br('x', 'a'), br('y', 'b')], pulls });
  const st = await loadState(githubClient({ token: 't', repo: 'o/r', fetchFn }), 'o/r', { now: NOW });
  assert.equal(st.prs.length, 1);
  assert.deepEqual(calls.filter((c) => c.path.startsWith('/commits/')).map((c) => c.path), [`/commits/${sha('b')}`]);
});

test('chyba API při načítání stavu (GET /pulls = 403): nic se nemaže, chyba v $GITHUB_STEP_SUMMARY, exit 1', async () => {
  const { fetchFn, calls } = fakeFetch({ branches: [br('main', 'a'), br('old', 'b')], pulls: [] });
  const failing = async (url, init) => (new URL(url).pathname.endsWith('/pulls') ? new Response('{}', { status: 403 }) : fetchFn(url, init));
  const summary = join(mkdtempSync(join(tmpdir(), 'bc-')), 'summary.md');
  const errs = [];
  const code = await main(['--ostre'], { env: { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_STEP_SUMMARY: summary }, fetchFn: failing, log: () => {}, err: (s) => errs.push(s), now: NOW, config: { minAgeH: 48, keep: [] } });
  assert.equal(code, 1);
  assert.ok(!calls.some((c) => c.method !== 'GET'));
  assert.match(readFileSync(summary, 'utf8'), /selhal při načítání stavu: GET \/pulls\S* → HTTP 403.*Nic nebylo smazáno/s);
  assert.match(errs.join('\n'), /HTTP 403/);
});

test('špatné použití: neznámý parametr / oba režimy / chybí token = exit 2', async () => {
  const env = { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r' };
  const o = { log: () => {}, err: () => {}, config: {} };
  assert.equal(await main(['--x'], { env, ...o }), 2);
  assert.equal(await main(['--dry-run', '--ostre'], { env, ...o }), 2);
  assert.equal(await main([], { env: {}, ...o }), 2);
});

test('planCleanup / applyPlan without the default branch refuse to run (fail closed, no hard-coded master)', async () => {
  assert.throws(() => planCleanup({ now: NOW, branches: [br('x', 'a')], prs: [] }), /defaultBranch/);
  await assert.rejects(() => applyPlan({}, [], { log: () => {} }), /defaultBranch/);
});

test('the default branch is kept whatever its name is', () => {
  const plan = planCleanup({ now: NOW, branches: [br('trunk', 'a'), br('main', 'b')], prs: [], defaultBranch: 'trunk' });
  assert.equal(act(plan, 'trunk').action, 'keep');
  assert.equal(act(plan, 'main').action, 'archive');
});

test('loadConfig: safeguards from workflows.branchesCleanup of the project config, defaults when absent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bc-cfg-'));
  const write = (extra) => writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'o/r', defaultBranch: 'main' }, ...extra }));
  write({});
  assert.deepEqual(loadConfig(dir), { minAgeH: 48, keep: [] });
  write({ workflows: { branchesCleanup: { minAgeH: 72, keep: ['wip/*'] } } });
  assert.deepEqual(loadConfig(dir), { minAgeH: 72, keep: ['wip/*'] });
  write({ workflows: { branchesCleanup: { minAgeH: 0 } } });
  assert.throws(() => loadConfig(dir), /minAgeH/);
});

test('a config that does not load = exit 2, nothing is read from GitHub', async () => {
  const { fetchFn, calls } = fakeFetch({ branches: [br('main', 'a')], pulls: [] });
  const prev = process.env.TEAMWAIN_PROJECT_ROOT;
  process.env.TEAMWAIN_PROJECT_ROOT = mkdtempSync(join(tmpdir(), 'bc-none-'));
  try { assert.equal(await main(['--ostre'], { env: { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r' }, fetchFn, log: () => {}, err: () => {}, now: NOW }), 2); } finally { if (prev === undefined) delete process.env.TEAMWAIN_PROJECT_ROOT; else process.env.TEAMWAIN_PROJECT_ROOT = prev; }
  assert.equal(calls.length, 0);
});

test('hard exemptions stay and the archive prefix ends with a slash', () => {
  assert.deepEqual(HARD_KEEP, ['docs-regen/*', 'deploy-records/*', 'claude/teamwain-schedule', 'teamwain-map', 'teamwain-previews', 'teamwain/zkouska']);
  assert.ok(ARCHIVE_PREFIX.endsWith('/'));
});

test('T259 (#1584): the branch of the trials holds the commit of a change and may rest for weeks, and still it is never archived, whatever the settings say', () => {
  const plan = planCleanup({ now: NOW, branches: [br('main', 'a'), br('teamwain/zkouska', 'b', 1000), br('teamwain/zkouska-old', 'c', 1000)], prs: [], defaultBranch: 'main', config: { keep: [] } });
  assert.deepEqual(plan.map((p) => [p.branch, p.action]), [['main', 'keep'], ['teamwain/zkouska', 'keep'], ['teamwain/zkouska-old', 'archive']]);
});

test('T183 (#1389): the branch of the previews and pictures has no PR and may rest for weeks, and still it is never archived', () => {
  const plan = planCleanup({ now: NOW, branches: [br('main', 'a'), br('teamwain-previews', 'b', 1000), br('teamwain-previews-old', 'c', 1000)], prs: [], defaultBranch: 'main' });
  assert.equal(act(plan, 'teamwain-previews').action, 'keep');
  assert.equal(act(plan, 'teamwain-previews-old').action, 'archive'); // the exact name only
});
