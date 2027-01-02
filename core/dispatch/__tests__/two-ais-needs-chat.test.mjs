// T270 (#1618): "needs Chat" and a later review that only waits. With several AIs the waiting one hides neither the candidate, nor the message for a person written without an AI, nor the state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { tellPeopleStep } from '#core/ops/stopped-message.mjs';
import { accepts, emit } from '#core/protocol/tokens.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { chatCandidates, untoldStop } from '../dispatch-chat.mjs';
import { loadSnapshot } from '../dispatcher-snapshot.mjs';
import { buildState, loadFactorySnapshot } from '../factory-state.mjs';
import { needsChatFor } from '../head-facts.mjs';
import { stateIssueStep } from '../state-issue.mjs';
import { buildFacts, collectFacts } from '../bin/hlidka-fakta.mjs';
import { main as stateCli } from '../bin/factory-state.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair as baseRepair, wq } from './work-helpers.mjs';

const NOW = new Date('2026-11-13T10:00:00Z');
const H = 'd'.repeat(40);
const HEAD_DATE = '2026-11-13T07:00:00Z';
const base = loadDispatch();
const train = trainConfig();
const repair = { ...baseRepair, recenzent: { ...baseRepair.recenzent, needsChatMark: accepts('review.needsChat') } };
const labels = { ready: train.labels.ready, blocked: train.labels.blocked };
const TWO = [{ id: 'claude', adapter: 'claude-routines', secretEnv: 'A_KEY' }, { id: 'jules', adapter: 'jules', secretEnv: 'B_KEY' }];
const ONE = [TWO[0]];
const comment = (id, body, at) => ({ id, user: { login: OWNER }, body, created_at: `2026-11-13T${at}:00Z`, updated_at: `2026-11-13T${at}:00Z` });
const REPORT = comment(1, '## REPORT pro Chat\n…', '07:30');
const NEEDS = comment(2, `${emit('review.needsChat', 'cs')}\n<!-- recenzent:${H} -->`, '08:00');
const OK = comment(9, `${emit('review.ok', 'cs')}\n<!-- chat-ok:${H} -->`, '07:45');
const later = (head) => comment(3, `${head}\n<!-- recenzent:${H} -->\n\ntext`, '09:00');
const WAITS = ['## RECENZE (Chat) — čeká na nezávislou kontrolu', '## REVIEW — pending independent check', emit('review.riskB', 'cs'), emit('review.riskB', 'en')];
const HIDES = [...['cs', 'en'].flatMap((l) => ['review.waitSha', 'review.dropped', 'review.fix', 'review.approved'].map((id) => emit(id, l))), '## RECENZE (Chat): čeká na review-sha'];
const prOf = (comments, over = {}) => ({ number: 20, draft: true, title: 'T', body: 'Refs #7', user: OWNER, labels: [], head: { sha: H, repoFull: REPO }, risk: 'A', statuses: [], files: ['docs/a.md'], issueReports: [], acceptShas: [H], headDate: HEAD_DATE, comments, ...over });
const found = (comments, accounts, over) => chatCandidates({ now: NOW, repo: REPO, prs: [prOf(comments, over)], issues: [] }, { cfg: { ...base, accounts }, wq, repair, actors: ACTORS, labels }).candidates.length;
const verdict = (comments, several, risk = 'A') => buildFacts({ pull: { number: 20, draft: true, user: { login: OWNER }, head: { sha: H }, labels: [] }, comments, real: { shas: [H], date: HEAD_DATE }, runs: [{ name: 'x', status: 'completed', conclusion: 'success' }], rawFiles: [], scope: { outside: [] }, risk, now: NOW, actors: ACTORS, several }).verdict;

/** GitHub with the one pull request #20 (risk A by its file); every write is kept. */
function github(comments) {
  const writes = [];
  const pull = { number: 20, state: 'open', draft: true, title: 'T', body: 'Refs #7', labels: [], user: { login: OWNER }, html_url: 'https://github.com/o/r/pull/20', head: { sha: H, repo: { full_name: REPO } }, base: { sha: 'b'.repeat(40), ref: 'main' } };
  const gh = {
    repo: REPO, writes,
    paginate: async (p) => (p.startsWith('/pulls?state=open') ? [pull] : p === '/pulls/20/files' ? [{ filename: 'docs/a.md', status: 'modified', additions: 1, deletions: 1 }] : p === '/issues/20/comments' ? comments : []),
    call: async (m, p, body) => {
      if (m !== 'GET') { writes.push([p, body]); return {}; }
      if (p.endsWith('/status')) return { statuses: [] };
      if (p.includes('/check-runs')) return { check_runs: [{ name: 'x', status: 'completed', conclusion: 'success' }] };
      if (p.startsWith('/actions/runs')) return { workflow_runs: [] };
      if (p.startsWith('/commits/')) return { sha: H, commit: { message: 'x', committer: { date: HEAD_DATE } }, parents: [{ sha: 'c'.repeat(40) }] };
      return p === '/pulls/20' ? pull : [];
    },
    raw: async () => ({ status: 404, ok: false }),
  };
  return gh;
}
const snapshotOf = (gh, accounts) => loadSnapshot(gh, { cfg: { ...base, accounts, revize: undefined, repo: REPO }, wq, train, riskCfg: loadRisk(FIXTURE_PROJECT), runtimeSa: null, repair, releaseLabels, config: { project: { repo: REPO, defaultBranch: 'main' }, files: {} }, root: FIXTURE_PROJECT, defaultBranch: 'main', actors: ACTORS, now: NOW });

test('several AIs: a waiting review after "needs Chat" hides nothing, for the Dispatcher and the facts alike; one AI as before', () => {
  assert.deepEqual([found([REPORT, NEEDS], TWO), verdict([REPORT, NEEDS], true)], [1, 'upozornit-cloveka']);
  for (const w of WAITS) {
    const list = [REPORT, NEEDS, later(w)];
    assert.deepEqual([found(list, TWO), verdict(list, true)], [1, 'upozornit-cloveka'], w);
    assert.equal(found(list, ONE), 0, `one AI: ${w}`);
    assert.notEqual(verdict(list, false), 'upozornit-cloveka', `one AI: ${w}`);
  }
});

test('the other way round: a review that waits for the review-sha (an approval may follow) or decides something is the newest one', () => {
  for (const h of HIDES) {
    const list = [REPORT, NEEDS, later(h)];
    assert.equal(found(list, TWO), 0, h);
    assert.notEqual(verdict(list, true), 'upozornit-cloveka', h);
    assert.equal(needsChatFor(prOf(list), ACTORS, undefined, { several: true }), null, h);
  }
  assert.equal(needsChatFor(prOf([REPORT, NEEDS, later(HIDES[0]), comment(4, WAITS[0], '09:10')]), ACTORS, undefined, { several: true }), null, 'only the waiting one is skipped, not the one before it');
});

test('"needs Chat" after a chat-ok (the scope): the same at risk B', () => {
  const list = [REPORT, OK, NEEDS, later(WAITS[0])];
  assert.deepEqual([found(list, TWO, { risk: 'B' }), verdict(list, true, 'B')], [1, 'recenzovat']);
  assert.equal(found(list, ONE, { risk: 'B' }), 0);
  assert.equal(found([REPORT, OK, NEEDS, later(HIDES[0])], TWO, { risk: 'B' }), 0);
});

test('the message without an AI: the snapshot of the Dispatcher says that several AIs work here, so the fallback writes it once', async () => {
  const written = async (accounts, head) => {
    const gh = github([REPORT, NEEDS, later(head)]);
    const snap = await snapshotOf(gh, accounts);
    const stop = untoldStop(snap.prs[0], { repair, labels, now: NOW, repo: REPO, actors: ACTORS });
    await tellPeopleStep({ client: gh, snap, entries: [], cfg: { routines: {} }, now: NOW, write: true, repair, labels, actors: ACTORS, lang: 'cs' });
    return [stop?.review.id ?? null, gh.writes.filter(([p]) => p === '/issues/20/comments').length];
  };
  for (const w of WAITS) {
    assert.deepEqual(await written(TWO, w), [2, 1], w);
    assert.deepEqual(await written(ONE, w), [null, 0], `one AI: ${w}`);
  }
  assert.deepEqual(await written(TWO, emit('review.waitSha', 'cs')), [null, 0]);
  assert.ok(!('severalAis' in (await snapshotOf(github([REPORT]), ONE)).prs[0]), 'one AI: the snapshot is the same as before');
});

test('the facts from GitHub and the state of the project say the same', async () => {
  const gh = github([REPORT, NEEDS, later(WAITS[0])]);
  const facts = (several) => collectFacts(gh, 20, { riskCfg: loadRisk(FIXTURE_PROJECT), train, now: NOW, actors: ACTORS, defaultBranch: 'main', several });
  assert.equal((await facts(true)).verdict, 'upozornit-cloveka');
  assert.notEqual((await facts(false)).verdict, 'upozornit-cloveka');
  const TEXT = 'čeká na člověka: nic není ověřené';
  const next = async (several) => buildState(await loadFactorySnapshot(gh, { now: NOW, actors: ACTORS, defaultBranch: 'main', several }), { actors: ACTORS }).prs[0].next;
  assert.equal(await next(true), TEXT);
  assert.notEqual(await next(false), TEXT);
  const issue = async (accounts) => {
    const out = github([REPORT, NEEDS, later(WAITS[0])]);
    await stateIssueStep({ client: out, cfg: { ...base, accounts, stateIssue: { number: 5 } }, stav: '', tokens: '', stage: '🟢', now: NOW, live: true, actors: ACTORS, defaultBranch: 'main' });
    return out.writes.find(([p]) => p === '/issues/5')?.[1].body ?? '';
  };
  assert.ok((await issue(TWO)).includes(TEXT));
  const one = await issue(ONE);
  assert.ok(one !== '' && !one.includes(TEXT));
});

test('the command for the state reads the AIs from the project files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 't270-')); const before = process.env.TEAMWAIN_PROJECT_ROOT;
  try {
    cpSync(FIXTURE_PROJECT, dir, { recursive: true });
    const config = JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
    writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...config, trust: { ...config.trust, actors: [OWNER] } }));
    const file = join(dir, config.files.dispatch), data = JSON.parse(readFileSync(file, 'utf8'));
    process.env.TEAMWAIN_PROJECT_ROOT = dir;
    const next = async (accounts) => {
      writeFileSync(file, JSON.stringify({ ...data, accounts })); const out = [];
      assert.equal(await stateCli(['--json'], { gh: github([REPORT, NEEDS, later(WAITS[0])]), write: (x) => out.push(x) }), 0, out.join());
      return JSON.parse(out[0]).prs[0].next;
    };
    assert.equal(await next(TWO), 'čeká na člověka: nic není ověřené');
    assert.notEqual(await next(ONE), 'čeká na člověka: nic není ověřené');
  } finally { if (before === undefined) delete process.env.TEAMWAIN_PROJECT_ROOT; else process.env.TEAMWAIN_PROJECT_ROOT = before; rmSync(dir, { recursive: true, force: true }); }
});
