// T5a2 (issue #162): `trust.sessionBots` counts ONLY as `## REPORT pro Chat`. Positive: comment / own-PR body of a session bot. Negative: every other place that checks an author ignores a session bot.
// A structural test pins WHICH files may know `sessionBots` at all, so a later change cannot let it leak into an approval path unnoticed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatOksForHead, cueOf, freshReportFor, reportAfter, reviewsForHead } from '../head-facts.mjs';
import { BOT_LOGIN_RE, isSessionBot, prBodyReport, reportSection } from '../session-bots.mjs';
import { hasChatOk } from '../work-shared.mjs';
import { chatCandidates } from '../dispatch-chat.mjs';
import { hasStartAfter } from '../start-watch.mjs';
import { orphanOwner } from '../flow-watch.mjs';
import { prFacts } from '../factory-state.mjs';
import { matchVerdict } from '#core/approval/recenzent-code.mjs';
import { reviewVerdict, tapActor } from '#core/approval/b-approval.mjs';
import { isTrustedActor } from '#core/approval/review-record.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, repair, sha } from './work-helpers.mjs';

const MARK = '## REPORT pro Chat';
const GHA = 'github-actions[bot]';
const COP = 'copilot-swe-agent[bot]';
const H = sha('1');
const HEAD_DATE = '2026-12-10T08:00:00Z';
const cm = (login, body, at = '2026-12-10T09:00:00Z', id = 1) => ({ id, user: { login }, body, created_at: at, updated_at: at });
const base = (over = {}) => ({ number: 7, head: { sha: H }, acceptShas: [H], headDate: HEAD_DATE, comments: [], ...over });
const bodyPr = (over = {}) => base({ user: COP, updated_at: '2026-12-10T09:30:00Z', body: `Refs #1\n\n${MARK}\nhotovo`, ...over });

describe('isSessionBot: shape, list, no overlap with actors (fail closed)', () => {
  test('only a `name[bot]` login that is listed and is not an actor', () => {
    assert.equal(isSessionBot(GHA, [GHA], ACTORS), true);
    assert.equal(isSessionBot(GHA, [], ACTORS), false);
    assert.equal(isSessionBot(GHA, undefined, ACTORS), false);
    assert.equal(isSessionBot(GHA, 'github-actions[bot]', ACTORS), false, 'a string is not a list');
    assert.equal(isSessionBot('mallory', ['mallory'], ACTORS), false, 'a person-shaped login never counts, even when listed');
    assert.equal(isSessionBot(GHA, [GHA], [GHA]), false, 'a bot that is an actor goes the actor path, not this one');
    assert.equal(isSessionBot(undefined, [GHA], ACTORS), false);
    assert.equal(isSessionBot('', [''], ACTORS), false);
    assert.ok(BOT_LOGIN_RE.test(COP) && !BOT_LOGIN_RE.test('Copilot') && !BOT_LOGIN_RE.test('x[bot]y') && !BOT_LOGIN_RE.test('-a[bot]'));
  });
});

describe('REPORT in a comment of a session bot', () => {
  test('counts with sessionBots, never without (default = nobody)', () => {
    const p = base({ comments: [cm(GHA, `${MARK}\nx`)] });
    assert.equal(freshReportFor(p, MARK, ACTORS), null);
    assert.equal(freshReportFor(p, MARK, ACTORS, []), null);
    assert.equal(freshReportFor(p, MARK, ACTORS, [COP]), null, 'a different bot is not enough');
    assert.equal(freshReportFor(p, MARK, ACTORS, [GHA]).id, 1);
  });
  test('the same freshness rules: older than the head, wrong mark, mark not at the start = no', () => {
    assert.equal(freshReportFor(base({ comments: [cm(GHA, `${MARK}\nx`, '2026-12-10T07:00:00Z')] }), MARK, ACTORS, [GHA]), null);
    assert.equal(freshReportFor(base({ comments: [cm(GHA, `text\n${MARK}`)] }), MARK, ACTORS, [GHA]), null);
    assert.equal(freshReportFor(base({ comments: [cm(GHA, '## REPORT')] }), MARK, ACTORS, [GHA]), null);
  });
  test('issue reports (Refs) of a session bot count only with the SHA / link to the PR, like an actor', () => {
    const p = base({ issueReports: [cm(GHA, `${MARK}\nPR #7`, '2026-12-10T09:00:00Z', 5), cm(GHA, `${MARK}\nnic`, '2026-12-10T09:05:00Z', 6)] });
    assert.equal(freshReportFor(p, MARK, ACTORS, [GHA]).id, 5);
  });
  test('reportAfter: counts for a session bot only when listed', () => {
    const since = cm(OWNER, '## RECENZE', '2026-12-10T08:30:00Z', 2);
    const p = base({ comments: [since, cm(GHA, `${MARK}\nx`, '2026-12-10T09:00:00Z', 3)] });
    assert.equal(reportAfter(p, MARK, since, ACTORS), null);
    assert.equal(reportAfter(p, MARK, since, ACTORS, [GHA]).id, 3);
  });
});

describe('REPORT in the BODY of a PR of a session bot', () => {
  test('author listed + section + updated after the head = counts; the cue is stable and does not move with updated_at', () => {
    const r = freshReportFor(bodyPr(), MARK, ACTORS, [COP]);
    assert.ok(r && r.synthetic === 'pr-body');
    assert.match(r.id, /^pr-body-[0-9a-f]{12}$/);
    assert.equal(r.created_at, '2026-12-10T08:00:00.001Z', 'a body has no creation time: head + 1 ms, so a later review is always newer (no loop)');
    assert.equal(cueOf(freshReportFor(bodyPr({ updated_at: '2026-12-10T11:00:00Z' }), MARK, ACTORS, [COP])), cueOf(r), 'a label / comment only touches updated_at');
    assert.notEqual(cueOf(freshReportFor(bodyPr({ body: `${MARK}\njiný text` }), MARK, ACTORS, [COP])), cueOf(r), 'an edited REPORT = a new cue');
  });
  test('without sessionBots, or with another author, or the PR of a person / an actor: nothing', () => {
    assert.equal(freshReportFor(bodyPr(), MARK, ACTORS), null);
    assert.equal(freshReportFor(bodyPr(), MARK, ACTORS, [GHA]), null, 'the bot is not listed');
    assert.equal(freshReportFor(bodyPr({ user: 'mallory' }), MARK, ACTORS, [COP, 'mallory']), null);
    assert.equal(freshReportFor(bodyPr({ user: OWNER }), MARK, ACTORS, [COP]), null, 'the body of an actor PR is not a report (the actor writes a comment)');
    assert.equal(freshReportFor(bodyPr({ user: COP }), MARK, [COP], [COP]), null, 'a bot that is also an actor is not a session bot');
    assert.equal(freshReportFor(bodyPr({ user: { login: COP } }), MARK, ACTORS, [COP])?.synthetic, 'pr-body', 'raw API shape { login } is read too');
  });
  test('freshness: updated before / at the head, no head date, no updated_at = nothing (fail closed)', () => {
    assert.equal(freshReportFor(bodyPr({ updated_at: '2026-12-10T07:59:59Z' }), MARK, ACTORS, [COP]), null);
    assert.equal(freshReportFor(bodyPr({ updated_at: HEAD_DATE }), MARK, ACTORS, [COP]), null);
    assert.equal(freshReportFor(bodyPr({ headDate: null }), MARK, ACTORS, [COP]), null);
    assert.equal(freshReportFor(bodyPr({ updated_at: undefined }), MARK, ACTORS, [COP]), null);
  });
  test('the body must hold the section on its own line; a mention in the middle of a line is nothing', () => {
    assert.equal(freshReportFor(bodyPr({ body: `Refs #1\n\nsee ${MARK} below` }), MARK, ACTORS, [COP]), null);
    assert.equal(freshReportFor(bodyPr({ body: 'Refs #1' }), MARK, ACTORS, [COP]), null);
    assert.equal(freshReportFor(bodyPr({ body: `${MARK}\r\nx` }), MARK, ACTORS, [COP])?.synthetic, 'pr-body', 'starts at the very top, CRLF');
    assert.equal(reportSection(`a\n\n${MARK} — Opravář\nx`, MARK).startsWith(MARK), true);
    assert.equal(prBodyReport(bodyPr({ body: undefined }), MARK, ACTORS, [COP]), null);
  });
  test('newest of comment and body wins', () => {
    const p = bodyPr({ comments: [cm(OWNER, `${MARK}\nx`, '2026-12-10T09:00:00Z', 9)] });
    assert.equal(freshReportFor(p, MARK, ACTORS, [COP]).id, 9, 'the actor comment (09:00) is newer than the synthetic head + 1 ms');
  });
});

describe('a session bot is NOT an actor: every other author check ignores it (sessionBots configured)', () => {
  const BOTS = [GHA, COP];
  const rec = '## RECENZE — oprav\n<!-- recenzent:' + H + ' -->';
  test('review, chat-ok: not counted', () => {
    const p = base({ comments: [cm(GHA, rec), cm(COP, `## RECENZE — OK\n<!-- chat-ok:${H} -->`, '2026-12-10T10:00:00Z', 2)], sessionBots: BOTS });
    assert.deepEqual(reviewsForHead(p, ACTORS, BOTS), []);
    assert.deepEqual(chatOksForHead(p, ACTORS, BOTS), []);
    assert.equal(hasChatOk(p, ACTORS, BOTS), false);
  });
  test('reviewer code verdict, review verdict of B, tap actor, START: not counted', () => {
    const record = { sha: H, codeHash: 'a'.repeat(64), issuedAt: '2026-12-10T08:00:00Z', expiresAt: '2026-12-10T12:00:00Z' };
    const v = matchVerdict([{ ...cm(GHA, `## RECENZE — schváleno (B)\n<!-- recenzent:${H} -->\nkod`), updated_at: '2026-12-10T09:00:00Z' }], record, { actors: ACTORS, now: new Date('2026-12-10T09:05:00Z') });
    assert.equal(v.ok, false);
    assert.equal(reviewVerdict([cm(COP, rec)], H, { actors: ACTORS, sessionBots: BOTS }), 'bez recenze na této hlavě', 'verdict of a bot = none');
    assert.equal(isTrustedActor(GHA, { actors: ACTORS, sessionBots: BOTS }), false);
    assert.equal(tapActor({ GITHUB_ACTOR: GHA }, { actors: ACTORS, sessionBots: BOTS }), null);
    assert.equal(hasStartAfter([cm(GHA, '## START — Issue #1')], '2026-12-10T08:00:00Z', ACTORS), false);
  });
  test('Chat cues (fix / needs-chat / STOP) and the owner of an orphan: a bot comment gives none', () => {
    const NOW = new Date('2026-12-10T12:00:00Z');
    const cfg = loadDispatch();
    const fix = cm(GHA, rec, '2026-12-10T09:00:00Z', 3);
    const pr = (comments) => ({ number: 7, draft: true, user: OWNER, title: 'T', body: 'Refs #1', labels: [], head: { sha: H, repoFull: REPO }, headDate: HEAD_DATE, acceptShas: [H], risk: 'B', comments });
    const issues = [{ number: 1, labels: ['prompt:navrh'], comments: [{ ...cm(GHA, '## DEN — STOP\nx', '2026-12-10T09:00:00Z', 5), performed_via_github_app: { slug: 'claude' } }] }];
    const run = (comments, bots) => chatCandidates({ now: NOW, repo: REPO, prs: [pr(comments)], issues }, { cfg, repair, now: NOW, actors: ACTORS, sessionBots: bots }).candidates.map((c) => c.druh);
    assert.deepEqual(run([fix], BOTS), [], 'a bot "RECENZE — oprav" and a bot STOP are no cue');
    assert.deepEqual(run([fix, cm(OWNER, `${MARK}\nx`, '2026-12-10T09:00:00Z', 4)], BOTS), ['chat'], 'control: an actor REPORT gives the cue (a)');
    assert.deepEqual(run([fix, cm(GHA, `${MARK}\nx`, '2026-12-10T09:00:00Z', 4)], BOTS), ['chat'], 'the REPORT of a session bot is a REPORT: same cue as the actor one');
    assert.deepEqual(run([fix, cm(GHA, `${MARK}\nx`, '2026-12-10T09:00:00Z', 4)], []), [], 'without sessionBots the same REPORT gives nothing');
  });
  test('prFacts: a bot Opravář report with mimo-touches and a bot START are not counted as the owner\'s', () => {
    const f = prFacts({ number: 7, headSha: H, headDate: HEAD_DATE, acceptShas: [H], labels: [], draft: true, body: 'Refs #1', comments: [cm(GHA, '## REPORT pro Chat — Opravář\nmimo-touches: a.js', '2026-12-10T09:00:00Z', 6), cm(GHA, '## START — Issue #1', '2026-12-10T09:00:00Z', 7)], issueComments: [] },
      { labels: { blocked: 'b', ready: 'r' }, reportMark: MARK, exists: () => true, actors: ACTORS, sessionBots: BOTS });
    assert.equal(f.start, null);
    assert.equal(f.opravar ?? null, null);
  });
  test('orphanOwner: a REPORT of a session bot ends "no report yet"; the review part still needs an actor', () => {
    const p = base({ comments: [cm(GHA, `${MARK}\nx`)] });
    assert.equal(orphanOwner(p, ACTORS), 'Implementátor / Opravář');
    assert.equal(orphanOwner(p, ACTORS, [GHA]), 'Recenzent / Chat');
    assert.equal(orphanOwner(bodyPr(), ACTORS, [COP]), 'Recenzent / Chat');
  });
});

describe('structural: only the report finders know `sessionBots` (no leak into an approval path)', () => {
  const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
  const walk = (d) => readdirSync(d).flatMap((n) => (n === 'node_modules' || n === '__tests__' || n === 'import' || n.startsWith('.') ? [] : statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.mjs$/.test(n) ? [join(d, n)] : []));
  // report finders + the plumbing that only hands the list on, + config / init / doctor that write / check it. NOTHING in core/approval, core/train, core/gate, core/queue, nor in an adapter that reads it.
  const ALLOWED = new Set([
    'core/dispatch/dispatch-ledger.mjs', 'scripts/workflows/session-repair.mjs', // T257: the result of a run (a question, a refusal), never an approval; the generator only takes the shape of the branch
    'core/dispatch/session-bots.mjs', 'core/dispatch/head-facts.mjs', 'core/dispatch/work-shared.mjs', 'core/dispatch/dispatch-work.mjs', 'core/dispatch/dispatch-recenzent.mjs', 'core/dispatch/dispatch-chat.mjs',
    'core/dispatch/dispatcher.mjs', 'core/dispatch/dispatcher-context.mjs', 'core/dispatch/dispatcher-snapshot.mjs', 'core/dispatch/dispatcher-tick.mjs', 'core/dispatch/flow-report.mjs', 'core/dispatch/flow-watch.mjs',
    'core/dispatch/factory-state.mjs', 'core/dispatch/bin/factory-state.mjs', 'core/dispatch/bin/hlidka-fakta.mjs', 'core/init/init.mjs', 'core/setup/adopt.mjs', 'core/doctor/checks-accounts.mjs', 'core/doctor/checks-session-bots.mjs', 'core/doctor/run.mjs',
    'core/dispatch/dispatch-opravar.mjs', // T257: the REPORT of the Fixer written by the workflow of a session; the review that starts a repair still needs an actor
    'core/dispatch/dispatch-zadavatel.mjs', // T257: the QUESTION a session asked in its task; only an answer of an actor moves the task on
    'core/ops/stopped-message.mjs', // T238: hands the list on to `untoldStop` (dispatch-chat.mjs), which only asks whose PR it is; reviews, answers and the message itself count from `actors` alone
    'core/doctor/checks-ai-start.mjs', // T213: the doctor only reports that the logins of Copilot are missing; it decides nothing by them
    'adapters/sessions-agent-cli/key/apply.mjs', // T59W: `teamwain ai` only writes the bot of the workflow into the settings, as init does; it decides nothing by it
  ]);
  test('files mentioning sessionBots / session-bots.mjs are exactly the allowed ones', () => {
    const hits = walk(ROOT).map((f) => relative(ROOT, f)).filter((f) => /sessionBots|session-bots\.mjs|SESSION_BOT_BY_ADAPTER/.test(readFileSync(join(ROOT, f), 'utf8')));
    const extra = hits.filter((f) => !ALLOWED.has(f));
    assert.deepEqual(extra, [], `a new place knows sessionBots - check it counts ONLY as the REPORT, then add it here: ${extra.join(', ')}`);
  });
  test('the only calls of the finders that take sessionBots are the report finders: byReporter is used in no approval path', () => {
    const users = walk(ROOT).map((f) => relative(ROOT, f)).filter((f) => /byReporter|prBodyReport/.test(readFileSync(join(ROOT, f), 'utf8')));
    assert.deepEqual(users.sort(), ['dispatch-opravar', 'dispatch-zadavatel', 'factory-state', 'flow-watch', 'head-facts', 'session-bots', 'work-shared'].map((n) => `core/dispatch/${n}.mjs`)); // work-shared only hands it on
  });
});

describe('wiring: snapshot, hlidka-fakta, factory-state', () => {
  test('loadSnapshot keeps `updated_at` and the author of the PR (the body report needs both) and counts the body REPORT via sessionBots', async () => {
    const { loadSnapshot } = await import('../dispatcher-snapshot.mjs');
    const { loadRisk } = await import('#core/risk/risk.mjs');
    const { FIXTURE_PROJECT } = await import('#core/fixtures/project.mjs');
    const { trainConfig } = await import('#core/fixtures/train-config.mjs');
    const { releaseLabels, wq } = await import('./work-helpers.mjs');
    const SHA = 'a'.repeat(40);
    let issueReads = 0;
    const gh = {
      repo: REPO,
      paginate: async (p) => {
        if (p.startsWith('/pulls?state=open')) return [{ number: 10, draft: true, title: 'T', body: `Refs #1\n\n${MARK}\nhotovo`, labels: [], user: { login: COP }, created_at: '2026-12-10T07:00:00Z', updated_at: '2026-12-10T09:00:00Z', head: { sha: SHA, repo: { full_name: REPO } }, base: { sha: 'b'.repeat(40) } }];
        if (p === '/issues/1/comments') issueReads += 1;
        return [];
      },
      call: async (m, p) => { if (m !== 'GET') throw new Error('write'); if (p.endsWith('/status')) return { statuses: [] }; if (p.startsWith('/commits/')) return { sha: SHA, commit: { committer: { date: HEAD_DATE } }, parents: [] }; return []; },
      raw: async () => ({ status: 404, ok: false }),
    };
    const p = (sessionBots) => ({ cfg: { ...loadDispatch(), revize: undefined, repo: REPO }, wq, train: trainConfig(), riskCfg: loadRisk(FIXTURE_PROJECT), runtimeSa: null, repair, releaseLabels, config: { project: { repo: REPO, defaultBranch: 'main' }, files: {} }, root: FIXTURE_PROJECT, defaultBranch: 'main', actors: ACTORS, sessionBots, now: new Date('2026-12-10T10:00:00Z') });
    const withBots = (await loadSnapshot(gh, p([COP]))).prs[0];
    assert.equal(withBots.updated_at, '2026-12-10T09:00:00Z');
    assert.equal(withBots.user, COP);
    assert.equal(issueReads, 0, 'a fresh body REPORT: the issue comments are not read');
    await loadSnapshot(gh, p([]));
    assert.equal(issueReads, 1, 'without sessionBots the body is no REPORT: the issue is searched for it as before');
  });
  test('hlidka-fakta buildFacts: the body REPORT of a Copilot PR → recenzovat (only with sessionBots)', async () => {
    const { buildFacts } = await import('../bin/hlidka-fakta.mjs');
    const pull = { number: 7, body: `Refs #1\n\n${MARK}\nhotovo`, user: { login: COP }, updated_at: '2026-12-10T09:00:00Z', head: { sha: H }, labels: [] };
    const common = { pull, comments: [], real: { shas: [H], date: HEAD_DATE, derived: false }, runs: [{ name: 'ci', status: 'completed', conclusion: 'success' }], rawFiles: [], scope: { status: 'ok', outside: [] }, now: new Date('2026-12-10T10:00:00Z'), actors: ACTORS };
    assert.equal(buildFacts({ ...common, sessionBots: [COP] }).verdict, 'recenzovat');
    assert.notEqual(buildFacts(common).verdict, 'recenzovat');
  });
  test('factory-state prFacts: report is found in the bot comment and in the bot PR body, only with sessionBots', () => {
    const o = { labels: { blocked: 'b', ready: 'r' }, reportMark: MARK, exists: () => true, actors: ACTORS };
    const pr = { number: 7, headSha: H, headDate: HEAD_DATE, acceptShas: [H], labels: [], draft: true, body: `Refs #1\n\n${MARK}\nx`, author: COP, updatedAt: '2026-12-10T09:00:00Z', comments: [], issueComments: [] };
    assert.ok(prFacts(pr, { ...o, sessionBots: [COP] }).report, 'body');
    assert.equal(prFacts(pr, o).report, null);
    const c = { ...pr, author: OWNER, body: 'Refs #1', comments: [cm(GHA, `${MARK}\nx`)] };
    assert.ok(prFacts(c, { ...o, sessionBots: [GHA] }).report, 'comment');
    assert.equal(prFacts(c, o).report, null);
  });
});
