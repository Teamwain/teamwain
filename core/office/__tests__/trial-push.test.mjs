// T202 (#1413): what may get into the branch of the trials, and what the branch holds afterwards. GitHub is a small stand-in that remembers its branches.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyProject } from '#core/fixtures/project.mjs';
import { TRIAL_BRANCH } from '#core/security/internal-guard.mjs';
import { TRIALS_ON } from '../trial.mjs';
import { say } from '../words.mjs';
import { PLACE_URL, REASONS, REFUSALS, TOOL_FILES, askedFor, mark, placeMark, refusalMark, run, who, wishMark } from '../trial-push.mjs';

const [A, B, OLD] = ['a'.repeat(40), 'b'.repeat(40), 'd'.repeat(40)], REF = `refs/heads/${TRIAL_BRANCH}`, AT = '2026-12-28T10:00:00Z', REPO = 'acme/stock', URL_OK = 'https://stock-zkouska.acme.workers.dev', BOT = { login: 'github-actions[bot]', type: 'Bot' };
const approved = (sha, more = {}) => ({ id: 5, user: { login: 'boss', type: 'User' }, body: `## REVIEW — approved (risk A)\n<!-- recenzent:${sha} -->`, created_at: AT, updated_at: AT, ...more });
const wish = (sha, number = 7, more = {}) => ({ ...approved(sha), body: `${wishMark({ number, sha })}\nPut it there`, performed_via_github_app: { id: 777 }, ...more });

/** One project: the change #7 at A is checked and green. `w` is changed by the tests. */
function world() {
  const repo = { full_name: REPO }, w = { refs: { [REF]: OLD }, writes: [], comments: [approved(A)], event: null, name: 'issue_comment', now: Date.parse(AT) + 60_000,
    config: { project: { repo: REPO, defaultBranch: 'main' }, trust: { actors: ['boss'], approvalAppId: 777 }, office: { trial: true, trialUrl: URL_OK } },
    pr: { number: 7, state: 'open', merged: false, changed_files: 1, head: { sha: A, ref: 'change', repo }, base: { ref: 'main', repo } }, files: [{ filename: 'src/app.mjs' }],
    checks: [{ name: 'pr-tests / PR testy', status: 'completed', conclusion: 'success', app: { slug: 'github-actions' } }], statuses: [] };
  const answer = (method, path, body) => {
    if (method !== 'GET') w.writes.push([method, path, body]);
    const no = w.refuse?.(method, path); if (no) return [no, {}];
    if (path === `/git/ref/heads/${TRIAL_BRANCH}`) return w.refs[REF] ? [200, { ref: REF, object: { sha: w.lies ?? w.refs[REF] } }] : [404, {}];
    if (method === 'PATCH' && path === `/git/refs/heads/${TRIAL_BRANCH}`) { w.refs[REF] = body.sha; return [200, {}]; }
    if (method === 'POST' && path === '/git/refs') { w.refs[body.ref] = body.sha; return [201, {}]; }
    if (path.startsWith(`/commits/${w.pr.head.sha}/pulls`)) return [200, w.pulls ?? [w.pr]];
    if (method === 'POST' && path === '/issues/7/comments') { w.comments.push({ id: 90 + w.comments.length, user: BOT, body: body.body, created_at: AT, updated_at: AT }); return [201, {}]; }
    if (w.issues && /^\/issues\/\d+$/.test(path)) return w.issues[path.slice(8)] ? [200, { user: { login: w.issues[path.slice(8)] } }] : [404, {}];
    if (path === '/pulls/7') return [200, w.pr];
    if (path.startsWith('/compare/main...')) return [200, { files: w.files }];
    if (path.includes('/check-runs?')) return [200, { total_count: w.checks.length, check_runs: w.checks }];
    if (path.includes('/status?')) return [200, { total_count: w.statuses.length, statuses: w.statuses }];
    if (path.startsWith('/issues/7/comments?')) { const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1); return [200, w.comments.slice((page - 1) * 100, page * 100)]; }
    return [404, {}];
  };
  const raw = async (method, path, body) => { const [status, data] = answer(method, path, body); return { status, ok: status < 300, data }; };
  w.client = { raw, call: async (...a) => { const r = await raw(...a); if (!r.ok) throw Object.assign(new Error('x'), { status: r.status }); return r.data; } };
  return w;
}
/** The tests of the version have finished. */
const tested = (w, more = {}) => { w.name = 'workflow_run'; w.event = { action: 'completed', workflow_run: { head_sha: w.pr.head.sha, conclusion: 'success', head_repository: { full_name: REPO }, updated_at: AT, ...more } }; return w; };
async function go(w, comment = approved(w.pr.head.sha), o = { trials: true }) {
  const dir = copyProject(), said = [], output = join(dir, 'out'), event = join(dir, 'event.json');
  writeFileSync(output, '');
  writeFileSync(event, JSON.stringify(w.event ?? { action: 'created', issue: { number: 7, pull_request: {} }, comment }));
  const code = await run({ env: { TEAMWAIN_PROJECT_ROOT: dir, GITHUB_REPOSITORY: REPO, GITHUB_EVENT_NAME: w.name, GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output }, client: w.client, out: (l) => said.push(l), now: () => w.now, load: () => w.config, ...(o.trials && o), ...(w.build && { trialBuild: w.build }) });
  return { code, said: said.join('\n'), output: readFileSync(output, 'utf8') };
}
/** The second job, with what the first one handed over. */
async function markIt(w, { sha = A, by = 'checked', number = '7', ...o } = { }) {
  const said = [], code = await mark({ env: { TEAMWAIN_PROJECT_ROOT: copyProject(), GITHUB_REPOSITORY: REPO, TRIAL_NUMBER: number, TRIAL_SHA: sha, TRIAL_BY: by }, client: w.client, out: (l) => said.push(l), load: () => w.config, ...('trials' in o ? {} : { trials: true }) });
  return { code, said: said.join('\n') };
}
/** The job in front of the queue. It gets no client: it may ask GitHub for nothing. */
async function whoIs(comment, { config = world().config, trials = true, event = { action: 'created', issue: { number: 7, pull_request: {} }, comment } } = {}) {
  const dir = copyProject(), said = [], output = join(dir, 'out'), file = join(dir, 'event.json'); writeFileSync(output, ''); writeFileSync(file, JSON.stringify(event));
  const code = await who({ env: { TEAMWAIN_PROJECT_ROOT: dir, GITHUB_REPOSITORY: REPO, GITHUB_EVENT_PATH: file, GITHUB_OUTPUT: output }, out: (l) => said.push(l), load: () => config, ...(trials && { trials }) });
  return { code, said: said.join('\n'), output: readFileSync(output, 'utf8') };
}
/** Nothing was written and the log names the reason. */
async function stays(w, reason, comment) {
  const r = await go(w, comment);
  assert.equal(r.code, 0); assert.match(r.said, new RegExp(`\\(${reason}\\)`)); assert.deepEqual(w.writes, []); assert.doesNotMatch(r.output, /result=(?:wish|checked)/);
  return r;
}

describe('the version that was checked goes to the trial', () => {
  test('the branch is moved to exactly that version and nothing else is written', async () => {
    const w = world(), r = await go(w);
    assert.equal(r.code, 0); assert.deepEqual(w.writes, [['PATCH', `/git/refs/heads/${TRIAL_BRANCH}`, { sha: A, force: true }]]); assert.equal(r.output, `issue=7\nsha=${A}\nresult=checked\n`);
  });
  test('a deleted branch is made again', async () => {
    const w = world(); delete w.refs[REF]; await go(w);
    assert.deepEqual(w.writes, [['POST', '/git/refs', { ref: REF, sha: A }]]);
  });
  test('a version that is there already is not sent again: no needless build', async () => { const w = world(); w.refs[REF] = A; assert.match((await go(w)).output, /sha=a/); assert.deepEqual(w.writes, []); });
  test('two changes one after the other: the last one wins', async () => {
    const w = world(); await go(w); Object.assign(w.pr.head, { sha: B }); w.comments = [approved(B)]; await go(w); assert.equal(w.refs[REF], B);
  });
  test('"put this one there" of a person who may approve', async () => { const w = world(); assert.match((await go(w, wish(A))).output, /result=wish/); assert.equal(w.refs[REF], A); });
});

describe('what never gets there', () => {
  const other = { full_name: 'stranger/stock' };
  for (const [name, change, reason, comment] of [
    ['a change from a fork', (w) => { w.pr.head.repo = other; }, 'fork'],
    ['a fork that is gone', (w) => { w.pr.head.repo = null; }, 'fork'],
    ['a change for another branch', (w) => { w.pr.base.ref = 'next'; }, 'here'],
    ['a change whose own branch is called like the trial', (w) => { w.pr.head.ref = TRIAL_BRANCH; }, 'branch'],
    ['a red check', (w) => { w.checks.push({ name: 'x', status: 'completed', conclusion: 'failure' }); }, 'tests'],
    ['a check that still runs', (w) => { w.checks.push({ name: 'x', status: 'in_progress' }); }, 'tests'],
    ['more checks than one page, all green', (w) => { w.checks.push(...Array.from({ length: 100 }, (_, i) => ({ name: `c${i}`, status: 'completed', conclusion: 'success' }))); }, 'counted'],
    ['more statuses than one page, all green', (w) => { w.statuses = Array.from({ length: 101 }, () => ({ state: 'success' })); }, 'counted'],
    ['no tests of the change', (w) => { w.checks[0].name = 'something else'; }, 'tests'],
    ['a test somebody else calls by the same name', (w) => { w.checks[0].app.slug = 'stranger'; }, 'tests'],
    ['a red status', (w) => { w.statuses.push({ state: 'failure' }); }, 'tests'],
    ['a change that was returned after the approval', (w) => { w.comments.push(approved(A, { body: `## REVIEW — changes requested\n<!-- recenzent:${A} -->` })); }, 'review'],
    ['a verdict of a stranger', (w) => { w.comments = [approved(A, { user: { login: 'stranger', type: 'User' } })]; }, 'review'],
    ['a version added after the review', (w) => { w.pr.head.sha = B; }, 'version', approved(A)],
    ['a closed change', (w) => { w.pr.state = 'closed'; }, 'open'],
    ['a merged change, also when GitHub still calls it open', (w) => { w.pr.merged = true; }, 'open'],
    ['a change GitHub does not say of whether it is merged', (w) => { delete w.pr.merged; }, 'open'],
    ['as many files as GitHub lists at most: there may be more', (w) => { w.files = Array.from({ length: 300 }, (_, i) => ({ filename: `src/${i}.mjs` })); w.pr.changed_files = 300; }, 'files'],
    ['an old run started again', (w) => { w.now += 3_600_000; }, 'fresh'],
    ['a version that was there already, approved once more', (w) => { w.comments.push({ id: 9, user: BOT, body: placeMark({ number: 7, sha: A, url: URL_OK }) }); }, 'once'],
    ['a change of a workflow', (w) => { w.files[0].filename = '.github/workflows/x.yml'; }, 'protected'],
    ['a workflow moved elsewhere', (w) => { w.files[0].previous_filename = '.github/workflows/x.yml'; }, 'protected'],
    ['a list of files that is not whole', (w) => { w.pr.changed_files = 2; }, 'files'],
    ['a review of a stranger over a version that was approved before', () => {}, 'person', approved(A, { user: { login: 'stranger', type: 'User' }, author_association: 'MEMBER' })],
    ['a review by somebody who is no reviewer', (w) => { w.config.trust = { ...w.config.trust, actors: ['boss', 'ann'], roles: { reviewers: ['boss'] } }; }, 'person', approved(A, { user: { login: 'ann', type: 'User' } })],
    ['a wish of a stranger', () => {}, 'person', wish(A, 7, { user: { login: 'stranger', type: 'User' } })],
    ['a wish not written through our app', () => {}, 'person', wish(A, 7, { performed_via_github_app: null })],
    ['a wish for a change nobody has checked', (w) => { w.comments = []; }, 'review', wish(A)],
  ]) test(name, async () => { const w = world(); change(w); await stays(w, reason, comment); });

  test('a file by which Cloudflare picks its tools before our check, in any folder and case', async () => {
    for (const file of TOOL_FILES) for (const path of [file, `app/${file.toUpperCase()}`]) { const w = world(); w.files[0].filename = path; await stays(w, 'tools'); }
  });
  test('the list of these files is the one the check before the deploy has', () => {
    const list = /const TOOL_VERSION_FILES = \[([^\]]+)\]/.exec(readFileSync(new URL('../../security/internal-guard.mjs', import.meta.url), 'utf8'))[1];
    assert.deepEqual([...TOOL_FILES], [...[...list.matchAll(/'([^']+)'/g)].map((m) => m[1]), 'package.json']); // the guard reads package.json by itself (checkPackage)
  });
  test('GitHub that does not answer is a "no", whatever it was asked', async () => {
    for (const part of ['/pulls/', '/compare/', '/check-runs', '/status?', '/comments?']) { const w = world(); w.refuse = (m, p) => (p.includes(part) ? 500 : 0); const r = await go(w); assert.doesNotMatch(r.output, /result=(?:wish|checked)/, part); assert.deepEqual(w.writes, [], part); }
  });
  test('every condition was needed at least once here', () => assert.deepEqual([...REASONS].sort(), ['branch', 'comments', 'counted', 'files', 'fork', 'fresh', 'here', 'once', 'open', 'person', 'protected', 'read', 'review', 'tests', 'tools', 'version'].sort()));
});

describe('T259 (#1584)', () => {
  test('one file less than the cap goes there', async () => { const w = world(); w.files = Array.from({ length: 299 }, (_, i) => ({ filename: `src/${i}.mjs` })); w.pr.changed_files = 299; await go(w); assert.equal(w.refs[REF], A); });
  test('a mark counts only from the robot of the project: a pasted one does not keep a version out', async () => {
    const body = placeMark({ number: 7, sha: A, url: URL_OK });
    for (const user of [{ login: 'stranger', type: 'User' }, { login: BOT.login, type: 'User' }, { login: 'other[bot]', type: 'Bot' }, null]) { const w = world(); w.comments.push({ id: 9, user, body }); await go(w); assert.equal(w.refs[REF], A, JSON.stringify(user)); }
    const w = world(); w.comments.push({ id: 9, user: BOT, body }); await stays(w, 'once');
  });
  test('the build of the trial itself, running or failed, does not count; the same check of another app does', async () => {
    const build = { name: 'Builds: stock-zkouska', app: { slug: 'cloudflare-app' } };
    for (const s of [{ status: 'in_progress' }, { status: 'completed', conclusion: 'failure' }]) {
      const w = world(); w.build = { app: 'cloudflare-app', before: 'Builds: ' }; w.checks.push({ ...build, ...s }); await go(w, wish(A)); assert.equal(w.refs[REF], A);
      const other = world(); other.build = w.build; other.checks.push({ ...build, ...s, app: { slug: 'stranger' } }); await stays(other, 'tests');
      const unknown = world(); unknown.checks.push({ ...build, ...s }); await stays(unknown, 'tests');
      const named = world(); named.build = w.build; named.checks.push({ ...build, ...s, name: 'Builds: shop-zkouska' }); await stays(named, 'tests');
    }
  });
  test('in front of the queue: only somebody whose word counts goes on', async () => {
    const goes = async (c, o) => { const r = await whoIs(c, o); assert.equal(r.code, 0); return r.output; }, stranger = { user: { login: 'stranger', type: 'User' }, author_association: 'MEMBER' };
    assert.equal(await goes(approved(A)), 'proceed=true\n'); assert.equal(await goes(wish(A)), 'proceed=true\n');
    for (const c of [approved(A, stranger), wish(A, 7, stranger), wish(A, 7, { performed_via_github_app: null }), wish(A, 8), approved(A, { body: '## REVIEW — approved' }), approved(A, { user: { login: 'boss', type: 'Bot' } })]) assert.equal(await goes(c), 'proceed=false\n', JSON.stringify(c));
    const config = world().config; config.trust = { ...config.trust, actors: ['boss', 'ann'], roles: { reviewers: ['ann'], approvers: ['boss'] } };
    assert.equal(await goes(approved(A), { config }), 'proceed=false\n'); assert.equal(await goes(wish(A), { config }), 'proceed=true\n'); assert.equal(await goes(approved(A, { user: { login: 'ann', type: 'User' } }), { config }), 'proceed=true\n');
  });
  test('in front of the queue: what cannot be read or is switched off opens nothing, and the log names nobody', async () => {
    assert.deepEqual(await whoIs(approved(A), { trials: null }), { code: 0, said: say('cs')('trialOff'), output: '' }); assert.equal((await whoIs(null, { event: 'x' })).output, 'proceed=false\n');
    assert.equal(await who({ env: { TEAMWAIN_PROJECT_ROOT: copyProject(), GITHUB_REPOSITORY: REPO }, out: () => {}, load: () => world().config, trials: true }), 2);
    assert.doesNotMatch((await whoIs(approved(A, { user: { login: 'secret-name', type: 'User' } }))).said, /secret-name/);
  });
  test('the mark says what to do when the version does not change, in every language of the project', async () => { for (const language of ['cs', 'en', 'de']) { const w = world(); w.refs[REF] = A; w.config.project.language = language; await markIt(w); assert.match(w.comments.at(-1).body, /\b15\b[^\n]*Cloudflare/); } });
});

describe('no false "it is there"', () => {
  test('somebody moved the branch meanwhile', async () => { const w = world(); w.lies = B; const r = await go(w); assert.equal(r.code, 1); await markIt(w); assert.ok(!w.comments.some((c) => c.user === BOT)); });
  test('GitHub refuses the move or the reading of the branch', async () => {
    for (const no of [(m) => (m === 'PATCH' ? 403 : 0), (m, p) => (p.startsWith('/git/ref/') ? 500 : 0)]) { const w = world(); w.refuse = no; const r = await go(w); assert.equal(r.code, 1); assert.equal(w.refs[REF], OLD); w.refuse = null; await markIt(w); assert.ok(!w.comments.some((c) => c.user === BOT), 'the second job finds the old version there'); }
  });
  test('T259: the branch moved, but it could not be read right after, or the answer was lost: the second job knows the version and writes the mark', async () => {
    for (const lost of ['read', 'move']) {
      const w = world(), raw = w.client.raw; let moved = false;
      w.client.raw = async (method, path, body) => { const r = await raw(method, path, body); if (method === 'PATCH') { moved = true; return lost === 'move' ? { status: 502, ok: false, data: {} } : r; } return moved && lost === 'read' ? { status: 502, ok: false, data: {} } : r; };
      const call = w.client.call; w.client.call = async (...a) => { const r = await w.client.raw(...a); if (!r.ok) throw Object.assign(new Error('x'), { status: r.status }); return r.data; };
      const r = await go(w); assert.equal(r.code, 1, lost); assert.equal(r.output, `issue=7\nsha=${A}\nresult=checked\n`, lost); assert.equal(w.refs[REF], A); Object.assign(w.client, { raw, call });
      assert.equal((await markIt(w)).code, 0); assert.ok(w.comments.at(-1).body.startsWith(placeMark({ number: 7, sha: A, url: URL_OK })), lost);
    }
  });
  test('T259: the new mark cannot be written: the run fails, the old mark stays the newest and the branch holds another version (the page then gives no link)', async () => {
    const w = world(); w.comments.push({ id: 9, user: BOT, body: placeMark({ number: 7, sha: OLD, url: URL_OK }) }); await go(w); w.refuse = (m) => (m === 'POST' ? 502 : 0);
    assert.equal((await markIt(w)).code, 1); assert.ok(w.comments.at(-1).body.includes(OLD)); assert.equal(w.refs[REF], A);
  });
});

describe('when it does nothing at all', () => {
  test('a project without a place for trials', async () => { for (const office of [undefined, {}, { trial: false }, { trial: 'yes' }]) { const w = world(); w.config.office = office && { ...office, trialUrl: URL_OK }; const r = await go(w); assert.equal(r.code, 0); assert.match(r.said, /office\.trial is off/); assert.deepEqual(w.writes, []); } });
  test('another repository than the settings name', async () => { const w = world(); w.config.project.repo = 'acme/other'; assert.equal((await go(w)).code, 2); assert.deepEqual(w.writes, []); });
  test('another event, an ordinary comment, a bot, an issue, a mark for another change', async () => {
    const w = world(); w.name = 'pull_request_target'; assert.match((await go(w)).said, /nothing to do/);
    const is = (comment, issue = { number: 7, pull_request: {} }, action = 'created') => askedFor({ action, issue, comment });
    assert.equal(is(approved(A, { body: 'Nice' })), null); assert.equal(is(approved(A, { user: { login: 'b', type: 'Bot' } })), null);
    assert.equal(is(approved(A), { number: 7 }), null); assert.equal(is(approved(A), undefined, 'edited'), null); assert.equal(is(wish(A, 8)), null); assert.equal(askedFor(null), null);
  });
  test('the log never repeats a text of a person', async () => { const r = await go(world(), wish(A, 7, { user: { login: 'secret-name', type: 'User' } })); assert.doesNotMatch(r.said, /secret-name|Put it there/); });
});

describe('the tests finished after the review', () => {
  const back = (w) => { w.comments.push({ id: 9, user: BOT, body: placeMark({ number: 7, sha: A, url: URL_OK }) }); return w; };
  test('the version goes there too, and only once', async () => {
    const w = tested(world()); assert.match((await go(w)).output, /^issue=7\nsha=a{40}\nresult=checked\n$/); assert.equal(w.refs[REF], A);
    await markIt(w); w.refs[REF] = B; w.writes.length = 0; await stays(w, 'once'); assert.equal(w.refs[REF], B, 'the tests started again do not bring it back over a newer one');
    w.name = 'issue_comment'; w.event = null; await go(w, wish(A)); assert.equal(w.refs[REF], A, 'a person may ask for it again');
  });
  test('without a review, with a red check, too late, or too many comments to know: not at all', async () => {
    const no = async (change, reason) => { const w = tested(world()); change(w); await stays(w, reason); };
    await no((w) => { w.comments = []; }, 'review'); await no((w) => { w.checks.push({ name: 'x', status: 'completed', conclusion: 'failure' }); }, 'tests'); await no((w) => { w.now += 3_600_000; }, 'fresh');
    await no((w) => { w.comments = Array.from({ length: 100 }, () => approved(A)); }, 'comments'); await stays(back(tested(world())), 'once');
  });
  test('a failed run, a run of a fork, an old version, two changes of one version: nothing to do', async () => {
    for (const w of [tested(world(), { conclusion: 'failure' }), tested(world(), { head_repository: { full_name: 'stranger/stock' } }), tested(world(), { head_repository: null }), Object.assign(tested(world()), { pulls: [] })]) { assert.match((await go(w)).said, /nothing to do/); assert.deepEqual(w.writes, []); }
    const two = tested(world()); two.pulls = [two.pr, { ...two.pr, number: 8 }]; assert.match((await go(two)).said, /nothing to do/);
    const moved = tested(world()); moved.pulls = [{ ...moved.pr, head: { ...moved.pr.head, sha: B } }]; assert.match((await go(moved)).said, /nothing to do/);
  });
});

describe('the mark under the change', () => {
  const marks = (w) => w.comments.filter((c) => c.user === BOT);
  test('says what the branch holds, read again, with the address of the trial', async () => {
    const w = world(); await go(w); w.writes.length = 0; assert.equal((await markIt(w)).code, 0);
    assert.equal(marks(w).length, 1); assert.ok(marks(w)[0].body.startsWith(`<!-- teamwain-trial-place v1 pr=7 sha=${A} url=${URL_OK} -->\n`)); assert.ok(marks(w)[0].body.split('\n')[1].includes(URL_OK)); assert.deepEqual(w.writes.map((x) => x.slice(0, 2)), [['POST', '/issues/7/comments']]);
  });
  test('another version is there by now, or the branch cannot be read: no mark', async () => {
    const w = world(); w.refs[REF] = B; assert.equal((await markIt(w)).code, 0); delete w.refs[REF]; assert.equal((await markIt(w)).code, 0); w.refuse = (m, p) => (p.startsWith('/git/ref/') ? 500 : 0); assert.equal((await markIt(w)).code, 1); assert.deepEqual(marks(w), []);
  });
  test('the review and the tests at the same minute write one mark; a wish writes its own', async () => {
    const w = world(); w.refs[REF] = A; await markIt(w); await markIt(w); assert.equal(marks(w).length, 1); await markIt(w, { by: 'wish' }); assert.equal(marks(w).length, 2);
  });
  test('what the first job did not say, or an address that is not a trial: a wrong wiring', async () => {
    const w = world(); w.refs[REF] = A; assert.equal((await markIt(w, { sha: '' })).code, 2); assert.equal((await markIt(w, { number: '7/x' })).code, 2);
    for (const url of [undefined, 'https://stock.acme.workers.dev', 'https://stock-zkouska.acme.workers.dev.evil.example', 'http://stock-zkouska.acme.workers.dev', 'https://a-zkouska.b.workers.dev/ -->']) { w.config.office.trialUrl = url; assert.equal((await markIt(w)).code, 2); assert.equal((await go(w)).code, 2); }
    assert.deepEqual(w.writes, []); assert.match(URL_OK, PLACE_URL);
  });
  test('in the language of the project; one that is not set is Czech', async () => {
    for (const [language, word] of [[undefined, 'na zkoušku'], ['cs', 'na zkoušku'], ['en', 'to the trial'], ['de', 'zum Test'], ['fr', 'to the trial']]) { const w = world(); w.refs[REF] = A; w.config.project.language = language; await markIt(w); assert.ok(marks(w)[0].body.includes(word), String(language)); }
  });
});

describe('making trials is switched off', () => {
  test('both jobs say the sentence of the command, ask GitHub for nothing and end green, also when the project wants trials', async () => {
    assert.equal(TRIALS_ON, false); const w = world(); w.client = { raw: () => assert.fail('GitHub was asked'), call: () => assert.fail('GitHub was asked') };
    for (const r of [await go(w, wish(A), { trials: undefined }), await go(tested(w), undefined, { trials: undefined }), await markIt(w, { trials: undefined })]) assert.deepEqual([r.code, r.said, r.output ?? ''], [0, say('cs')('trialOff'), '']);
  });
});

describe('T271 (#1619): nothing unread or taken back gets there, and everybody hears why', () => {
  const back = (sha) => approved(sha, { id: 200, body: `## REVIEW — changes requested\n<!-- recenzent:${sha} -->` }), told = (r) => /result=no-(\w+)/.exec(r.output)?.[1] ?? '';
  test('a review taken back behind the first page: neither the review nor the wish of a person moves the branch, and the reason is the true one', async () => {
    for (const comment of [approved(A), wish(A)]) { const w = world(); w.comments = [approved(A), ...Array.from({ length: 99 }, (_, i) => approved(A, { id: 10 + i, body: 'x' }))]; assert.equal(told(await stays(w, 'comments', comment)), 'big'); assert.equal(w.refs[REF], OLD); }
    const w = world(); w.comments = [approved(A), ...Array.from({ length: 98 }, (_, i) => approved(A, { id: 10 + i, body: 'x' }))]; await go(w, wish(A)); assert.equal(w.refs[REF], A, 'one less is a whole list');
  });
  test('taken back, red or replaced between the first look and the move: the branch stays, whoever asked', async () => {
    for (const [reason, sentence, change] of [
      ['review', 'review', (w) => { w.comments.push(back(A)); }], ['tests', 'tests', (w) => { w.checks.push({ name: 'x', status: 'completed', conclusion: 'failure' }); }], ['version', 'moved', (w) => { w.pr.head.sha = B; }],
    ]) for (const start of [(w) => [w, wish(A)], (w) => [w, approved(A)], (w) => [tested(w)]]) {
      const [w, comment] = start(world()), { raw } = w.client; let done = false; // the branch is read only after the first look
      w.client.raw = async (method, path, body) => { const r = await raw(method, path, body); if (!done && path.startsWith('/git/ref/')) { done = true; change(w); } return r; };
      assert.equal(told(await stays(w, reason, comment)), sentence); assert.equal(done, true); assert.equal(w.refs[REF], OLD);
    }
  });
  test('every file by which Cloudflare picks its tools: also when it is only moved away; a protected path is refused before', async () => {
    assert.ok(TOOL_FILES.includes('package.json'));
    for (const file of TOOL_FILES) for (const f of [{ filename: file }, { filename: `apps/x/${file}` }, { filename: 'src/x.mjs', previous_filename: file }]) { const w = world(); w.files = [f]; assert.equal(told(await stays(w, 'tools', wish(A))), 'settings', JSON.stringify(f)); }
    for (const file of ['src/package.json.mjs', 'src/npmrc.mjs']) { const w = world(); w.files[0].filename = file; await go(w); assert.equal(w.refs[REF], A, file); }
    const w = world(); w.files[0].filename = '.github/.npmrc'; await stays(w, 'protected');
  });
  test('a person who asked hears every reason, a stranger none', async () => {
    const cases = { tests: (w) => { w.checks[0].status = 'in_progress'; }, review: (w) => { w.comments = []; }, moved: (w) => { w.now += 3_600_000; }, settings: (w) => { w.files[0].filename = '.github/x'; }, big: (w) => { w.pr.changed_files = 2; }, fork: (w) => { w.pr.head.repo = { full_name: 'stranger/stock' }; }, other: (w) => { w.pr.base.ref = 'next'; }, read: (w) => { w.refuse = (m, p) => (p.includes('/status?') ? 500 : 0); } };
    assert.deepEqual(Object.keys(cases).sort(), Object.keys(REFUSALS).sort());
    for (const [sentence, change] of Object.entries(cases)) { const w = world(); change(w); const r = await go(w, wish(A)); assert.ok(r.output.endsWith(`result=no-${sentence}-wish\n`), r.output); assert.deepEqual(w.writes, []); }
    assert.equal((await go(world(), wish(A, 7, { user: { login: 'stranger', type: 'User' } }))).output, '');
    const down = world(); down.refuse = (m, p) => (p.startsWith('/git/ref/') ? 500 : 0); const r = await go(down, wish(A)); assert.deepEqual([r.code, told(r)], [1, 'read']);
  });
  test('nobody asked: quiet while it may still change by itself, else said once', async () => {
    const says = async (change, w = world()) => { change(w); return told(await go(w)); }, red = (w) => { w.checks.push({ name: 'x', status: 'completed', conclusion: 'failure' }); }, workflow = (w) => { w.files[0].filename = '.github/x'; };
    assert.equal(await says((w) => { w.checks[0].status = 'in_progress'; }), '', 'the end of the tests starts it again'); assert.equal(await says(red), 'tests'); assert.equal(await says((w) => { w.now += 3_600_000; }), '');
    assert.equal(await says((w) => { w.comments = []; }, tested(world())), '', 'the review comes later'); assert.equal(await says((w) => { w.comments = []; workflow(w); }, tested(world())), ''); assert.equal(await says(workflow, tested(world())), 'settings');
    const before = (user) => (w) => { workflow(w); w.comments.push({ id: 9, user, body: `${refusalMark({ number: 7, sha: A, why: 'settings' })}\nx` }); };
    assert.equal(await says(before(BOT)), ''); assert.equal(await says(before({ login: 'stranger', type: 'User' })), 'settings', 'a pasted one silences nothing');
  });
  test('the second job writes the reason under the change, one plain sentence, and moves nothing', async () => {
    for (const [why, texts] of Object.entries(REFUSALS)) for (const [i, language] of ['cs', 'en', 'de'].entries()) {
      const w = world(); w.config.project.language = language; assert.equal((await markIt(w, { by: `no-${why}` })).code, 0); assert.deepEqual(w.writes, [['POST', '/issues/7/comments', { body: `<!-- teamwain-trial-no v1 pr=7 sha=${A} why=${why} -->\n${texts[i]}` }]]); assert.equal(texts.length, 3); assert.doesNotMatch(texts[i], /[<>`{}]/);
    }
    for (const by of ['no-', 'no-x', 'no-constructor', 'no-big-', 'no-wish']) { const w = world(); assert.equal((await markIt(w, { by })).code, 2); assert.deepEqual(w.writes, []); }
    const w = world(); assert.equal((await markIt(w, { by: 'wish' })).code, 0); assert.ok(w.comments.at(-1).body.startsWith(refusalMark({ number: 7, sha: A, why: 'read' })), 'asked for, and the branch holds another version'); assert.equal(w.refs[REF], OLD);
  });
  test('the same "no" is written once, also behind the first page and when the review and the tests end together; a person always gets an answer', async () => {
    const noes = (w) => w.comments.filter((c) => c.body.startsWith('<!-- teamwain-trial-no ')).length, filled = (n) => [approved(A), ...Array.from({ length: n - 1 }, (_, i) => approved(A, { id: 10 + i, body: 'x' }))];
    for (const n of [100, 199, 250]) { const w = world(); w.comments = filled(n); for (let i = 0; i < 4; i += 1) { const r = await go(w); assert.equal(told(r), 'big'); await markIt(w, { by: 'no-big' }); } assert.equal(noes(w), 1, String(n)); for (const more of [2, 3]) { await markIt(w, { by: 'no-big-wish' }); assert.equal(noes(w), more); } }
    const w = world(); w.files[0].filename = '.github/x'; const both = [await go(w), await go(tested(w))]; assert.deepEqual(both.map(told), ['settings', 'settings'], 'both looked before either wrote'); for (const r of both) await markIt(w, { by: /result=(.+)/.exec(r.output)[1] }); assert.equal(noes(w), 1);
    await markIt(w, { by: 'no-tests' }); assert.equal(noes(w), 2, 'another reason is news'); await markIt(w, { by: 'no-tests', sha: B }); assert.equal(noes(w), 3, 'another version too');
    const down = world(); down.refuse = (m) => (m === 'GET' ? 500 : 0); assert.equal((await markIt(down, { by: 'no-big' })).code, 1); assert.equal(noes(down), 0, 'what cannot be read is not written blindly');
  });
  test('a version that was in the trial is not told that it may not go there, unless a person asks', async () => {
    const there = () => { const w = world(); w.comments.push({ id: 9, user: BOT, body: placeMark({ number: 7, sha: A, url: URL_OK }) }); return w; };
    const cases = { full: (w) => { w.comments.push(...Array.from({ length: 98 }, (_, i) => approved(A, { id: 10 + i, body: 'x' }))); }, status: (w) => { w.refuse = (m, p) => (p.includes('/status?') ? 500 : 0); } };
    for (const [name, change] of Object.entries(cases)) for (const start of [(w) => w, tested]) { const w = start(there()); change(w); assert.equal(told(await go(w)), '', name); }
    const w = there(); cases.full(w); assert.equal(told(await go(w, wish(A))), 'big'); const n = w.comments.length; await markIt(w, { by: 'no-read' }); assert.equal(w.comments.length, n, 'the first job could not read the comments, the second one can'); await markIt(w, { by: 'no-read-wish' }); assert.equal(w.comments.length, n + 1);
  });
  test('a team: the review of the author of the task does not count, and authors that could not be asked for are no "all right"', async () => {
    const team = (author) => { const w = world(); w.config.trust = { ...w.config.trust, actors: ['boss', 'ann'] }; w.pr.body = 'Refs #3'; w.issues = { 3: author }; w.comments = [approved(A, { body: `## REVIEW — OK\n<!-- chat-ok:${A} -->` })]; return w; };
    const ok = team('ann'); await go(ok); assert.equal(ok.refs[REF], A); await stays(team('boss'), 'review'); await stays(team(undefined), 'review');
    for (const plain of [false, true]) { const w = team('ann'); let asked = 0; if (plain) w.comments = [approved(A)]; w.refuse = (m, p) => (p === '/pulls/7' && (asked += 1) === 1 ? 500 : 0); await stays(w, 'read'); assert.ok(asked > 1, 'the change itself was read later'); }
  });
  test('the tests end after the review and the comments are a full page or cannot be read: said, not taken for "the review comes later"', async () => {
    const full = tested(world()); full.comments.push(...Array.from({ length: 99 }, (_, i) => approved(A, { id: 10 + i, body: 'x' }))); const r = await stays(full, 'comments'); assert.equal(told(r), 'big');
    for (let i = 0; i < 2; i += 1) await markIt(full, { by: 'no-big' }); assert.equal(full.comments.filter((c) => c.body.startsWith(refusalMark({ number: 7, sha: A, why: 'big' }))).length, 1);
    const down = tested(world()); down.refuse = (m, p) => (p.includes('/comments?') ? 500 : 0); assert.equal(told(await stays(down, 'read')), 'read');
  });
  test('a team: the task from Refs could not be read = try again, not "no valid review"; a task that is not there stays a "no"', async () => {
    const team = (status) => { const w = world(); w.config.trust = { ...w.config.trust, actors: ['boss', 'ann'] }; w.pr.body = 'Refs #3'; w.issues = { 3: 'ann' }; w.comments = [approved(A, { body: `## REVIEW — OK\n<!-- chat-ok:${A} -->` })]; w.refuse = (m, p) => (p === '/issues/3' ? status : 0); return w; };
    for (const status of [500, 502, 403]) assert.equal(told(await stays(team(status), 'read', wish(A))), 'read', String(status)); for (const status of [404, 410]) assert.equal(told(await stays(team(status), 'review', wish(A))), 'review', String(status));
  });
  test('a wish that got there and was replaced before its mark hears that a newer one came; one that never got there hears "try again"', async () => {
    const by = (r) => r.output.trim().split('result=').pop(), last = (w, why) => assert.ok(w.comments.at(-1).body.startsWith(refusalMark({ number: 7, sha: A, why })), w.comments.at(-1).body);
    const w = world(), r = await go(w, wish(A)); assert.equal(w.refs[REF], A); w.refs[REF] = B; assert.equal((await markIt(w, { by: by(r) })).code, 0); last(w, 'moved');
    const gone = world(), g = await go(gone, wish(A)); delete gone.refs[REF]; await markIt(gone, { by: by(g) }); last(gone, 'read');
    const no = world(); no.refuse = (m) => (m === 'PATCH' ? 403 : 0); const n = await go(no, wish(A)); assert.equal(n.code, 1); no.refuse = null; await markIt(no, { by: by(n) }); last(no, 'read');
    const there = world(), t = await go(there, wish(A)); for (let i = 0; i < 2; i += 1) await markIt(there, { by: by(t) }); assert.equal(there.comments.filter((c) => c.body.startsWith(placeMark({ number: 7, sha: A, url: URL_OK }))).length, 2, 'a wish always gets its own mark');
  });
  test('more comments than the second job reads: an error, and nothing is written blindly', async () => {
    const w = world(); w.comments = Array.from({ length: 3000 }, (_, i) => approved(A, { id: 10 + i, body: 'x' })); assert.equal((await markIt(w, { by: 'no-big' })).code, 1); assert.deepEqual(w.writes, []);
    w.comments.pop(); assert.equal((await markIt(w, { by: 'no-big' })).code, 0); assert.equal(w.writes.length, 1, 'one less is still read whole');
  });
  test('finished tests: the same version in a change for another branch is not counted', async () => {
    const other = (w) => ({ ...w.pr, number: 8, base: { ...w.pr.base, ref: 'next' } }), w = tested(world()); w.pulls = [other(w), w.pr]; assert.match((await go(w)).output, /^issue=7\n/); assert.equal(w.refs[REF], A);
    const only = tested(world()); only.pulls = [other(only)]; const r = await go(only); assert.match(r.said, /nothing to do/); assert.equal(r.output, '');
  });
  test('tests that still run keep only their own sentence back', async () => {
    const w = world(); w.checks[0].status = 'in_progress'; w.files[0].filename = '.github/x'; assert.equal(told(await go(w)), 'settings');
  });
});
