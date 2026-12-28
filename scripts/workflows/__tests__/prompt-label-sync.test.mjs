// PROVOZ-FIX-1 (#978, řez 4a): prompt-label-sync.mjs — čisté funkce, běh nad falešným GitHubem a hlídání workflowu. Bez sítě.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { ghClient } from '#core/github/gh.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { copyProject } from '#core/fixtures/project.mjs';
import { extractRefs, labelPlan, readEvent, syncLabels, syncMergedPr, mergedLabelLines, parseBackfill, backfill, MAX_BACKFILL } from '../prompt-label-sync.mjs';

// Port: the project (default branch `main`, label names) is the shared fixture, not the upstream repo.
const PROJECT = copyProject();
process.env.TEAMWAIN_PROJECT_ROOT = PROJECT;
const cfg = loadWorkQueue(PROJECT);
const CLI = join(import.meta.dirname, '..', 'prompt-label-sync.mjs');

/** Falešný GitHub: issues {N: {state, labels:[jména], pull_request?}}, pulls {N: {merged, body, base}}; zapisuje volání, štítky mění v paměti. */
function fake(issues, pulls = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(String(url)).pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '');
    const method = init.method ?? 'GET';
    calls.push({ method, path, body: init.body ? JSON.parse(init.body) : null });
    const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s });
    let m;
    if (method === 'GET' && (m = path.match(/^\/pulls\/(\d+)$/))) return pulls[m[1]] ? json({ number: Number(m[1]), base: { ref: 'main' }, ...pulls[m[1]] }) : json({ message: 'Not Found' }, 404);
    if (method === 'GET' && (m = path.match(/^\/issues\/(\d+)$/))) {
      const i = issues[m[1]];
      return i ? json({ number: Number(m[1]), state: i.state ?? 'open', pull_request: i.pull_request, labels: i.labels.map((name) => ({ name })) }) : json({ message: 'Not Found' }, 404);
    }
    if (method === 'POST' && (m = path.match(/^\/issues\/(\d+)\/comments$/))) return json({ id: 1 }, 201);
    if (method === 'PATCH' && (m = path.match(/^\/issues\/(\d+)$/))) { Object.assign(issues[m[1]], { state: JSON.parse(init.body).state, reason: JSON.parse(init.body).state_reason }); return json({}); }
    if (method === 'POST' && (m = path.match(/^\/issues\/(\d+)\/labels$/))) { issues[m[1]].labels.push(...JSON.parse(init.body).labels); return json([]); }
    if (method === 'DELETE' && (m = path.match(/^\/issues\/(\d+)\/labels\/(.+)$/))) {
      const name = decodeURIComponent(m[2]);
      if (!issues[m[1]].labels.includes(name)) return json({ message: 'Label does not exist' }, 404);
      issues[m[1]].labels = issues[m[1]].labels.filter((l) => l !== name);
      return json([]);
    }
    return json({ message: 'neznámé' }, 418);
  };
  return { calls, gh: ghClient({ token: 't', repo: 'o/r', fetchImpl, retries: 0 }) };
}

describe('extractRefs', () => {
  test('všechna Refs #N, seznamy, duplicity, jen čísla', () => {
    assert.deepEqual(extractRefs('Refs #936 · Refs #806 (milník)'), [936, 806]);
    assert.deepEqual(extractRefs('refs #1, #2 & #3\n\nRefs #1'), [1, 2, 3]);
    assert.deepEqual(extractRefs('Closes #5 a bez klíčového slova #7'), []);
    assert.deepEqual(extractRefs('Refs #0 Refs #99999999999'), []);
    assert.deepEqual(extractRefs(null), []);
  });
  test('text z popisu se nikdy nedostane dál než jako číslo; strop počtu', () => {
    assert.deepEqual(extractRefs('Refs #12 `rm -rf /` $(id) ; Refs #13'), [12, 13]);
    assert.equal(extractRefs(Array.from({ length: 50 }, (_, i) => `Refs #${i + 1}`).join('\n')).length, 20);
  });
});

describe('labelPlan', () => {
  const mk = (labels, over = {}) => ({ state: 'open', labels, ...over });
  test('pripraveno → slouceno, ostatní stavové pryč, cizí štítky zůstanou', () => {
    assert.deepEqual(labelPlan(mk(['prompt', 'prompt:pripraveno', 'opravar-1']), cfg), { add: ['prompt:slouceno'], remove: ['prompt:pripraveno'] });
    assert.deepEqual(labelPlan(mk(['prompt', 'prompt:bezi', 'prompt:review', 'prompt:blokovano']), cfg), { add: ['prompt:slouceno'], remove: ['prompt:bezi', 'prompt:review', 'prompt:blokovano'] });
  });
  test('přeskočí: bez prompt, PR, zavřené, už srovnané', () => {
    assert.ok(labelPlan(mk(['bug']), cfg).skip);
    assert.ok(labelPlan(mk(['prompt'], { pull_request: {} }), cfg).skip);
    assert.ok(labelPlan(mk(['prompt', 'prompt:pripraveno'], { state: 'closed' }), cfg).skip);
    assert.deepEqual(labelPlan(mk(['prompt', 'prompt:slouceno']), cfg), { add: [], remove: [] });
  });
});

describe('readEvent', () => {
  const ev = (pr, repo = 'o/r') => ({ pull_request: { merged: true, number: 5, body: 'Refs #1', base: { ref: 'main' }, ...pr }, repository: { full_name: repo } });
  test('jen sloučené PR do master v tomto repu', () => {
    assert.deepEqual(readEvent(ev({}), { repo: 'o/r' }), { ok: true, number: 5, body: 'Refs #1', sha: null });
    assert.equal(readEvent(ev({ merged: false }), { repo: 'o/r' }).ok, false);
    assert.equal(readEvent(ev({ base: { ref: 'dev' } }), { repo: 'o/r' }).ok, false);
    assert.equal(readEvent(ev({}, 'x/y'), { repo: 'o/r' }).ok, false);
    assert.equal(readEvent({}, { repo: 'o/r' }).ok, false);
  });
});

describe('syncLabels', () => {
  test('srovná #939 a #570 ve stavu pripraveno/review, přeskočí neexistující, PR a zavřené; zavře se jen sloučené (completed + komentář)', async () => {
    const issues = {
      939: { labels: ['prompt', 'prompt:pripraveno'] }, 570: { labels: ['prompt', 'prompt:review', 'x'] },
      7: { labels: ['bug'] }, 8: { labels: ['prompt', 'prompt:pripraveno'], state: 'closed' }, 9: { labels: [], pull_request: {} },
    };
    const { gh, calls } = fake(issues);
    const r = await syncLabels({ gh, refs: [939, 570, 7, 8, 9, 404, 55], prNumber: 55, cfg });
    assert.deepEqual(r.changed, [939, 570]);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.skipped.map(([n]) => n), [7, 8, 9, 404, 55]);
    assert.deepEqual(issues[939].labels, ['prompt', 'prompt:slouceno']);
    assert.deepEqual(issues[570].labels, ['prompt', 'x', 'prompt:slouceno']);
    assert.deepEqual([issues[939].state, issues[939].reason, issues[570].state], ['closed', 'completed', 'closed']);
    assert.deepEqual(calls.filter((c) => c.method === 'PATCH').map((c) => c.path), ['/issues/939', '/issues/570'], 'zavřeno jen sloučené, ne přeskočené');
    assert.match(calls.find((c) => c.path === '/issues/939/comments').body.body, /^Sloučeno v PR #55\. Provozní ověření: registr zapojení\.$/);
    // pořadí: štítek přidat, odebrat, komentář, zavřít
    const i = calls.filter((c) => c.path.startsWith('/issues/939'));
    assert.deepEqual(i.slice(1).map((c) => c.method), ['POST', 'DELETE', 'POST', 'PATCH']);
    assert.equal(i[2].path, '/issues/939/labels/prompt%3Apripraveno');
  });
  test('druhý běh nic nemění; dry-run nepíše; chyba API u jednoho issue neshodí ostatní', async () => {
    const issues = { 1: { labels: ['prompt', 'prompt:bezi'] }, 2: { labels: ['prompt', 'prompt:slouceno'], state: 'closed' } };
    const { gh, calls } = fake(issues);
    const dry = await syncLabels({ gh, refs: [1], prNumber: 9, cfg, dryRun: true });
    assert.deepEqual(dry.changed, [1]);
    assert.equal(calls.filter((c) => c.method !== 'GET').length, 0);
    await syncLabels({ gh, refs: [1, 2], prNumber: 9, cfg });
    const again = await syncLabels({ gh, refs: [1, 2], prNumber: 9, cfg });
    assert.deepEqual(again.changed, []);
    const broken = ghClient({ token: 't', repo: 'o/r', retries: 0, fetchImpl: async () => new Response('x', { status: 403 }) });
    const r = await syncLabels({ gh: broken, refs: [3, 4], prNumber: 9, cfg });
    assert.equal(r.errors.length, 2);
  });
});

describe('DLUH-3B4 (#1112): syncMergedPr (kapitán po sloučení) a --backfill', () => {
  test('syncMergedPr: Refs z popisu sloučeného PR; nesloučené / jiný base / bez Refs = přeskočit; chyba API nehází', async () => {
    const issues = { 1096: { labels: ['prompt', 'prompt:review'] } };
    const { gh } = fake(issues, { 1099: { merged: true, body: 'Refs #1096' }, 5: { merged: false, body: 'Refs #1096' }, 6: { merged: true, body: 'Refs #1096', base: { ref: 'dev' } }, 8: { merged: true, body: 'nic' } });
    const r = await syncMergedPr({ gh, n: 1099, cfg });
    assert.deepEqual(r.refs, [1096]);
    assert.deepEqual(issues[1096].labels, ['prompt', 'prompt:slouceno']);
    assert.equal(issues[1096].state, 'closed');
    assert.match(mergedLabelLines(r)[0], /^✅ štítky #1099: Refs #1096 → srovnáno 1/);
    for (const n of [5, 6, 8]) assert.ok((await syncMergedPr({ gh, n, cfg })).skip, `#${n}`);
    const e = await syncMergedPr({ gh, n: 404, cfg });
    assert.ok(e.error);
    assert.match(mergedLabelLines(e)[0], /^⚠️ štítky #404: /);
    // recenze #1118 bod 5: PR načtené kapitánem před sloučením → žádné GET /pulls/N
    issues[1096].labels = ['prompt', 'prompt:review'];
    const { gh: gh2, calls: calls2 } = fake(issues);
    const pre = await syncMergedPr({ gh: gh2, n: 1099, cfg, merged: { body: 'Refs #1096', base: { ref: 'main' } } });
    assert.deepEqual(pre.refs, [1096]);
    assert.equal(calls2.filter((c) => c.path.startsWith('/pulls/')).length, 0);
    assert.ok((await syncMergedPr({ gh: gh2, n: 1099, cfg, merged: { body: 'Refs #1096', base: { ref: 'dev' } } })).skip, 'base dál hlídaný');
    const thrower = { call: async () => { throw new Error('boom'); } };
    assert.deepEqual(await syncMergedPr({ gh: thrower, n: 1, cfg }), { n: 1, error: 'boom' });
  });
  test('parseBackfill: jen čísla oddělená čárkou, bez duplicit, nejvýš MAX_BACKFILL; jinak null', () => {
    assert.deepEqual(parseBackfill('1098,1099,1098'), [1098, 1099]);
    assert.equal(MAX_BACKFILL, 20);
    assert.equal(parseBackfill(Array.from({ length: 21 }, (_, i) => i + 1).join(',')), null);
    for (const bad of [undefined, '', '0', '1,,2', '1;2', '#1', '1 2', '$(id)', '--apply']) assert.equal(parseBackfill(bad), null, String(bad));
  });
  test('--backfill bez --apply nic nezapíše (jen plán); s apply srovná', async () => {
    const issues = { 1096: { labels: ['prompt', 'prompt:review'] }, 1092: { labels: ['prompt', 'prompt:review'] } };
    const { gh, calls } = fake(issues, { 1098: { merged: true, body: 'Refs #1096' }, 1099: { merged: true, body: 'Refs #1092' } });
    const out = [];
    assert.equal(await backfill({ gh, prs: [1098, 1099], cfg, log: (l) => out.push(l) }), 0);
    assert.equal(calls.filter((c) => c.method !== 'GET').length, 0, 'dry-run nepíše');
    assert.deepEqual(issues[1096].labels, ['prompt', 'prompt:review']);
    assert.ok(out.some((l) => /PR #1098 #1096: \+ \[prompt:slouceno\] − \[prompt:review\] \+ zavřít \(dry-run\)/.test(l)), out.join('\n'));
    assert.match(out.at(-1), /dry-run \(nic nezapsáno/);
    await backfill({ gh, prs: [1098, 1099], cfg, apply: true, log: () => {} });
    assert.deepEqual(issues[1092].labels, ['prompt', 'prompt:slouceno']);
  });
  test('CLI --backfill: špatný vstup = exit 2 bez sítě', async () => {
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync(process.execPath, [CLI, '--backfill', '1;rm'], { encoding: 'utf8', env: { PATH: process.env.PATH, GH_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', TEAMWAIN_PROJECT_ROOT: PROJECT } });
    assert.equal(r.status, 2);
  });
});

