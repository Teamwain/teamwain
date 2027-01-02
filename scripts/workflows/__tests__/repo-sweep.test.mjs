// UKLID-1 (#1432): repo-sweep.mjs — týdenní úklid zadání a větví nad falešným GitHub API. Bez sítě.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ghClient } from '#core/github/gh.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { copyProject } from '#core/fixtures/project.mjs';
import { sweep, formatSummary, branchesToDelete, MAX_ISSUES, MAX_BRANCHES } from '../repo-sweep.mjs';

const PROJECT = copyProject();
process.env.TEAMWAIN_PROJECT_ROOT = PROJECT;
const cfg = loadWorkQueue(PROJECT);
const NOW = Date.parse('2026-11-18T12:00:00Z');
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();
const pr = (number, ref, { merged = true, age = 10, body = '', repo = 'o/r' } = {}) => ({ number, body, merged_at: merged ? daysAgo(age) : null, closed_at: daysAgo(age), base: { ref: 'main' }, head: { ref, sha: `sha-${ref}`, repo: { full_name: repo } } });

/** Falešné API. issues: {N: {state, labels:[…]}}; closed / open = seznamy PR; calls = zápisy. */
function fake({ issues = {}, closed = [], open = [], refSha = {}, openFailPage2 = false }) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const path = u.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '');
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    if (method !== 'GET') calls.push({ method, path, body });
    const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s });
    let m;
    if (method === 'GET' && path === '/pulls' && u.searchParams.get('state') === 'open') {
      if ((u.searchParams.get('page') ?? '1') !== '1') return openFailPage2 ? json({ message: 'boom' }, 500) : json([]);
      return json(open);
    }
    if (method === 'GET' && (m = path.match(/^\/git\/ref\/heads\/(.+)$/))) { const ref = decodeURIComponent(m[1]); return refSha[ref] === null ? json({ message: 'nf' }, 404) : json({ object: { sha: refSha[ref] ?? `sha-${ref}` } }); }
    if (method === 'GET' && path === '/pulls') return json((u.searchParams.get('page') ?? '1') === '1' ? closed : []);
    if (method === 'GET' && path === '/issues') {
      const label = u.searchParams.get('labels');
      return json(Object.entries(issues).filter(([, i]) => (i.state ?? 'open') === 'open' && i.labels.includes(label)).map(([n, i]) => ({ number: Number(n), state: 'open', labels: i.labels.map((name) => ({ name })) })));
    }
    if (method === 'GET' && (m = path.match(/^\/pulls\/(\d+)$/))) { const p = closed.find((x) => x.number === Number(m[1])); return p ? json({ ...p, merged: !!p.merged_at }) : json({ message: 'nf' }, 404); }
    if (method === 'GET' && (m = path.match(/^\/issues\/(\d+)$/))) { const i = issues[m[1]]; return i ? json({ number: Number(m[1]), state: i.state ?? 'open', labels: i.labels.map((name) => ({ name })) }) : json({ message: 'nf' }, 404); }
    if (method === 'POST' && (m = path.match(/^\/issues\/(\d+)\/labels$/))) { issues[m[1]].labels.push(...body.labels); return json([]); }
    if (method === 'DELETE' && (m = path.match(/^\/issues\/(\d+)\/labels\/(.+)$/))) { issues[m[1]].labels = issues[m[1]].labels.filter((l) => l !== decodeURIComponent(m[2])); return json([]); }
    if (method === 'POST' && /\/comments$/.test(path)) return json({}, 201);
    if (method === 'PATCH' && (m = path.match(/^\/issues\/(\d+)$/))) { issues[m[1]].state = body.state; return json({}); }
    if (method === 'DELETE' && path.startsWith('/git/refs/heads/')) return new Response(null, { status: 204 });
    return json({ message: 'fake' }, 418);
  };
  return { calls, gh: ghClient({ token: 't', repo: 'o/r', fetchImpl, retries: 0 }) };
}
const closesOf = (calls) => calls.filter((c) => c.method === 'PATCH').map((c) => c.path);
const delsOf = (calls) => calls.filter((c) => c.method === 'DELETE' && c.path.startsWith('/git/refs/heads/')).map((c) => decodeURIComponent(c.path.slice('/git/refs/heads/'.length)));

test('issue: prompt:slouceno → zavřít; review se sloučeným PR → štítek + zavření; review bez sloučeného PR beze změny', async () => {
  const issues = { 1: { labels: ['prompt', 'prompt:slouceno'] }, 2: { labels: ['prompt', 'prompt:review'] }, 3: { labels: ['prompt', 'prompt:review'] }, 4: { labels: ['bug', 'prompt:slouceno'] } };
  const { gh, calls } = fake({ issues, closed: [pr(50, 'feat/a', { age: 1, body: 'Refs #2' }), pr(51, 'feat/b', { merged: false, age: 1, body: 'Refs #3' })] });
  const r = await sweep({ gh, cfg, now: NOW });
  assert.deepEqual(r.closedIssues, [1]);
  assert.deepEqual(r.syncedIssues, [2]);
  assert.deepEqual(closesOf(calls).sort(), ['/issues/1', '/issues/2']);
  assert.deepEqual(issues[2].labels, ['prompt', 'prompt:slouceno']);
  assert.deepEqual(issues[3].labels, ['prompt', 'prompt:review'], 'bez sloučeného PR beze změny');
  assert.equal(issues[4].state, undefined, 'bez štítku prompt se nesahá');
});

test('větve: sloučené / zavřené PR starší 7 dní → smazat; mladší, otevřené PR, master a prefixy vlaku ne; cizí fork ne', async () => {
  const closed = [pr(1, 'feat/old', { age: 10 }), pr(2, 'feat/zavrene', { merged: false, age: 8 }), pr(3, 'feat/young', { age: 3 }), pr(4, 'feat/open', { age: 30 }),
    pr(5, 'main', { age: 30 }), pr(6, 'release/batch-9', { age: 30 }), pr(7, 'release-train/x', { age: 30 }), pr(8, 'captain/x', { age: 30 }), pr(9, 'batch/x', { age: 30 }), pr(10, 'fork-branch', { age: 30, repo: 'x/y' }), pr(11, 'feat/old', { age: 12 })];
  const { gh, calls } = fake({ closed, open: [{ head: { ref: 'feat/open' } }] });
  const r = await sweep({ gh, cfg, now: NOW });
  assert.deepEqual(r.deletedBranches, ['feat/old', 'feat/zavrene']);
  assert.deepEqual(delsOf(calls), ['feat/old', 'feat/zavrene']);
  assert.match(formatSummary(r), /smazané větve: 2 \(feat\/old, feat\/zavrene\)/);
});

test('limity: nejvýš 150 issue a 200 větví za běh', async () => {
  const issues = Object.fromEntries(Array.from({ length: MAX_ISSUES + 5 }, (_, i) => [i + 1, { labels: ['prompt', 'prompt:slouceno'] }]));
  const closed = Array.from({ length: MAX_BRANCHES + 7 }, (_, i) => pr(1000 + i, `feat/b${i}`, { age: 20 }));
  const { gh } = fake({ issues, closed });
  const r = await sweep({ gh, cfg, now: NOW });
  assert.equal(r.closedIssues.length, MAX_ISSUES);
  assert.equal(r.deletedBranches.length, MAX_BRANCHES);
  assert.ok(r.capped.length >= 1);
  assert.match(formatSummary(r), /limit dosažen/);
});

test('--dry-run nic nezapíše, souhrn ukazuje, co by se stalo', async () => {
  const issues = { 1: { labels: ['prompt', 'prompt:slouceno'] }, 2: { labels: ['prompt', 'prompt:review'] } };
  const { gh, calls } = fake({ issues, closed: [pr(50, 'feat/a', { age: 1, body: 'Refs #2' }), pr(51, 'feat/old', { age: 20 })] });
  const r = await sweep({ gh, cfg, dryRun: true, now: NOW });
  assert.equal(calls.length, 0);
  assert.deepEqual([r.closedIssues, r.syncedIssues, r.deletedBranches], [[1], [2], ['feat/old']]);
  const text = formatSummary(r, { dryRun: true });
  assert.match(text, /dry-run/);
  console.log(text);
});

test('branchesToDelete: čistá funkce — hranice 7 dní, chybějící data a názvy se přeskočí', () => {
  const base = { openHeads: new Set(), now: NOW, repo: 'o/r', defaultBranch: 'main' };
  assert.deepEqual(branchesToDelete({ ...base, closed: [pr(1, 'a', { age: 7 }), pr(2, 'b', { age: 6.9 }), { head: {} }, { head: { ref: 'c', repo: { full_name: 'o/r' } }, closed_at: 'x' }] }), ['a']);
});

test('POUCENI(#1432/#1268): prompt-label-sync.mjs na repo-sweep nesahá (žádný import( ani odkaz)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../prompt-label-sync.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /import\(/);
  assert.doesNotMatch(src, /repo-sweep/);
});

test('větev se hlavou liší od PR (nebo neexistuje) → nesmazána, v souhrnu jako přeskočená', async () => {
  const closed = [pr(1, 'feat/moved', { age: 20 }), pr(2, 'feat/gone', { age: 20 }), pr(3, 'feat/ok', { age: 20 })];
  const { gh, calls } = fake({ closed, refSha: { 'feat/moved': 'jina-hlava', 'feat/gone': null } });
  const r = await sweep({ gh, cfg, now: NOW });
  assert.deepEqual(delsOf(calls), ['feat/ok']);
  assert.equal(r.skipped.length, 2);
  assert.equal(r.errors.length, 0);
  assert.match(formatSummary(r), /přeskočené větve: 2/);
});

test('dvě uzavřená PR téže větve: nejnovější (před 2 dny) rozhoduje → nesmazána', async () => {
  const { gh, calls } = fake({ closed: [pr(1, 'feat/reuse', { age: 30 }), pr(2, 'feat/reuse', { age: 2 })] });
  const r = await sweep({ gh, cfg, now: NOW });
  assert.deepEqual(delsOf(calls), []);
  assert.deepEqual(r.deletedBranches, []);
});

test('otevřená PR nejdou načíst celá (100 řádků a další stránka selže) → větve se nemažou, ⚠️ v souhrnu', async () => {
  const open = Array.from({ length: 100 }, (_, i) => ({ head: { ref: `open/${i}` } }));
  const { gh, calls } = fake({ closed: [pr(1, 'feat/old', { age: 20 })], open, openFailPage2: true });
  const r = await sweep({ gh, cfg, now: NOW });
  assert.deepEqual(delsOf(calls), []);
  assert.match(formatSummary(r), /větve se v tomto běhu nemažou/);
});

test('T107B (#1238): bez úklidu větví (`branches: false`) se issue srovnají a žádná větev se nesmaže', async () => {
  const world = () => fake({ issues: { 1: { labels: ['prompt', 'prompt:slouceno'] } }, closed: [pr(50, 'feat/old', { age: 30 })] });
  const on = world();
  await sweep({ gh: on.gh, cfg, now: NOW });
  assert.deepEqual(delsOf(on.calls), ['feat/old'], 'jinak by ji smazal');
  const off = world();
  const r = await sweep({ gh: off.gh, cfg, now: NOW, branches: false });
  assert.deepEqual([r.closedIssues, r.deletedBranches, delsOf(off.calls)], [[1], [], []]);
});
