// B-TAP-FIX-2: tap on the parent + conflict-resolved merge on the head -> PR gets a new request (no loop); clean merge -> the tap stays valid.
// Real temp git repo, fake GitHub, no network (the test repo has a local default branch, so `base` is its name).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { tapStillValid, needsRequest } from '#core/approval/b-approval-pending.mjs';
import { requestApprovals, approvedChain, B_CONTEXT } from '#core/approval/b-approval.mjs';
import { KEY, success, successFor, BASE, REPO } from './helpers.mjs';

// B-TAP-FIX-2 (#739, review Chatu #740 bod 1): klepnutí na rodiči + konfliktně vyřešený merge na hlavě → PR dostane novou žádost (ne smyčku);
// čistý merge → klepnutí platí. Git je skutečný (dočasné repo), GitHub falešný — bez sítě.

const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

/** feat: P (odklepnuté) → merge masteru. `conflict` = master i feat změnily stejný soubor, merge je vyřešený ručně. Vrací { git, parent, head }. */
function scenario({ conflict }) {
  const dir = mkdtempSync(join(tmpdir(), 'b-tap-fix2-'));
  const git = makeGit(dir, ID);
  const put = (f, c) => writeFileSync(join(dir, f), c);
  const commit = (m) => { git(['add', '-A']); git(['commit', '-q', '-m', m]); return git(['rev-parse', 'HEAD']).stdout.trim(); };
  git(['init', '-q', '-b', BASE]);
  put('a.txt', 'base\n');
  commit('base');
  git(['checkout', '-q', '-b', 'feat']);
  put('a.txt', conflict ? 'feat\n' : 'base\n');
  put('feature.txt', 'f\n');
  const parent = commit('pr');
  git(['checkout', '-q', BASE]);
  put(conflict ? 'a.txt' : 'other.txt', 'master\n');
  commit('master');
  git(['checkout', '-q', 'feat']);
  git(['merge', '-q', '--no-edit', BASE], { allowFail: true });
  if (conflict) { put('a.txt', 'ručně vyřešeno\n'); git(['add', '-A']); git(['commit', '-q', '--no-edit']); }
  return { git, parent, head: git(['rev-parse', 'HEAD']).stdout.trim(), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Falešný GitHub: klepnutí (success s platným otiskem kapitána) jen na rodiči; zapisuje statusy. */
function fakeGh(sc, n) {
  const posted = [];
  const st = { [sc.parent]: [success({ description: success().description })] };
  const self = {
    repo: REPO, posted, st,
    // VETO-B2-1: bApprovalOk reads statuses via paginate (strict); the fake listing is one page.
    async paginate(path) { return self.call('GET', path); },
    async call(method, path, body) {
      const sm = /^\/commits\/([0-9a-f]{40})\/statuses/.exec(path);
      if (method === 'GET' && sm) return st[sm[1]] ?? [];
      if (method === 'GET' && path === `/pulls/${n}`) return { state: 'open', head: { sha: sc.head } };
      const wm = /^\/statuses\/([0-9a-f]{40})$/.exec(path);
      if (method === 'POST' && wm) { posted.push({ sha: wm[1], ...body }); return {}; }
      throw new Error(`neočekávané ${method} ${path}`);
    },
  };
  return self;
}

// The `ok=` mark depends on (key, n, sha, tap run, tap time); success() from the helpers has a fixed one, so it is computed for the parent.
// tapStillValid has no `now` (= Date.now()), so the tap time derives from real time: `ageMs` = age of the tap.
const HOUR = 3600 * 1000;
const withMark = (sc, n, { ageMs = HOUR } = {}) => {
  const gh = fakeGh(sc, n);
  gh.st[sc.parent] = [successFor({ n, sha: sc.parent, at: Math.floor((Date.now() - ageMs) / 1000) })];
  return gh;
};

test('čistý merge masteru po klepnutí → klepnutí platí (PR do slotu, žádost netřeba)', async () => {
  const sc = scenario({ conflict: false });
  try {
    assert.deepEqual(approvedChain(sc.git, sc.head, { base: `refs/heads/${BASE}` }), [sc.head, sc.parent]);
    assert.equal(await tapStillValid({ gh: withMark(sc, 7), git: sc.git, key: KEY, n: 7, sha: sc.head, base: `refs/heads/${BASE}` }), true);
  } finally { sc.cleanup(); }
});

test('konfliktně vyřešený merge po klepnutí → klepnutí neplatí a PR dostane novou žádost pro hlavu (ne smyčku)', async () => {
  const sc = scenario({ conflict: true });
  try {
    const gh = withMark(sc, 7);
    assert.deepEqual(approvedChain(sc.git, sc.head, { base: `refs/heads/${BASE}` }), [sc.head], 'řetěz se u ručně vyřešeného konfliktu přeruší');
    assert.equal(await tapStillValid({ gh, git: sc.git, key: KEY, n: 7, sha: sc.head, base: `refs/heads/${BASE}` }), false);
    assert.equal(needsRequest([], {}), true, 'na hlavě není čekající žádost');
    const sent = [];
    const r = await requestApprovals(gh, [{ n: 7, sha: sc.head, what: 'x', verdict: 'v' }], { key: KEY, runId: '4242', deliver: async (req) => { sent.push(req); return { sent: true }; } });
    assert.equal(r.status, 'sent');
    assert.deepEqual(r.prs, [7]);
    assert.equal(sent.length, 1);
    assert.deepEqual(gh.posted.map((p) => [p.sha, p.state, p.context]), [[sc.head, 'pending', B_CONTEXT]], 'pending žádost je zapsaná na NOVOU hlavu');
  } finally { sc.cleanup(); }
});

test('otisk klepnutí patří jinému PR → neplatí ani přes čistý merge', async () => {
  const sc = scenario({ conflict: false });
  try {
    assert.equal(await tapStillValid({ gh: withMark(sc, 8), git: sc.git, key: KEY, n: 7, sha: sc.head, base: `refs/heads/${BASE}` }), false);
  } finally { sc.cleanup(); }
});

test('VETO-B2-1: odvozené odklepnutí starší 24 h (25 h) → tapStillValid false a PR dostane novou žádost; mladší 24 h (23 h) beze změny', async () => {
  const sc = scenario({ conflict: false });
  const base = `refs/heads/${BASE}`;
  try {
    const old = withMark(sc, 7, { ageMs: 25 * HOUR });
    assert.equal(await tapStillValid({ gh: old, git: sc.git, key: KEY, n: 7, sha: sc.head, base }), false, '25 h → neplatí ani přes čistý merge');
    assert.equal(needsRequest(old.st[sc.head] ?? [], {}), true, 'na hlavě není čekající žádost → do nové zprávy');
    assert.equal(await tapStillValid({ gh: withMark(sc, 7, { ageMs: 23 * HOUR }), git: sc.git, key: KEY, n: 7, sha: sc.head, base }), true, '23 h → platí');
  } finally { sc.cleanup(); }
});
