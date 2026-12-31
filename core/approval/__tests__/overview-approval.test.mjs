// T86b3 (#976): the pure decision about an approval from the overview. The way from the comment to the merge is in scripts/workflows/__tests__/approve-pr.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { approvalAppId, viaOverview } from '../overview-app.mjs';
import { CLOCK_SHIFT_MS, COMPARE_FILES_CAP, FRESH_MS, REASONS, TRIAL_BUILD, approvalBody, checksOfChange, decideApproval, parseApproval, touchesControl } from '../overview-approval.mjs';

const [H, M] = ['a'.repeat(40), 'c'.repeat(40)];
const AT = '2026-12-24T10:00:00Z';
const facts = () => {
  const repo = { full_name: 'acme/shop' };
  return {
    repo: 'acme/shop', defaultBranch: 'main', trust: { actors: ['boss'], approvalAppId: 777 }, now: Date.parse(AT), number: 7, commentId: 50, settingsPaths: ['teamwain.config.json', 'deploy/risk.json'], settingsSha: M, mainSha: M, readSha: H, authors: null,
    comment: { id: 50, issue_url: 'https://api.github.com/repos/acme/shop/issues/7', body: approvalBody({ number: 7, sha: H, text: 'ok' }), user: { login: 'boss', type: 'User' }, created_at: AT, updated_at: AT, performed_via_github_app: { id: 777 } },
    access: { permission: 'write', user: { login: 'boss' } },
    pr: { number: 7, state: 'open', merged: false, mergeable: true, changed_files: 1, head: { sha: H, repo }, base: { ref: 'main', repo } },
    change: { sha: H, mainSha: M, files: [{ filename: 'src/a.js' }], risk: { level: 'A' } },
    checks: { total_count: 1, check_runs: [{ name: 'pr-tests / PR testy', status: 'completed', conclusion: 'success', app: { slug: 'github-actions' } }] }, statuses: { total_count: 0, statuses: [] }, runs: { total_count: 0, workflow_runs: [] },
    comments: [{ user: { login: 'boss' }, body: `## REVIEW — approved (risk A)\n<!-- recenzent:${H} -->`, created_at: AT, updated_at: AT }],
  };
};
const reason = (change) => { const f = facts(); const g = change(f) ?? f; const r = decideApproval(g); return r.ok ? 'yes' : r.reason; };

test('everything holds = yes, for exactly the approved version', () => assert.deepEqual(decideApproval(facts()), { ok: true, sha: H }));

test('a fact that is missing altogether is a "no", whichever it is', () => {
  const optional = ['authors']; // only a team needs the authors of the task
  for (const key of Object.keys(facts())) {
    const got = reason((f) => { delete f[key]; });
    assert.equal(got === 'yes', optional.includes(key), `${key}: ${got}`);
  }
  assert.equal(decideApproval({}).ok, false);
});

describe('details that must not slip through', () => {
  const list = (n) => Array.from({ length: n }, (_, i) => ({ filename: `src/${i}.js` }));
  for (const [name, change, want] of [
    ['an app number of another kind', (f) => { f.trust.approvalAppId = '777'; f.comment.performed_via_github_app.id = '777'; }, 'off'],
    ['the comment of another repository', (f) => { f.comment.issue_url = 'https://api.github.com/repos/evil/shop/issues/7'; }, 'mark'],
    ['another comment than the one of the event', (f) => { f.comment.id = 51; }, 'mark'],
    ['a bot under the login of a person', (f) => { f.comment.user.type = 'Bot'; }, 'person'],
    ['nobody on the list', (f) => { f.trust.actors = []; }, 'person'],
    ['the approval at the end of its time', (f) => { f.now += FRESH_MS; }, 'yes'],
    ['a moment later', (f) => { f.now += FRESH_MS + 1; }, 'fresh'],
    ['a clock that is a little behind', (f) => { f.now -= CLOCK_SHIFT_MS; }, 'yes'],
    ['a comment from the future', (f) => { f.now -= CLOCK_SHIFT_MS + 1; }, 'fresh'],
    ['a time that is no time', (f) => { f.comment.created_at = f.comment.updated_at = 'x'; }, 'fresh'],
    ['a new version while the tests were being read', (f) => { f.pr.head.sha = M; }, 'version'],
    ['tests that were read for another version', (f) => { f.readSha = M; }, 'version'],
    ['merged already', (f) => { f.pr.merged = true; }, 'open'],
    ['files of another version', (f) => { f.change.sha = M; }, 'files'],
    ['files against an older default branch', (f) => { f.change.mainSha = H; }, 'files'],
    ['a list that may be cut off', (f) => { f.change.files = list(COMPARE_FILES_CAP); f.pr.changed_files = COMPARE_FILES_CAP; }, 'files'],
    ['a file without a name', (f) => { f.change.files = [{}]; }, 'files'],
    ['a risk that is no A', (f) => { f.change.risk = { level: 'C' }; }, 'risk'],
    ['more checks than one page', (f) => { f.checks.total_count = 2; }, 'tests'],
    ['more statuses than one page', (f) => { f.statuses.total_count = 1; }, 'tests'],
    ['more runs than one page', (f) => { f.runs.total_count = 1; }, 'tests'],
    ['a waiting status', (f) => { f.statuses = { total_count: 1, statuses: [{ state: 'pending' }] }; }, 'tests'],
    ['a review that may be older than an unread one', (f) => { f.comments = [...Array.from({ length: 99 }, () => ({ body: 'x' })), ...f.comments]; }, 'review'],
    ['a team where the review is by a person outside the reviewers', (f) => { f.trust = { ...f.trust, actors: ['boss', 'ann'], roles: { reviewers: ['ann'] } }; }, 'review'],
  ]) test(name, () => assert.equal(reason(change), want));
});

describe('T259 (#1584): the build of the trial does not stand in the way of the approval', () => {
  const BUILD = { app: 'cloudflare-app', before: 'Builds: ' }; // made up: the real values are read on a practice account
  const office = { trial: true, trialUrl: 'https://stock-zkouska.acme.workers.dev' }, verdict = (extra, build = BUILD, own = office) => { const f = facts(); f.office = own; f.checks.check_runs.push(extra); f.checks.total_count += 1; const r = decideApproval(f, { trialBuild: build }); return r.ok ? 'yes' : r.reason; };
  const run = (more = {}) => ({ name: 'Builds: stock-zkouska', status: 'completed', conclusion: 'failure', app: { slug: 'cloudflare-app' }, ...more });
  const states = [{}, { status: 'in_progress', conclusion: null }, { status: 'queued', conclusion: null }, { conclusion: 'cancelled' }];
  test('running or failed, the approval goes through', () => { for (const s of states) assert.equal(verdict(run(s)), 'yes', JSON.stringify(s)); });
  test('the same check by another app, or without one, counts', () => { for (const app of [{ slug: 'github-actions' }, { slug: 'stranger' }, { slug: 'cloudflare-app-2' }, {}, null, undefined]) for (const s of states) assert.equal(verdict(run({ ...s, app })), 'tests', JSON.stringify([app, s])); });
  test('another build by Cloudflare counts', () => { for (const name of ['Builds: stock', 'Builds: stock-zkouska-2', 'Builds: ', 'Builds: -zkouska', 'Builds: x y-zkouska', 'x Builds: stock-zkouska', 'Deploy: stock-zkouska', 'stock-zkouska', 'Builds: Stock-zkouska', undefined]) assert.equal(verdict(run({ name })), 'tests', String(name)); });
  test('another program with the same end counts: the customer may have named an app like that', () => { for (const name of ['Builds: shop-zkouska', 'Builds: my-stock-zkouska', 'Builds: stock-zkouska-zkouska']) for (const s of states) assert.equal(verdict(run({ ...s, name })), 'tests', name); });
  test('a project without a trial, or without the address of one, leaves nothing out', () => { for (const own of [null, {}, { trialUrl: office.trialUrl }, { ...office, trial: false }, { ...office, trial: 'true' }, { trial: true }, { trial: true, trialUrl: 'https://stock.acme.workers.dev' }, { trial: true, trialUrl: `${office.trialUrl}.evil.example` }]) for (const s of states) assert.equal(verdict(run(s), BUILD, own), 'tests', JSON.stringify(own)); });
  test('until the name is known nothing is left out', () => { assert.equal(TRIAL_BUILD, null); for (const none of [null, {}, { app: 'cloudflare-app' }, { before: 'Builds: ' }, { app: '', before: '' }]) assert.equal(verdict(run(), none), 'tests'); const f = facts(); f.office = office; f.checks = { total_count: 2, check_runs: [...f.checks.check_runs, run()] }; assert.equal(decideApproval(f).reason, 'tests'); });
  test('the build alone is no proof of the tests', () => { assert.deepEqual(checksOfChange([run({ conclusion: 'success' })], office, BUILD), []); const f = facts(); f.office = office; f.checks.check_runs = [run({ conclusion: 'success' })]; assert.equal(decideApproval(f, { trialBuild: BUILD }).reason, 'tests'); });
});

test('the hidden line: only the first line, whole, of this version of the format', () => {
  const ok = approvalBody({ number: 7, sha: H, text: '✅' });
  assert.deepEqual(parseApproval(ok), { number: 7, sha: H });
  assert.deepEqual(parseApproval(ok.replace('\n', '\r\n')), { number: 7, sha: H });
  for (const bad of [` ${ok}`, `> ${ok}`, ok.replace('v1', 'v2'), ok.replace(H, H.slice(1)), ok.replace(H, H.toUpperCase()), ok.replace('pr=7', 'pr=07'), ok.replace(' -->', ' x -->'), ok.replace('-->\n', '--> '), '', null, undefined, {}]) assert.equal(parseApproval(bad), null, String(bad));
});

test('what steers the project is recognised in any letter case, also as the old name of a file and as a link in place of a folder', () => {
  const hit = (...files) => touchesControl(files, ['deploy/risk.json']);
  for (const filename of ['.github', '.github/CODEOWNERS', '.Claude/x', '.teamwain/state/x', 'Deploy/Risk.json', 'src/CLAUDE.md', 'GEMINI.md', '.cursor/x', '.agents/x']) assert.ok(hit({ filename }), filename);
  assert.ok(hit({ filename: 'a.js' }, { filename: 'b.js', previous_filename: '.claude/b.js' }));
  assert.ok(!hit({ filename: 'src/github.js' }, { filename: 'docs/claude.txt' }));
});

test('the app: a whole positive number in the settings, compared exactly; the settings refuse anything else', () => {
  for (const bad of [undefined, null, 0, -1, 1.5, '777', NaN]) assert.equal(approvalAppId({ approvalAppId: bad }), null, String(bad));
  assert.equal(approvalAppId(undefined), null);
  assert.ok(viaOverview({ performed_via_github_app: { id: 777 } }, 777));
  for (const c of [undefined, {}, { performed_via_github_app: null }, { performed_via_github_app: {} }, { performed_via_github_app: { id: 7 } }]) for (const id of [777, undefined, null]) assert.ok(!viaOverview(c, id));
  const config = (approvalAppId) => parseProjectConfig({ schemaVersion: 1, project: { repo: 'acme/shop' }, trust: { approvalAppId } });
  assert.equal(config(777).trust.approvalAppId, 777);
  for (const bad of [0, '777', 1.5]) assert.throws(() => config(bad), /approvalAppId/);
  assert.ok(!('approvalAppId' in parseProjectConfig({ schemaVersion: 1, project: { repo: 'acme/shop' }, trust: {} }).trust), 'no default');
});

test('every reason has a sentence in every language', () => {
  for (const lang of LANGUAGES) {
    const all = [...REASONS, 'merge', 'broken'].map((r) => t(`approval.overview.why.${r}`, {}, lang));
    assert.equal(new Set(all).size, all.length, lang);
    for (const text of all) assert.match(text, /^\p{Lu}.*\.$/u);
  }
});
