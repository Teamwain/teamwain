// Ported from <upstream> scripts/release/__tests__/captain-plan-tap-label.test.mjs (TAP-STITEK-1, #1553): a ready label from github-actions[bot] (tap) counts only with a
// review-sha record from trust.actors AND a success tap of B on the same head; otherwise rejected as before (#615). State of GitHub after the real applyTap → the real plan CLI
// (scripted fetch, no network) → the PR is in `order`, not in `rejected`. Port: `deliver` instead of `send`, the default branch is `main`, the trust list comes from the project data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '#core/train/cli/plan.mjs';
import { applyTap, requestApprovals, B_CONTEXT } from '#core/approval/b-approval.mjs';
import { REVIEW_CONTEXT } from '#core/approval/review-record.mjs';
import { project, scripted, jobEnv, quiet, REPO, KEY } from './cli-helpers.mjs';

const sha = (c) => c.repeat(40);
const HEAD = sha('b');
const LABELS = { ready: 'ready-to-ship', blocked: 'ship-blocked' };
const TRUST = { actors: ['acme-owner'] };

/** Fake GitHub for the request + tap (statuses newest first, labels). */
function tapGh() {
  const st = {}, labels = {};
  const self = {
    repo: REPO, st, labels,
    async paginate(path) { return self.call('GET', path); },
    async raw() { return { status: 204 }; },
    async call(method, path, body) {
      if (method === 'GET' && /^\/pulls\/\d+$/.test(path)) return { state: 'open', head: { sha: HEAD } };
      const sm = /^\/commits\/([0-9a-f]{40})\/statuses/.exec(path);
      if (method === 'GET' && sm) return st[sm[1]] ?? [];
      const wm = /^\/statuses\/([0-9a-f]{40})$/.exec(path);
      if (method === 'POST' && wm) { st[wm[1]] = [{ ...body, created_at: new Date().toISOString(), creator: { login: 'github-actions[bot]' } }, ...(st[wm[1]] ?? [])]; return {}; }
      const lm = /^\/issues\/(\d+)\/labels$/.exec(path);
      if (method === 'POST' && lm) { labels[lm[1]] = [...(labels[lm[1]] ?? []), ...body.labels]; return {}; }
      throw new Error(`unexpected ${method} ${path}`);
    },
  };
  return self;
}

/** State of GitHub after the real applyTap (approval of PR #20 with a human gate). */
async function afterTap() {
  const gh = tapGh();
  let delivered;
  await requestApprovals(gh, [{ n: 20, sha: HEAD, label: true, what: 'mění lidskou bránu g', verdict: 'B, Chat OK' }], { key: KEY, runId: '123', deliver: async (msg) => { delivered = msg; return { sent: true }; } });
  for (const list of Object.values(gh.st)) for (const s of list) s.created_at = new Date(Date.now() - 3600e3).toISOString();
  const r = await applyTap(gh, { labels: LABELS, trust: TRUST }, { action: 'approve', prs: [20], run: '123', nonce: delivered.tokens.approve, key: KEY, runUrl: `https://github.com/${REPO}/actions/runs/777`, actor: 'acme-owner', labelOk: async () => true });
  assert.deepEqual([r.done, r.labeled], [[20], [20]], 'applyTap wrote success B, review-sha and the label');
  return gh.st;
}

async function plan(statuses, { actor = 'github-actions[bot]', parents = [] } = {}) {
  const pull = { number: 20, title: 'TAP-X-20: úprava', draft: true, labels: [{ name: 'ready-to-ship' }], html_url: `https://github.com/${REPO}/pull/20`, head: { sha: HEAD, ref: 'feat', repo: { full_name: REPO } }, base: { ref: 'main' } };
  const files = [{ filename: 'core/approval/b-approval.mjs', status: 'modified' }];
  const s = scripted([
    ['GET', /^\/issues$/, (m, b, u) => (u.searchParams.get('labels') === 'ready-to-ship' ? [{ number: 20, pull_request: {} }] : [])],
    ['GET', /^\/pulls\/20$/, pull],
    ['GET', /^\/issues\/20\/events$/, [{ event: 'labeled', label: { name: 'ready-to-ship' }, actor: { login: actor }, created_at: new Date().toISOString() }]],
    ['GET', /^\/pulls\/20\/files$/, files],
    ['GET', /^\/pulls\/20\/commits$/, [{ sha: HEAD, commit: { message: 'TAP-X-20: úprava' } }]],
    ['GET', /^\/compare\//, { files, merge_base_commit: { sha: sha('0') } }],
    ['GET', /^\/commits\/([0-9a-f]{40})\/statuses$/, (m) => statuses[m[1]] ?? []],
    ['GET', new RegExp(`^/commits/${HEAD}$`), { sha: HEAD, parents: parents.map((p) => ({ sha: p })) }],
    ['GET', /^\/commits\/[0-9a-f]{40}$/, { parents: [] }],
    ['GET', /^\/commits\/[0-9a-f]{40}\/check-runs$/, { check_runs: [] }],
    ['GET', /^\/contents\//, { content: '', encoding: 'base64' }],
    ['GET', /^\/actions\//, { workflow_runs: [] }],
  ]);
  const p = project();
  const j = jobEnv();
  try {
    const { lines } = await quiet(() => main({ argv: ['--github-output'], env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh } }));
    const o = j.outputs();
    return { stdout: lines.join('\n'), order: JSON.parse(o.order), rejected: JSON.parse(o.rejected) };
  } finally { j.cleanup(); p.cleanup(); }
}

test('T1 až po plán: PR po applyTap (štítek od github-actions[bot]) je v plánu, ne v rejected', async () => {
  const p = await plan(await afterTap());
  assert.deepEqual(p.rejected, [], p.stdout);
  assert.deepEqual(p.order, [20], p.stdout);
});

test('mutace: bot štítek bez záznamu review-sha → rejected (#615 dál platí)', async () => {
  const st = await afterTap();
  const p = await plan({ [HEAD]: st[HEAD].filter((s) => s.context !== REVIEW_CONTEXT) });
  assert.deepEqual(p.rejected.map((r) => r.number), [20]);
  assert.match(p.rejected[0].reason, /github-actions\[bot\], který není v trust\.actors \(bez záznamu review-sha/);
});

test('mutace: bot štítek se záznamem, ale bez klepnutí B → rejected', async () => {
  const st = await afterTap();
  const p = await plan({ [HEAD]: st[HEAD].filter((s) => s.context !== B_CONTEXT) });
  assert.deepEqual(p.rejected.map((r) => r.number), [20]);
});

test('mutace: záznam i klepnutí pro jinou hlavu (ne předek přes merge masteru) → rejected', async () => {
  const st = await afterTap();
  const p = await plan({ [sha('c')]: st[HEAD] });
  assert.deepEqual(p.rejected.map((r) => r.number), [20]);
  const derived = await plan({ [sha('c')]: st[HEAD] }, { parents: [sha('c'), sha('d')] });
  assert.deepEqual(derived.rejected, [], derived.stdout);
});

test('mutace: záznam review-sha od aktéra mimo trust.actors → rejected; štítek od cizího aktéra beze změny rejected', async () => {
  const st = await afterTap();
  const forged = st[HEAD].map((s) => (s.context === REVIEW_CONTEXT ? { ...s, description: s.description.replace('by=acme-owner', 'by=mallory') } : s));
  assert.deepEqual((await plan({ [HEAD]: forged })).rejected.map((r) => r.number), [20]);
  const mallory = await plan(st, { actor: 'mallory' });
  assert.deepEqual(mallory.rejected, [{ number: 20, reason: 'štítek dal mallory, který není v trust.actors' }]);
});
