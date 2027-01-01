// T86b3 (#976): a change approved in the overview, from the comment to the merge, against a small GitHub. Without any one condition nothing is merged.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { approvalBody } from '#core/approval/overview-approval.mjs';
import { runSync } from '#core/init/sync.mjs';
import { initIn, read as readIn, tmp, tree } from '#core/init/__tests__/helpers.mjs';
import { t } from '#core/i18n/index.mjs';
import { TASKS } from '../run-task.mjs';
import { answerMark } from '../approve-pr.mjs';
import { APP, CONFIG, H, H2, MERGED, attempt, github, world } from './approve-helpers.mjs';
import { evalIf, ownEvent, read, runBlocks, stripComments, TEMPLATE_DIR, WF_DIR } from './wf-helpers.mjs';

const why = (reason) => t('approval.overview.no', { why: t(`approval.overview.why.${reason}`, {}, 'cs') }, 'cs');
const changed = (fn) => { const w = world(); fn(w); return w; };

test('everything holds: exactly the approved version is merged once, then the publishing and the labels', async () => {
  const w = world();
  const r = await attempt(w);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([r.merges, w.pr.merged, w.pr.merge_commit_sha], [1, true, MERGED]);
  assert.deepEqual(r.dispatched, ['master-health.yml', 'pr-preview-cleanup.yml', 'deploy-pages.yml']);
  assert.ok(r.writes.includes('PATCH /issues/3'), 'the task of the change is closed');
  assert.deepEqual(r.said, [`${answerMark(50)}\n${t('approval.overview.donePublishing', {}, 'cs')}`]);
});

/** reason -> what is wrong; each one alone stops the merge. */
const BROKEN = {
  mark: [(w) => { w.comment.issue_url = w.comment.issue_url.replace('/7', '/8'); }, (w) => { w.comment.body = approvalBody({ number: 8, sha: H, text: '' }); }],
  app: [
    (w) => { delete w.comment.performed_via_github_app; }, (w) => { w.comment.performed_via_github_app = null; }, (w) => { w.comment.performed_via_github_app = {}; },
    // an AI writes under the login of the owner; the rule is the same for every provider
    ...['claude', 'chatgpt-codex-connector', 'google-labs-jules', 'copilot-swe-agent'].map((slug, i) => (w) => { w.comment.performed_via_github_app = { id: 100 + i, slug }; }),
    (w) => { w.comment.performed_via_github_app = { id: String(APP), slug: 'teamwain' }; },
  ],
  access: [(w) => { w.access.permission = 'read'; }, (w) => { w.access.permission = 'none'; }, (w) => { w.fail.access = 404; }, (w) => { w.access = {}; }, (w) => { w.access.user.login = 'other'; }],
  edited: [(w) => { w.comment.updated_at = '2026-12-24T09:59:30Z'; }],
  fresh: [(w) => { w.comment.created_at = w.comment.updated_at = '2026-12-24T09:30:00Z'; }, (w) => { w.comment.created_at = w.comment.updated_at = '2026-12-24T10:30:00Z'; }],
  open: [(w) => { w.pr.state = 'closed'; }],
  here: [(w) => { w.pr.base.ref = 'other'; }, (w) => { w.pr.head.repo = { full_name: 'evil/demo' }; }, (w) => { w.pr.head.repo = null; }],
  version: [(w) => { w.pr.head.sha = H2; }],
  moved: [(w) => { w.main = H2; }, (w) => { w.fail.main = 404; }],
  files: [(w) => { w.fail.compare = 404; }, (w) => { w.files = []; w.pr.changed_files = 0; }, (w) => { w.pr.changed_files = 2; }],
  protected: ['.github/workflows/x.yml', '.claude/settings.json', '.teamwain/manifest.json', '.GitHub/x', CONFIG, 'deploy/risk.json', 'AGENTS.md', '.codex/config.toml', '.gemini/x'].map((filename) => (w) => { w.files = [{ filename, patch: '+x' }]; })
    .concat((w) => { w.files = [{ filename: 'docs/x.yml', previous_filename: '.github/workflows/x.yml', patch: '+x' }]; }),
  risk: [(w) => { w.files = [{ filename: 'package.json', status: 'modified', patch: '+x' }]; }],
  tests: [
    (w) => { w.checks = []; }, (w) => { w.checks[0].conclusion = 'failure'; }, (w) => { w.checks[0].conclusion = 'skipped'; w.checks.push({ name: 'x', status: 'completed', conclusion: 'success' }); }, (w) => { w.checks[0].app.slug = 'other'; },
    (w) => { w.checks.push({ name: 'x', status: 'in_progress', conclusion: null }); }, (w) => { w.statuses = [{ context: 'x', state: 'failure' }]; }, (w) => { w.runs = [{ status: 'queued' }]; },
    (w) => { w.fail.checks = 403; }, (w) => { w.fail.statuses = 403; }, (w) => { w.fail.runs = 403; },
  ],
  review: [(w) => { w.review = null; }, (w) => { w.review.body = w.review.body.replace(H, H2); }, (w) => { w.review.body = w.review.body.replace('schváleno (riziko A)', 'oprav'); }, (w) => { w.review.user = { login: 'stranger', type: 'User' }; }],
  conflict: [(w) => { w.pr.mergeable = false; }, (w) => { w.pr.mergeable = null; }],
};

describe('one condition does not hold = no merge, one sentence, the change stays as it was', () => {
  for (const [reason, cases] of Object.entries(BROKEN)) {
    test(reason, async () => {
      for (const [i, change] of cases.entries()) {
        const w = changed(change);
        const r = await attempt(w, { event: { comment: world().comment } });
        assert.deepEqual([r.code, r.writes], [0, ['POST /issues/7/comments']], `${reason} ${i}: ${r.out}`);
        assert.deepEqual(r.said, [`${answerMark(50)}\n${why(reason)}`], `${reason} ${i}`);
        assert.equal(w.pr.draft, true);
      }
    });
  }
  test('T259: the build of the trial of this project does not count, in either look; of any other program, or in a project without a trial, it does', async () => {
    const go = (office, name = 'Builds: stock-zkouska') => attempt(changed((w) => { w.checks.push({ name, status: 'in_progress', conclusion: null, app: { slug: 'cloudflare-app' } }); }), { patch: (c) => { c.office = office; }, trialBuild: { app: 'cloudflare-app', before: 'Builds: ' } }), office = { trial: true, trialUrl: 'https://stock-zkouska.acme.workers.dev' };
    assert.equal((await go(office)).merges, 1); for (const r of [await go(office, 'Builds: shop-zkouska'), await go({ ...office, trial: false }), await go(undefined)]) assert.deepEqual([r.merges, r.said], [0, [`${answerMark(50)}\n${why('tests')}`]]);
  });
  test('person: on the list but without the role that approves', async () => {
    const r = await attempt(world(), { patch: (c) => { c.trust.actors = ['boss', 'other']; c.trust.roles = { approvers: ['other'] }; } });
    assert.deepEqual([r.merges, r.said], [0, [`${answerMark(50)}\n${why('person')}`]]);
  });
  test('the settings of the default branch cannot be tied to a commit', async () => {
    assert.deepEqual((await attempt(world(), { head: H2 })).said, [`${answerMark(50)}\n${why('moved')}`]);
  });
});

describe('something changes between the check and the merge', () => {
  /** Runs `change` when the change leaves the draft state: after the first check, before the second one. */
  const meanwhile = (change) => changed((w) => { w.on.graphql = (x) => { x.on = {}; change(x); }; });
  const cases = {
    version: (w) => { w.pr.head.sha = H2; }, edited: (w) => { w.comment.updated_at = '2026-12-24T09:59:59Z'; }, access: (w) => { w.access.permission = 'read'; }, tests: (w) => { w.checks[0].conclusion = 'failure'; },
    review: (w) => { w.review.body = w.review.body.replace('schváleno (riziko A)', 'oprav'); }, moved: (w) => { w.main = H2; }, here: (w) => { w.pr.base.ref = 'other'; }, app: (w) => { w.comment = undefined; },
  };
  for (const [reason, change] of Object.entries(cases)) {
    test(`${reason}: not merged, back to a draft`, async () => {
      const w = meanwhile(change);
      const r = await attempt(w);
      assert.equal(r.merges, 0);
      assert.equal(w.pr.draft, true);
      assert.deepEqual(r.said, [`${answerMark(50)}\n${why(w.comment ? reason : 'mark')}`]);
    });
  }
  test('put back to a draft meanwhile: the merge is not even tried', async () => {
    const r = await attempt(changed((w) => { w.on.graphql = (x) => { x.on = { access: (y) => { y.pr.draft = true; } }; }; }));
    assert.deepEqual([r.merges, r.said], [0, [`${answerMark(50)}\n${why('merge')}`]]);
  });
  test('a new version at the very last moment: GitHub refuses it by the approved `sha`', async () => {
    const w = changed((x) => { x.on.merge = () => { x.pr.head.sha = H2; }; });
    const r = await attempt(w);
    assert.deepEqual([w.pr.merged, w.pr.draft, r.dispatched, r.said], [false, true, [], [`${answerMark(50)}\n${why('merge')}`]]);
  });
});

describe('never twice', () => {
  test('a second tap, a repeated run and two runs at once: one merge, one publishing', async () => {
    const w = world();
    await attempt(w);
    for (const id of [50, 50]) assert.equal((await attempt(w, { event: { comment: { ...w.comment, id } } })).merges, 1);
    assert.deepEqual([w.said.length, w.writes.filter((x) => x.includes('deploy-pages')).length], [1, 1]);
    const both = world();
    await Promise.all([attempt(both), attempt(both)]);
    assert.equal(both.pr.merged, true);
    assert.deepEqual([both.said.length, ...['deploy-pages', 'PATCH /issues/3'].map((x) => both.writes.filter((l) => l.includes(x)).length)], [1, 1, 1]);
  });
  test('an approval that was refused once is not used by a repeated run, even when everything is fine by then', async () => {
    const w = changed((x) => { x.checks[0].conclusion = 'failure'; });
    await attempt(w);
    w.checks[0].conclusion = 'success';
    const r = await attempt(w);
    assert.deepEqual([r.merges, r.said.length], [0, 1]);
  });
});

describe('failures', () => {
  test('GitHub refuses the merge or the end of the draft state: a sentence, back to a draft', async () => {
    for (const fail of [{ merge: 405 }, { graphql: 500 }]) {
      const w = changed((x) => { x.fail = fail; });
      const r = await attempt(w);
      assert.deepEqual([w.pr.merged, w.pr.draft, r.said], [false, true, [`${answerMark(50)}\n${why('merge')}`]]);
    }
  });
  test('no clear answer to the merge: it is not claimed that nothing was merged', async () => {
    const r = await attempt(changed((x) => { x.fail.merge = 502; }));
    assert.deepEqual([r.code, r.merges, r.said], [1, 1, [`${answerMark(50)}\n${why('broken')}`]]);
  });
  test('the answer to a merge that went through is lost: read again, published as usual', async () => {
    const r = await attempt(changed((x) => { x.on.merge = () => { Object.assign(x.pr, { merged: true, state: 'closed', merge_commit_sha: MERGED }); }; x.fail.merge = 502; }));
    assert.deepEqual([r.code, r.merges, r.dispatched.at(-1)], [0, 1, 'deploy-pages.yml']);
  });
  test('merged but not published: the person hears exactly that and the run is red', async () => {
    const r = await attempt(changed((x) => { x.fail['/actions/workflows/deploy-pages.yml/dispatches'] = 403; }));
    assert.deepEqual([r.code, r.said], [1, [`${answerMark(50)}\n${t('approval.overview.publishFailed', {}, 'cs')}`]]);
  });
  test('T185: the pictures of the current state are renewed on the default branch; a project without that workflow is as before, another failure only warns', async () => {
    const at = '/actions/workflows/pr-preview-cleanup.yml/dispatches', refs = [];
    const w = world(), gh = github(w), call = gh.call.bind(gh); gh.call = (m, p, b) => { if (p === at) refs.push(b); return call(m, p, b); };
    assert.equal((await attempt(w, { client: gh })).code, 0); assert.deepEqual(refs, [{ ref: 'main' }]);
    for (const [status, warned] of [[404, false], [403, true], [500, true]]) {
      const r = await attempt(changed((x) => { x.fail[at] = status; }));
      assert.deepEqual([r.code, r.merges, r.dispatched.at(-1), r.said], [0, 1, 'deploy-pages.yml', [`${answerMark(50)}\n${t('approval.overview.donePublishing', {}, 'cs')}`]], String(status));
      assert.equal(/::warning::approve-pr: the pictures/.test(r.out), warned, String(status)); assert.doesNotMatch(r.out, /secret-text/);
    }
    const none = await attempt(changed((x) => { x.pr.mergeable = false; })); assert.deepEqual(none.dispatched, [], 'nothing merged, nothing started');
  });
  test('the comments cannot be read: nothing is changed, not even a sentence', async () => {
    const r = await attempt(changed((x) => { x.fail.comments = 403; }));
    assert.deepEqual([r.code, r.writes], [1, []]);
  });
  test('another way of deploying is not started: it has its own approval', async () => {
    const r = await attempt(world(), { patch: (c) => { c.adapters.deploy = 'none'; } });
    assert.deepEqual([r.merges, r.dispatched, r.said], [1, ['master-health.yml'], [`${answerMark(50)}\n${t('approval.overview.done', {}, 'cs')}`]]);
  });
  test('neither a login, nor a text of the comment, nor the token gets to the log or to the answer', async () => {
    for (const w of [world(), changed((x) => { x.pr.mergeable = false; }), changed((x) => { x.fail.merge = 500; })]) {
      w.comment.body = approvalBody({ number: 7, sha: H, text: 'SECRET-SENTENCE `$(id)`' });
      const r = await attempt(w);
      assert.doesNotMatch(`${r.out}${r.said}`, /SECRET|boss|token-x|secret-text|\$\(id\)/);
    }
  });
});

describe('who gets an answer at all', () => {
  const never = { call: () => { throw new Error('network'); }, raw: () => { throw new Error('network'); } };
  const check = async (event, o = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'tw-out-'));
    try {
      writeFileSync(join(dir, 'out'), '');
      const w = world();
      const r = await attempt(w, { mode: '--check', client: never, event, env: { GITHUB_OUTPUT: join(dir, 'out') }, ...o });
      return [r.code, readFileSync(join(dir, 'out'), 'utf8')];
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const c = world().comment;
  const SWITCHED_OFF = (cfg) => { delete cfg.trust.approvalAppId; };
  const stranger = { login: 'stranger', type: 'User' };
  test('--check reads only the event: a person of the list goes on, anybody else ends without a word', async () => {
    assert.deepEqual(await check({}), [0, 'proceed=true\n']);
    for (const event of [
      { comment: { ...c, user: stranger, performed_via_github_app: null } }, { comment: { ...c, user: stranger, performed_via_github_app: { id: 100, slug: 'claude' }, author_association: 'OWNER' } }, { comment: { ...c, user: { login: 'boss', type: 'Bot' } } }, { comment: { ...c, body: `hi\n${c.body}` } }, { comment: { ...c, body: 'yes' } },
      { issue: { number: 7 } }, { action: 'edited' }, { issue: { number: '7', pull_request: {} } },
    ]) assert.deepEqual(await check(event), [0, 'proceed=false\n'], JSON.stringify(event));
  });
  test('T86m: a person outside the list who approved in the overview: the reason once, never a merge', async () => {
    const w = changed((x) => { x.comment.user = stranger; });
    assert.deepEqual(await check({ comment: w.comment }), [0, 'proceed=true\n']);
    w.fail['/collaborators/stranger/permission'] = 404;
    for (let i = 0; i < 2; i += 1) {
      const r = await attempt(w);
      assert.deepEqual([r.code, r.writes, r.said], [0, ['POST /issues/7/comments'], [`${answerMark(50)}\n${why('person')}`]], r.out);
    }
  });
  test('T86m: switched off in the project: the person hears it once, never a merge', async () => {
    for (const comment of [c, { ...c, user: stranger, author_association: 'COLLABORATOR' }]) {
      const w = changed((x) => { x.comment = structuredClone(comment); });
      w.fail['/collaborators/stranger/permission'] = 404;
      assert.deepEqual(await check({ comment }, { patch: SWITCHED_OFF }), [0, 'proceed=true\n']);
      for (let i = 0; i < 2; i += 1) {
        const r = await attempt(w, { patch: SWITCHED_OFF });
        assert.deepEqual([r.code, r.writes, r.said], [0, ['POST /issues/7/comments'], [`${answerMark(50)}\n${why('off')}`]], r.out);
      }
    }
  });
  test('switched off: a mark of a stranger, or one that came through no app, gets no word and GitHub is asked nothing', async () => {
    for (const comment of [{ ...c, user: stranger }, { ...c, user: stranger, author_association: 'CONTRIBUTOR' }, { ...c, performed_via_github_app: null }, { ...c, body: 'yes' }]) {
      assert.deepEqual(await check({ comment }, { patch: SWITCHED_OFF }), [0, 'proceed=false\n']);
      const r = await attempt(world(), { patch: SWITCHED_OFF, client: never, event: { comment } });
      assert.deepEqual([r.code, r.writes], [0, []]);
    }
  });
  test('wrong wiring is an error before the network', async () => {
    for (const o of [{ mode: '--merge' }, { env: { GITHUB_REPOSITORY: 'acme/other' } }, { env: { GITHUB_EVENT_PATH: '/nowhere' } }]) assert.equal((await attempt(world(), { client: never, ...o })).code, 2);
  });
});

describe('the workflow', () => {
  const load = (path) => { const text = stripComments(read(path)); return { text, doc: parse(text) }; };
  const lib = load(join(WF_DIR, 'teamwain-lib-approve.yml'));
  const caller = load(join(TEMPLATE_DIR, 'approve.yml'));
  test('starts by a new comment only, takes no secret, runs no shell and passes no text of a comment on', () => {
    assert.deepEqual(caller.doc.on, { issue_comment: { types: ['created'] } });
    assert.equal(caller.doc.concurrency, undefined, 'a comment of anybody must not cancel an approval');
    for (const { text } of [lib, caller]) assert.doesNotMatch(text, /secrets|environment:|pull_request_target|github\.event\.(?:issue\.title|issue\.body|pull_request)|head\.(?:sha|ref)|refs\/pull/);
    assert.deepEqual(runBlocks(lib.text), []);
    assert.deepEqual([...lib.text.matchAll(/github\.event\.comment\.body/g)].length, 1, 'only in the condition of the first job');
    for (const [job, args] of [['check', '--check'], ['apply', '--apply']]) {
      const { steps } = lib.doc.jobs[job];
      assert.deepEqual(steps[0].with, { ref: '${{ inputs.default-branch }}', 'persist-credentials': false });
      assert.deepEqual(steps.at(-1).with, { task: 'approve-pr', args });
    }
    assert.equal(TASKS['approve-pr'], 'scripts/workflows/approve-pr.mjs');
  });
  test('the job anybody can start may only read; the one that merges has exactly the rights it uses and waits its turn', () => {
    assert.deepEqual([caller.doc.permissions, lib.doc.permissions], [{}, {}]);
    assert.deepEqual(lib.doc.jobs.check.permissions, { contents: 'read' });
    assert.deepEqual(lib.doc.jobs.apply.permissions, { contents: 'write', 'pull-requests': 'write', issues: 'write', actions: 'write', checks: 'read', statuses: 'read' });
    assert.deepEqual(lib.doc.jobs.apply.concurrency, { group: 'teamwain-approve-${{ github.event.issue.number }}', 'cancel-in-progress': false });
  });
  test('the conditions of the jobs', () => {
    const own = {
      'github.event_name': 'issue_comment', 'github.event.action': 'created', 'github.event.issue.pull_request': true, 'github.event.comment.user.type': 'User', 'github.event.comment.body': world().comment.body,
      'github.ref': 'refs/heads/main', 'inputs.default-branch': 'main', 'github.repository': 'acme/demo', 'inputs.repo': 'acme/demo', ...ownEvent('acme/demo'), 'needs.check.result': 'success', 'needs.check.outputs.proceed': 'true',
    };
    const starts = (job, o) => evalIf(lib.doc.jobs[job].if.replace(/^\$\{\{\s*|\s*\}\}$/g, ''), { ...own, ...o });
    for (const job of ['check', 'apply']) {
      assert.ok(starts(job, {}));
      for (const bad of [{ 'github.event_name': 'push' }, { 'github.ref': 'refs/heads/x' }, { 'github.repository': 'evil/demo' }, { 'github.event.repository.fork': true }]) assert.ok(!starts(job, bad), JSON.stringify(bad));
    }
    for (const bad of [{ 'github.event.comment.body': 'hello' }, { 'github.event.issue.pull_request': '' }, { 'github.event.comment.user.type': 'Bot' }]) assert.ok(!starts('check', bad), JSON.stringify(bad));
    for (const bad of [{ 'needs.check.outputs.proceed': 'false' }, { 'needs.check.outputs.proceed': '' }, { 'needs.check.result': 'skipped' }]) assert.ok(!starts('apply', bad), JSON.stringify(bad));
  });
});

test('a project without the number is not touched by `sync`; with it exactly one file is added', () => {
  const dir = tmp();
  initIn(dir);
  const snapshot = () => Object.fromEntries(tree(dir).filter((p) => p !== '.teamwain/manifest.json').map((p) => [p, readIn(dir, p)]));
  const before = snapshot();
  const path = '.github/workflows/approve.yml';
  assert.ok(!(path in before));
  assert.equal(runSync({ dir, check: true }).code, 0);
  const config = JSON.parse(before[CONFIG]);
  const text = JSON.stringify({ ...config, trust: { ...config.trust, approvalAppId: APP } });
  writeFileSync(join(dir, CONFIG), text);
  assert.equal(runSync({ dir }).code, 0);
  const after = snapshot();
  assert.doesNotMatch(after[path], /__[A-Z_]+__/);
  delete after[path];
  assert.deepEqual(after, { ...before, [CONFIG]: text });
  rmSync(dir, { recursive: true, force: true });
});
