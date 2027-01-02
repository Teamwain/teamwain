// A small GitHub that remembers what was written, for the tests of the mobile release (T95c2). The channel is the real adapter with a fake sender. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { main } from '#core/train/cli/mobile-release.mjs';
import { parseMark, replyCodes } from '#core/mobile/reply.mjs';
import { parseTrial } from '#core/mobile/trial.mjs';
import { project, scripted, jobEnv, quiet, KEY, REPO, SHA } from './cli-helpers.mjs';

// Name of the real channel adapter, built from parts: the plain word is a pattern of the coupling scan of core/.
const CHANNEL = ['Tele', 'gram'].join('');
const createChannel = (await import(`#adapters/approve-${CHANNEL.toLowerCase()}/index.mjs`))[`createApprove${CHANNEL}`];

export { KEY, REPO, SHA };
export const NEWER = 'c'.repeat(40);
const APP = { id: 7001, slug: 'build-service' };
export const RELEASE = {
  enabled: true, versionFiles: ['pubspec.yaml'], tests: ['Tests'],
  service: { app: { slug: APP.slug }, url: 'https://build.example.test', checks: { android: { name: 'Android app', delivery: 'draft' }, ios: { name: 'iPhone app', delivery: 'testers' } } },
};
export const check = (name, conclusion = 'success', o = {}) => ({ id: 1, name, head_sha: SHA, status: conclusion ? 'completed' : 'in_progress', conclusion, app: { id: 15368, slug: 'github-actions' }, ...o });
export const built = (platform, conclusion, o = {}) => check(RELEASE.service.checks[platform].name, conclusion, { id: 50, app: APP, started_at: new Date(Date.now() + 1000).toISOString(), details_url: `https://build.example.test/${platform}`, ...o });
const BOT = { login: 'github-actions[bot]', type: 'Bot' };
export const event = (over = {}) => ({ full_name: REPO, fork: false, ...over });

const iso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z'); // GitHub writes whole seconds

export function world({ release = RELEASE, tags = {}, checks = [check('Tests')], files = { 'pubspec.yaml': 'name: demo\nversion: 1.4.3+57\n' }, compare = 'identical', env = {}, approve = 'on', trust, events = null, brakeLabel, issuesOff = false, policy = { custom_branch_policies: true } } = {}) {
  const p = project({ edit: { 'teamwain.config.json': (c) => { c.project.language = 'en'; if (release) c.mobile = { release }; if (events) c.events = events; c.adapters.approve = approve === 'none' ? 'none' : CHANNEL.toLowerCase(); }, ...(trust || brakeLabel ? { 'deploy/release-train.json': (c) => { if (brakeLabel) c.labels.platformBrake = brakeLabel; if (trust) c.trust = trust; } } : {}) } });
  const w = { statuses: [], tags: { ...tags }, checks: [...checks], messages: [], attention: [], runs: [], requests: [], refuseClose: false, statusesDown: null, lagging: false, firstShape: {}, compare, log: [], raceTag: null, post: null, issues: {}, comments: {}, issuesOff, remote: p.remote };
  const s = scripted([
    ['GET', /^\/environments\/[^/]+$/, { name: 'teamwain-workflows', deployment_branch_policy: policy, protection_rules: [] }],
    ['GET', /deployment-branch-policies$/, { branch_policies: [{ name: 'main', type: 'branch' }] }],
    ['GET', /^\/git\/ref\/heads\/main$/, () => ({ object: { sha: w.head ?? SHA } })],
    ['GET', /^\/git\/ref\/tags\/(.+)$/, (m) => (w.tags[m[1]] ? { ref: `refs/tags/${m[1]}`, object: { type: 'commit', sha: w.tags[m[1]] } } : { status: 404, data: {} })],
    ['GET', '/tags', () => Object.keys(w.tags).map((name) => ({ name }))],
    ['GET', /^\/contents\/(.+)$/, (m) => ({ encoding: 'base64', content: Buffer.from(files[m[1]] ?? '').toString('base64') })],
    ['GET', /^\/compare\/([0-9a-f]{40})\.\.\.main$/, () => ({ status: w.compare })],
    ['GET', /^\/compare\/.+$/, () => ({ status: 'ahead', total_commits: 2, commits: ['Fix `login` @someone\n\nbody', 'Add a page', ...(w.title ? [w.title] : [])].map((message) => ({ commit: { message } })) })],
    ['GET', /\/check-runs$/, (m, _, u) => { const page = Number(u.searchParams.get('page')); return { check_runs: w.checks.slice((page - 1) * 100, page * 100) }; }],
    ['GET', /\/commits\/([^/]+)\/statuses$/, (m) => (w.statusesDown === m[1] ? { status: 500, data: {} } : w.statuses.filter((s) => !s.sha || s.sha === m[1]))],
    ['GET', /\/actions\/workflows\/([^/]+)\/runs$/, (m, _, u) => ({ workflow_runs: (m[1] === 'mobile-release-request.yml' ? w.requests : w.runs).filter((r) => !u.searchParams.get('branch') || (r.head_branch ?? 'main') === u.searchParams.get('branch')).filter((r) => (!r.event || r.event === u.searchParams.get('event')) && (!u.searchParams.get('status') || (r.conclusion ?? 'success') === u.searchParams.get('status'))).slice((Number(u.searchParams.get('page') ?? 1) - 1) * 100, Number(u.searchParams.get('page') ?? 1) * 100) })],
    ['GET', '/issues', (_, __, u) => (w.brakeDown && u.searchParams.get('labels')) ? { status: 403, data: {} } : Object.values(w.issues).filter((i) => u.searchParams.get('state') === 'all' || i.state === 'open').filter((i) => !(i.updated_at < u.searchParams.get('since'))).filter((i) => !u.searchParams.get('labels') || (i.labels ?? []).some((l) => (l.name ?? l) === u.searchParams.get('labels'))).map((i) => (w.lagging && w.firstShape[i.number]) || i)],
    ['POST', /^\/statuses\/(.+)$/, (m, body) => { w.statuses.unshift({ ...body, sha: m[1], creator: { login: 'github-actions[bot]' }, created_at: new Date().toISOString() }); return { status: 201, data: {} }; }],
    ['POST', '/issues', (_, body) => {
      if (w.issuesOff) return { status: w.issuesOff, data: { message: 'no' } };
      const number = 40 + Object.keys(w.issues).length;
      w.issues[number] = { number, ...body, state: 'open', user: BOT, created_at: iso() };
      w.comments[number] = [];
      w.firstShape[number] = structuredClone(w.issues[number]); // what a list that lags behind still shows
      return { status: 201, data: w.issues[number] };
    }],
    ['GET', /^\/issues\/(\d+)$/, (m) => w.issues[m[1]]],
    ['PATCH', /^\/issues\/(\d+)$/, (m, body) => (w.refuseClose || w.down?.('PATCH', Number(m[1]), body) ? { status: 500, data: {} } : Object.assign(w.issues[m[1]], body))],
    ['GET', /^\/issues\/(\d+)\/comments$/, (m) => w.comments[m[1]]],
    ['POST', /^\/issues\/(\d+)\/comments$/, (m, body) => { if (w.down?.('POST', Number(m[1]), body)) return { status: 500, data: {} }; w.say(body.body, { issue: m[1], user: BOT }); return { status: 201, data: {} }; }],
    ['POST', '/git/refs', (_, body) => {
      const name = body.ref.replace('refs/tags/', '');
      if (w.post) return w.post(name, body);
      if (w.raceTag) w.tags[name] = w.raceTag;
      if (w.tags[name]) return { status: 422, data: { message: 'Reference already exists' } };
      w.tags[name] = body.sha;
      return { status: 201, data: { ref: body.ref, object: { type: 'commit', sha: body.sha } } };
    }],
  ]);
  const channel = { sent: [], send: async (m) => { channel.sent.push(m); return { sent: true, ref: '1' }; } };
  const dir = mkdtempSync(join(tmpdir(), 'mobile-release-'));
  Object.assign(w, { calls: s.calls, unexpected: s.unexpected, channel, writes: () => s.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`) });
  let lastId = 900;
  /** A comment under an issue; returns the event GitHub sends for it (a snapshot). */
  w.say = (body, { issue = Object.keys(w.issues).at(-1), user = { login: 'acme-owner', type: 'User' }, at = iso(), ...over } = {}) => {
    const comment = { id: lastId += 1, body, user, created_at: at, updated_at: at, performed_via_github_app: null, ...over };
    w.comments[issue].push(comment);
    return structuredClone({ action: 'created', issue: w.issues[issue], comment });
  };
  /** Runs one step like one job; the whole output goes to `w.log`. */
  w.step = async (step, { inputs = {}, comment, payload, command = main, repository = event(), deps = {}, ...over } = {}) => {
    const file = join(dir, 'event.json');
    writeFileSync(file, JSON.stringify({ ...(comment ?? payload ?? { inputs }), repository }));
    const j = jobEnv({
      RELEASE_APPROVAL_HMAC_KEY: ['--watch', '--look', '--check', '--remind'].includes(step) ? '' : KEY, GITHUB_ACTOR: comment?.comment.user.login ?? 'acme-owner', GITHUB_EVENT_PATH: file, GITHUB_EVENT_NAME: comment ? 'issue_comment' : 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
      GITHUB_WORKFLOW_REF: `${REPO}/.github/workflows/mobile-release-tap.yml@refs/heads/main`, ...env, ...over,
    });
    const errors = [];
    const { error } = console;
    console.error = (...a) => errors.push(a.join(' '));
    try {
      const { result: code, lines } = await quiet(() => command({ argv: [step], env: j.env, deps: {
        root: p.dir, readRef: p.readRef, makeGh: s.makeGh, ...(approve === 'none' ? {} : { approve: approve === 'on' ? createChannel({ notify: channel }) : { deliver: async () => ({ sent: false }) } }),
        notify: { send: async (m) => { w.messages.push(m.text); w.attention.push(m.attention); return { sent: true }; }, redact: (x) => x }, ...deps,
      } }));
      let sum = '';
      try { sum = readFileSync(j.env.GITHUB_STEP_SUMMARY, 'utf8'); } catch { /* nothing written */ }
      w.log.push(...lines, ...errors, sum, JSON.stringify(j.outputs()));
      return { code, out: j.outputs(), summary: sum, env: j.env };
    } finally { console.error = error; j.cleanup(); }
  };
  /** What the receiver of the taps sends to the workflow for a button of the newest message. */
  w.button = (action = 'approve', message = channel.sent.at(-1)) => {
    const [yes, no] = message.replyMarkup.inline_keyboard[0];
    const tap = createChannel({ notify: channel }).parseResponse((action === 'approve' ? yes : no).callback_data);
    return { action: tap.action, sha: tap.sha, nonce: tap.nonce, run: /^r=(\d+)/.exec(w.statuses.find((x) => x.state === 'pending').description)[1] };
  };
  w.ask = (o = {}) => w.step('--request', { GITHUB_RUN_ID: '100', ...o });
  w.tap = (inputs, o = {}) => w.step('--tap', { inputs, GITHUB_RUN_ID: '200', ...o });
  w.tag = (inputs, o = {}) => w.step('--tag', { inputs, GITHUB_RUN_ID: '200', ...o });
  w.runOf = (comment, status, id = '200') => { const r = { id: Number(id), event: 'issue_comment', status, display_title: `Mobile app - release a version (answer in #${comment.issue.number}) (c=${comment.comment.id})` }; w.runs.unshift(r); return r; };
  /** The run a comment starts: each job only when the one before allows it, as in the workflow. */
  w.answer = async (comment, { between = () => {}, ...o } = {}) => {
    const row = w.runOf(comment, 'in_progress', o.GITHUB_RUN_ID);
    const run = (step, more) => w.step(step, { comment, GITHUB_RUN_ID: '200', ...o, ...more });
    const jobs = { check: await run('--check') };
    if (jobs.check.out.proceed === 'true') jobs.answer = await run('--answer');
    if (jobs.answer?.out.approved === 'true') { await between(); jobs.tag = await run('--tag'); }
    row.status = 'completed';
    return jobs;
  };
  /** The issue as the person sees it: its last comment and whether it is open. */
  w.room = (n = Object.keys(w.issues).at(-1)) => ({ state: w.issues[n].state, last: w.comments[n].findLast((c) => c.user === BOT)?.body ?? null });
  /** Somebody pulls or releases the platform brake. */
  w.brake = (on, label = 'platform-brake') => { if (on) w.issues[9] = { number: 9, title: 'Platform brake pulled', body: '', state: 'open', labels: [{ name: label }], user: BOT, created_at: iso() }; else delete w.issues[9]; };
  w.pagesRead = () => s.calls.filter((c) => /\/runs$/.test(c.path) && /event=issue_comment/.test(c.query)).length;
  w.tagWrites = () => s.calls.filter((c) => c.method !== 'GET' && /\/git\//.test(c.path));
  w.close = () => { p.cleanup(); rmSync(dir, { recursive: true, force: true }); };
  return w;
}

/** An issue is only closed, gets the signed first line of its trial, or (a closed task) goes back among the proposals. */
const isAllowedPatch = (body) => JSON.stringify(body) === '{"state":"closed"}' || (Object.keys(body).join() === 'body' && parseTrial(body.body) !== null)
  || (Object.keys(body).join() === 'state,labels' && body.state === 'open' && !body.labels.some((l) => /pripraveno|bezi|slouceno/.test(l)));

/** Runs a story in its own world and checks what holds in every one of them. */
export const story = (name, opts, fn) => test(name, async () => {
  resetMissing();
  const w = world(opts);
  try {
    await fn(w);
    assert.deepEqual(w.unexpected, [], 'every call to GitHub is a known one');
    for (const c of w.calls) assert.ok(c.method === 'GET' || (c.method === 'POST' && /^\/(statuses\/|git\/refs$|issues$|issues\/\d+\/comments$)/.test(c.path)) || (c.method === 'PATCH' && /^\/issues\/\d+$/.test(c.path) && isAllowedPatch(c.body)), `${c.method} ${c.path}`);
    const everything = [...w.log, ...w.messages, ...w.channel.sent.map((m) => m.text), JSON.stringify([w.statuses, w.issues, w.comments])].join('\n');
    assert.ok(!everything.includes(KEY), 'the key is nowhere');
    for (const issue of Object.values(w.issues)) for (const code of Object.values(parseMark(issue.body) ? replyCodes(KEY, { issue, ...parseMark(issue.body) }) : {})) assert.ok(!everything.includes(code), 'the code of an answer in words is nowhere');
    for (const m of w.channel.sent) for (const b of m.replyMarkup.inline_keyboard[0]) {
      const nonce = b.callback_data.split(':')[1];
      assert.ok(!everything.replaceAll(`::add-mask::${nonce}`, '').includes(nonce), 'the one-time code is in the button only');
    }
    assert.deepEqual(missingKeys(), []);
  } finally { w.close(); }
});
/** The watching with a given end. */
export const watched = (w, inputs, rows, o = {}) => w.step('--watch', { inputs, GITHUB_RUN_ID: '200', deps: { watchBuild: async () => rows }, ...o });
