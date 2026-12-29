// T270 (#1618): several changes wait for the Chat watch at once and each was written by somebody else. With several AIs one run judges one change, chosen by the author of that change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { runTick } from '../dispatcher-tick.mjs';
import { chatCandidates } from '../dispatch-chat.mjs';
import { buildFacts, otherRun, runTakesOne } from '../bin/hlidka-fakta.mjs';
import { ACTORS, FIXTURE_PROJECT, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const now = new Date('2026-11-13T10:00:00Z');
const base = loadDispatch();
const CLAUDE = { id: 'claude', adapter: 'claude-routines', secretEnv: 'A_KEY' }, CLAUDE2 = { id: 'claude2', adapter: 'claude-routines', secretEnv: 'D_KEY' };
const JULES = { id: 'jules', adapter: 'jules', secretEnv: 'B_KEY' }, COPILOT = { id: 'copilot', adapter: 'github-copilot', secretEnv: 'C_KEY' };
const sha = (n) => String(n % 10).repeat(40);
const at = '2026-11-13T08:00:00Z';
const pr = (number) => ({ number, draft: true, title: 'T', body: `Refs #${number - 13}`, user: OWNER, labels: [], head: { sha: sha(number), repoFull: REPO }, risk: 'B', statuses: [], files: ['src/x.ts'], issueReports: [], acceptShas: [sha(number)], headDate: '2026-11-13T07:00:00Z', comments: [{ id: number, user: { login: OWNER }, body: '## REPORT pro Chat\n…', created_at: at, updated_at: at }] });
const wrote = (number, ucet) => ({ ts: '2026-11-13T06:00:00Z', mode: 'live', druh: 'implementator', target: number - 13, key: `implementator:${number - 13}:x`, ucet, vysledek: 'uspech', http: 200 });
const PRS = [pr(20), pr(21), pr(22)];

async function tick({ accounts, main, entries = [], prs = PRS, limits = { maxFiresPerTick: 10, maxParallelHelpers: 10 }, at: when = now }) {
  const fired = [];
  const fire = async (routine, _sec, n, { account } = {}) => { fired.push([base.routines[routine].druh, n, account?.id]); return { http: 200, vysledek: 'ceka', started: true }; };
  const cfg = { ...base, repo: REPO, roles: undefined, ...(accounts ? { accounts } : {}), tick: { ...base.tick, ...limits } };
  const snap = { now: when, repo: REPO, issues: [], closedOrMerged: new Set(), prs, recentPrs: [], captain: { readyCount: 0, lastRunAt: when.toISOString() } };
  const r = await runTick({ snap, entries: [...entries], cfg, wq, mode: 'live', now: when, paths: [], readSecret: () => ({ ok: true, tokenMtime: null }), fire, releaseLabels, stage: '🟢', train: trainConfig(), repair, actors: ACTORS, models: base.models, lang: 'en', main });
  if (when !== now) return { fired, entries: r.entries };
  return { fired, person: r.notes.filter((n) => n.kind === 'recenze-clovek').map((n) => n.target) };
}

test('three changes, written by Claude, by the second AI and by nobody we know: each goes by its own author', async () => {
  const r = await tick({ accounts: [JULES, CLAUDE], main: 'claude-routines', entries: [wrote(20, 'claude'), wrote(21, 'jules')] });
  assert.deepEqual(r, { fired: [['chat', 20, 'jules'], ['chat', 21, 'claude'], ['chat', 22, 'jules']], person: [] });
});

test('one stopped change stops only itself, and only it says that no AI may review it', async () => {
  const r = await tick({ accounts: [CLAUDE, COPILOT], main: 'github-copilot', entries: [wrote(20, 'claude'), wrote(21, 'copilot')] });
  assert.deepEqual(r, { fired: [['chat', 21, 'claude'], ['chat', 22, 'claude']], person: [20] });
});

test('one AI: one run for all the changes as before, also with several accounts of it', async () => {
  for (const accounts of [undefined, [CLAUDE], [CLAUDE, CLAUDE2]]) {
    const r = await tick({ accounts, main: 'claude-routines', entries: [wrote(20, 'claude'), wrote(21, 'claude2')] });
    assert.deepEqual(r, { fired: [['chat', 20, accounts?.[0].id]], person: [] });
  }
  const of = (accounts) => chatCandidates({ now, repo: REPO, prs: PRS, issues: [] }, { cfg: { ...base, accounts }, wq, repair, actors: ACTORS }).candidates.map((c) => c.prs);
  assert.deepEqual(of(undefined), [[20, 21, 22]]); assert.deepEqual(of([CLAUDE, CLAUDE2]), [[20, 21, 22]]); assert.deepEqual(of([CLAUDE, JULES]), [[20], [21], [22]]);
});

test('a STOP of a task gets its turn although a stopped change stands first', () => {
  const stop = { number: 5, labels: [wq.labels.state.navrh], comments: [{ id: 9, user: { login: OWNER }, body: '## DEN — STOP\n…', created_at: at, performed_via_github_app: { slug: 'claude' } }] };
  const { candidates } = chatCandidates({ now, repo: REPO, prs: PRS, issues: [stop] }, { cfg: { ...base, accounts: [CLAUDE, JULES] }, wq, repair, actors: ACTORS });
  assert.deepEqual(candidates.map((c) => c.target), [20, 21, 22, 5]);
});

test('a STOP goes before a change whose run is already done, and behind the changes nobody has heard yet', () => {
  const stop = { number: 5, labels: [wq.labels.state.navrh], comments: [{ id: 9, user: { login: OWNER }, body: '## DEN — STOP\n…', created_at: at, performed_via_github_app: { slug: 'claude' } }] };
  const of = (entries) => chatCandidates({ now, repo: REPO, prs: PRS, issues: [stop] }, { cfg: { ...base, accounts: [CLAUDE, JULES] }, wq, repair, actors: ACTORS, entries }).candidates;
  const done = of([]).find((c) => c.target === 21);
  const entries = [{ ts: '2026-11-13T08:30:00Z', mode: 'live', druh: 'chat', target: 21, key: `chat:21:${done.keyPart}`, vysledek: 'uspech', http: 200, started: true }];
  assert.deepEqual(of(entries).map((c) => c.target), [20, 22, 5, 21]);
});

test('six changes with the limits of the project as they are: one AI starts one run, two AIs as many as the limits allow (on purpose), then nothing for minIntervalMin', async () => {
  const prs = [20, 21, 22, 23, 24, 25].map(pr);
  const most = Math.min(base.tick.maxFiresPerTick, base.tick.maxParallelHelpers ?? Infinity);
  assert.ok(most > 1 && most < prs.length, 'the limits really cut the batch');
  assert.equal((await tick({ accounts: [CLAUDE], main: 'claude-routines', prs, limits: {} })).fired.length, 1);
  const first = new Date(now.getTime() + 60_000);
  const two = await tick({ accounts: [CLAUDE, JULES], main: 'claude-routines', prs, limits: {}, at: first });
  assert.deepEqual(two.fired.map((f) => f[1]), prs.slice(0, most).map((p) => p.number));
  const done = two.entries.map((e) => ({ ...e, vysledek: 'uspech' })); // the places are free again, only the interval holds the rest
  const later = async (min) => (await tick({ accounts: [CLAUDE, JULES], main: 'claude-routines', prs, limits: {}, entries: done, at: new Date(first.getTime() + min * 60_000) })).fired.map((f) => f[1]);
  assert.deepEqual(await later(base.chat.minIntervalMin - 1), []);
  assert.deepEqual(await later(base.chat.minIntervalMin), prs.slice(most, 2 * most).map((p) => p.number));
});

test('a review that only waits: with several AIs the change still waits for the Chat (Dispatcher and facts alike), with one AI it does not', () => {
  const head = { sha: sha(20), repo: { full_name: REPO } };
  const review = (body) => [...pr(20).comments, { id: 2, user: { login: OWNER }, body, created_at: '2026-11-13T09:00:00Z', updated_at: '2026-11-13T09:00:00Z' }];
  const both = (body, accounts) => {
    const comments = review(body);
    const { candidates } = chatCandidates({ now, repo: REPO, prs: [{ ...pr(20), comments }], issues: [] }, { cfg: { ...base, accounts }, wq, repair, actors: ACTORS });
    const f = buildFacts({ pull: { number: 20, draft: true, user: { login: OWNER }, head, labels: [] }, comments, real: { shas: [sha(20)], date: '2026-11-13T07:00:00Z' }, runs: [{ name: 'x', status: 'completed', conclusion: 'success' }], rawFiles: [], scope: { outside: [] }, risk: 'B', now, actors: ACTORS, several: accounts.length > 1 });
    return [candidates.length, f.verdict];
  };
  for (const waits of ['## RECENZE (Chat) — čeká na nezávislou kontrolu', '## RECENZE (Chat): čeká na nezávislou kontrolu', '## REVIEW — pending independent check', '## REVIEW (Chat): waiting for review-sha', '## RECENZE — riziko B, review dělá Chat', '## REVIEW — risk B, Chat does the review']) {
    assert.deepEqual(both(waits, [CLAUDE, JULES]), [1, 'recenzovat'], waits);
    assert.deepEqual(both(waits, [CLAUDE]), [0, 'nic'], waits);
  }
  for (const decided of ['## RECENZE — schváleno (B, veto)', '## RECENZE (Chat): oprav, čeká na opravu', '## REVIEW — pendingless', '## RECENZE — riziko B, oprav']) assert.deepEqual(both(decided, [CLAUDE, JULES]), [0, 'nic'], decided);
});

test('the facts for the session: with several AIs only the change of the payload is judged, with one AI all of them', () => {
  const dir = mkdtempSync(join(tmpdir(), 't270-'));
  try {
    const root = join(dir, 'project'); cpSync(FIXTURE_PROJECT, root, { recursive: true });
    const config = JSON.parse(readFileSync(join(root, 'teamwain.config.json'), 'utf8'));
    config.trust = { ...config.trust, actors: [OWNER] }; writeFileSync(join(root, 'teamwain.config.json'), JSON.stringify(config));
    const list = PRS.map((p) => ({ number: p.number, draft: true, user: { login: OWNER }, head: { sha: p.head.sha, repo: { full_name: REPO } } }));
    const waits = { id: 2, user: { login: OWNER }, body: '## RECENZE (Chat) — čeká na nezávislou kontrolu', created_at: '2026-11-13T09:00:00Z', updated_at: '2026-11-13T09:00:00Z' };
    const answers = {
      pulls: list, 'pulls/21': { ...list[1], body: '', labels: [], base: { ref: 'main' } }, 'pulls/21/files': [], 'issues/21/comments': [...PRS[1].comments, waits],
      [`commits/${sha(21)}`]: { sha: sha(21), parents: [{ sha: sha(9) }], commit: { message: 'x', committer: { date: '2026-11-13T07:00:00Z' } } }, [`commits/${sha(21)}/check-runs`]: { check_runs: [{ name: 'x', status: 'completed', conclusion: 'success' }] },
    };
    writeFileSync(join(dir, 'gh'), `#!${process.execPath}\nconst a = ${JSON.stringify(answers)}[process.argv[3].split('?')[0].slice('repos/${REPO}/'.length)];\nif (!a) process.exit(1);\nconsole.log(JSON.stringify(a));\n`, { mode: 0o755 });
    const file = join(root, config.files.dispatch), data = JSON.parse(readFileSync(file, 'utf8'));
    const facts = (accounts) => {
      writeFileSync(file, JSON.stringify({ ...data, accounts }));
      return execFileSync(process.execPath, [fileURLToPath(new URL('../bin/hlidka-fakta.mjs', import.meta.url)), '21', '--repo', REPO, '--transport', 'gh'], { encoding: 'utf8', env: { ...process.env, TEAMWAIN_PROJECT_ROOT: root, PATH: `${dir}${delimiter}${process.env.PATH}` } }).trim().split('\n').map((l) => JSON.parse(l));
    };
    const two = facts([CLAUDE, JULES]);
    assert.deepEqual(two.map((f) => f.pr), [21, 20, 22]);
    for (const f of two.slice(1)) { assert.equal(f.verdict, 'nic'); assert.match(f.reason, /jen #21/); }
    assert.equal(two[0].verdict, 'recenzovat', 'the review of #21 only waits');
    for (const accounts of [undefined, [CLAUDE, CLAUDE2]]) {
      const one = facts(accounts);
      assert.doesNotMatch(JSON.stringify(one), /víc AI/);
      assert.match(one[0].reason, /RECENZE po REPORTu/, 'one AI as before');
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(runTakesOne({ files: {} }), null, 'no Dispatcher');
  assert.equal(runTakesOne({ files: { dispatch: 'x' } }, () => { throw new Error('broken'); }), 'unknown', 'nobody knows who may judge the others');
  assert.match(otherRun(20, 21, 'unknown').reason, /nejde přečíst.*jen #21/);
  assert.doesNotMatch(otherRun(20, 21, 'unknown').reason, /víc AI|vlastní běh/, 'only what is known to be true');
});
