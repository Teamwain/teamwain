// T74e (#684): decideAutoMerge, the install switch `updates.autoMerge`, the shape of the workflows and the task.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { decideAutoMerge, releaseProblem, targetTags } from '#core/update/automerge.mjs';
import { run, autoMergeArgs, ghAutoMerge, disableAutoMerge, disableAutoMergeArgs, readReleases, resolveTags, NOT_LOCKED_MARKER, NO_REQUIRED_MARKER, WAITING_MARKER, REFUSED_MARKER, FOREIGN_MARKER, WRONG_SHA_MARKER } from '../update-automerge.mjs';
import { TASKS } from '../run-task.mjs';
import { initIn, read, tmp, tree } from '#core/init/__tests__/helpers.mjs';
import { buildPlan } from '#core/init/plan.mjs';

const ON = { updates: { autoMerge: 'on' } };
const UP = 'teamwain/teamwain/.github/workflows/teamwain-lib-captain.yml';
const SHA = 'a'.repeat(40);
const patch = (from, to, extra = '') => `@@ -3,3 +3,3 @@ jobs:\n   a:\n-    uses: ${UP}@${from}\n+    uses: ${UP}@${to}\n${extra}`;
const file = (p, name = '.github/workflows/teamwain-captain.yml', status = 'modified') => ({ filename: name, status, patch: p });
const pr = (o = {}) => ({ user: { login: 'dependabot[bot]' }, draft: false, head: { repo: { full_name: 'a/b', fork: false } }, base: { repo: { full_name: 'a/b' } }, html_url: 'https://github.com/a/b/pull/9', ...o });
const BOT = 'dependabot[bot]';
const commit = (author = BOT, committer = 'web-flow', verified = true) => ({ author: { login: author }, committer: { login: committer }, commit: { verification: { verified } } });
const release = (tag, o = {}) => ({ tag_name: tag, draft: false, prerelease: false, immutable: true, ...o });
const LOCKED = Object.fromEntries(['v0.4.0', 'v0.4.1', 'v0.5.0', 'v1.0.0'].map((v) => [v, release(v)]));
const decide = (o = {}) => decideAutoMerge({ pr: pr(), files: [file(patch('v0.4.0', 'v0.4.1'))], config: ON, sender: BOT, commits: [commit()], releases: LOCKED, ...o });
const NEW_SHA = 'b'.repeat(40);
const shaPatch = `@@ -1 +1 @@\n-    uses: ${UP}@${SHA} # v0.4.0\n+    uses: ${UP}@${NEW_SHA} # v0.5.0\n`;

describe('decideAutoMerge', () => {
  test('a pin moved inside the major version merges', () => assert.equal(decide().merge, true));
  test('a SHA pin that is the commit of its tag merges', () => assert.equal(decide({ files: [file(shaPatch)], tags: { 'v0.5.0': NEW_SHA } }).merge, true));
  test('a SHA that is not the commit of its tag, or an unread tag, does not merge', () => {
    for (const tags of [{ 'v0.5.0': 'c'.repeat(40) }, {}]) {
      const d = decide({ files: [file(shaPatch)], tags });
      assert.equal(d.merge, false);
      assert.equal(d.note, 'sha');
    }
  });
  test('T88a: only a published, locked release merges; anything else stays for a person with a note', () => {
    const bad = { 'not locked': [{ immutable: false }, /not locked/], 'no immutable field': [{ immutable: undefined }, /not locked/], 'a truthy text': [{ immutable: 'true' }, /not locked/],
      draft: [{ draft: true }, /draft/], 'no draft field': [{ draft: undefined }, /draft/], 'pre-release': [{ prerelease: true }, /pre-release/], 'another release': [{ tag_name: 'v0.4.0' }, /cannot be read/] };
    for (const [name, [o, why]] of Object.entries(bad)) {
      const d = decide({ releases: { 'v0.4.1': release('v0.4.1', o) } });
      assert.equal(d.merge, false, name);
      assert.equal(d.note, 'release', name);
      assert.match(d.why, why, name);
    }
    for (const releases of [{}, undefined, { 'v0.4.1': null }, { 'v0.4.0': release('v0.4.0') }]) assert.equal(decide({ releases }).note, 'release', 'missing or unreadable');
    assert.equal(releaseProblem(release('v0.4.1'), 'v0.4.1'), null);
  });
  test('T88a: the target decides, not the version it comes from; every target of the update must be locked; a SHA pin too', () => {
    const old = { 'v0.3.2': release('v0.3.2', { immutable: false }), ...LOCKED };
    assert.equal(decide({ files: [file(patch('v0.3.1', 'v0.3.2'))], releases: old }).merge, false);
    assert.equal(decide({ files: [file(patch('v0.3.2', 'v0.4.0'))], releases: old }).merge, true);
    const two = [file(patch('v0.4.0', 'v0.4.1')), file(patch('v0.4.0', 'v0.5.0'), '.github/workflows/b.yml')];
    assert.deepEqual(targetTags(two), ['v0.4.1', 'v0.5.0']);
    assert.equal(decide({ files: two }).merge, true);
    assert.equal(decide({ files: two, releases: { ...LOCKED, 'v0.5.0': release('v0.5.0', { immutable: false }) } }).merge, false);
    assert.equal(decide({ files: [file(shaPatch)], tags: { 'v0.5.0': NEW_SHA }, releases: { 'v0.5.0': release('v0.5.0', { immutable: false }) } }).note, 'release');
  });
  test('a commit or a push of someone else does not merge', () => {
    const cases = [
      { sender: 'someone' }, { sender: undefined },
      { commits: [commit(), commit('someone')] },
      { commits: [commit(BOT, 'someone')] },
      { commits: [commit(BOT, 'web-flow', false)] }, // the author e-mail of Dependabot is typed by anyone
      { commits: [] }, { pr: pr({ commits: 2 }) },
    ];
    for (const o of cases) {
      const d = decide(o);
      assert.equal(d.merge, false, JSON.stringify(o));
      assert.equal(d.note, 'foreign', JSON.stringify(o));
    }
    assert.equal(decide({ commits: [commit(BOT, BOT)] }).merge, true);
  });
  test('a major change never merges', () => {
    const d = decide({ files: [file(patch('v0.4.1', 'v1.0.0'))] });
    assert.equal(d.merge, false);
    assert.match(d.why, /major/);
  });
  test('a downgrade or a moving ref does not merge', () => {
    assert.equal(decide({ files: [file(patch('v0.4.1', 'v0.4.0'))] }).merge, false);
    assert.equal(decide({ files: [file(patch('v0.4.1', 'v0'))] }).merge, false);
  });
  test('another author, a fork, a draft do not merge', () => {
    assert.equal(decide({ pr: pr({ user: { login: 'someone' } }) }).merge, false);
    assert.equal(decide({ pr: pr({ head: { repo: { full_name: 'x/b', fork: true } } }) }).merge, false);
    assert.equal(decide({ pr: pr({ draft: true }) }).merge, false);
  });
  test('another changed line (permissions) next to the pin does not merge', () => {
    const p = patch('v0.4.0', 'v0.4.1', '-permissions: {}\n+permissions: write-all\n');
    assert.equal(decide({ files: [file(p)] }).merge, false);
    assert.equal(decide({ files: [file(patch('v0.4.0', 'v0.4.1', '+  run: echo hi\n'))] }).merge, false);
  });
  test('a file outside .github/workflows/ does not merge', () => {
    assert.equal(decide({ files: [file(patch('v0.4.0', 'v0.4.1'), 'package.json')] }).merge, false);
    assert.equal(decide({ files: [file(patch('v0.4.0', 'v0.4.1')), file(patch('v0.4.0', 'v0.4.1'), 'README.md')] }).merge, false);
  });
  test('another action in a changed line does not merge', () => {
    const p = `@@ -1 +1 @@\n-    uses: actions/checkout@v4.0.0\n+    uses: actions/checkout@v4.1.0\n`;
    assert.equal(decide({ files: [file(p)] }).merge, false);
  });
  test('the path of the `uses:` may not change', () => {
    const p = `@@ -1 +1 @@\n-    uses: ${UP}@v0.4.0\n+    uses: teamwain/teamwain/.github/workflows/teamwain-lib-evil.yml@v0.4.1\n`;
    assert.equal(decide({ files: [file(p)] }).merge, false);
  });
  test('an added, renamed or patchless file does not merge', () => {
    assert.equal(decide({ files: [file(patch('v0.4.0', 'v0.4.1'), undefined, 'added')] }).merge, false);
    assert.equal(decide({ files: [{ filename: '.github/workflows/x.yml', status: 'modified' }] }).merge, false);
  });
  test('a missing or "off" autoMerge does not merge (backward compatibility)', () => {
    assert.equal(decide({ config: {} }).merge, false);
    assert.equal(decide({ config: { updates: {} } }).merge, false);
    assert.equal(decide({ config: { updates: { autoMerge: 'off' } } }).merge, false);
  });
});

const initDir = () => { const d = tmp(); assert.equal(initIn(d).code, 0); return d; };

describe('install switch', () => {
  const WF = '.github/workflows/update-automerge.yml';
  test('a new project (starter config) gets the workflow and "on" in its config', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    assert.equal(JSON.parse(read(dir, 'teamwain.config.json')).updates.autoMerge, 'on');
    assert.ok(tree(dir).includes(WF));
    const text = read(dir, WF);
    assert.match(text, /acme\/demo/);
    assert.doesNotMatch(text, /__[A-Z_]+__/);
  });
  test('a config without the key (an existing project) never gets the file; `off` neither', () => {
    const base = JSON.parse(read(initDir(), 'teamwain.config.json'));
    const planOf = (updates) => {
      const config = { ...base };
      if (updates === undefined) delete config.updates; else config.updates = updates;
      return buildPlan(config, { vars: { teamwainDir: '/srv/pin' }, ref: 'v1' }).files.map((f) => f.path);
    };
    assert.ok(planOf({ autoMerge: 'on' }).includes(WF));
    assert.ok(!planOf(undefined).includes(WF));
    assert.ok(!planOf({ autoMerge: 'off' }).includes(WF));
  });
});

describe('workflows and task', () => {
  const lib = parse(readFileSync(new URL('../../../.github/workflows/teamwain-lib-update-automerge.yml', import.meta.url), 'utf8'));
  const caller = parse(readFileSync(new URL('../../../templates/workflows/update-automerge.yml', import.meta.url), 'utf8'));
  test('library: permissions {} on top, one job with exactly contents + pull-requests write, no pull_request_target', () => {
    assert.deepEqual(lib.permissions, {});
    assert.deepEqual(Object.keys(lib.jobs), ['automerge']);
    assert.deepEqual(lib.jobs.automerge.permissions, { contents: 'write', 'pull-requests': 'write' });
    assert.ok(!JSON.stringify(lib).includes('pull_request_target'));
    assert.ok(!JSON.stringify(lib).includes('secrets.'));
    assert.equal(lib.jobs.automerge.steps[0].with.ref, '${{ inputs.default-branch }}'); // the base, never the head of the PR
  });
  test('caller: pull_request, Dependabot condition, grants only on the job', () => {
    assert.deepEqual(caller.permissions, {});
    assert.deepEqual(Object.keys(caller.on), ['pull_request']);
    assert.match(caller.jobs.automerge.if, /dependabot\[bot\]/);
    assert.deepEqual(caller.jobs.automerge.permissions, { contents: 'write', 'pull-requests': 'write' });
  });
  test('the task is allowlisted', () => assert.ok(TASKS['update-automerge']));

  const HEAD = 'd'.repeat(40);
  const EVENT = { sender: { login: BOT }, pull_request: { number: 9, head: { sha: HEAD } } };
  const project = (updates) => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    const p = join(dir, 'teamwain.config.json');
    const cfg = JSON.parse(readFileSync(p, 'utf8'));
    if (updates === undefined) delete cfg.updates; else cfg.updates = updates;
    writeFileSync(p, JSON.stringify(cfg, null, 2));
    const ev = join(dir, 'event.json');
    writeFileSync(ev, JSON.stringify(EVENT));
    return { env: { TEAMWAIN_PROJECT_ROOT: dir, GITHUB_EVENT_PATH: ev, GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'acme/demo' }, dir };
  };
  // rules: the branch rules; state: mergeable_state of the PR
  const client = (files, comments = [], { rules = [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'pr-tests' }] } }], state = 'blocked', branch = {}, commits = [commit()], refs = {}, releases = LOCKED } = {}) => {
    const posted = [];
    return { posted, call: async (m, path, body) => {
      if (m === 'POST') { posted.push(body); return {}; }
      if (path.includes('/protection')) throw new Error('403');
      const wanted = /^\/repos\/teamwain\/teamwain\/releases\/tags\/(.+)$/.exec(path);
      if (wanted) { if (!releases[wanted[1]]) throw new Error('404'); return releases[wanted[1]]; }
      if (path.includes('/git/')) { if (!refs[path]) throw new Error('404'); return { object: refs[path] }; }
      if (/\/branches\/main$/.test(path)) return branch;
      return pr({ mergeable_state: state, head: { repo: { full_name: 'acme/demo', fork: false } }, base: { ref: 'main', repo: { full_name: 'acme/demo' } } });
    }, paginate: async (path) => (path.endsWith('/files') ? files : path.endsWith('/commits') ? commits : path.includes('/rules/branches/') ? rules : comments) };
  };
  const lines = () => { const out = []; return { out, fn: (s) => out.push(s) }; };

  test('task: merge decision enables auto-merge; no key = nothing happens', async () => {
    const calls = [];
    const { env } = project({ autoMerge: 'on' });
    assert.equal(await run({ env, client: client([file(patch('v0.4.0', 'v0.4.1'))]), sleep: async () => {}, out: lines().fn, enable: (u) => calls.push(u) }), 0);
    assert.deepEqual(calls, ['https://github.com/a/b/pull/9']);
    const none = project(undefined);
    const calls2 = [];
    assert.equal(await run({ env: none.env, client: client([file(patch('v0.4.0', 'v0.4.1'))]), sleep: async () => {}, out: lines().fn, enable: (u) => calls2.push(u) }), 0);
    assert.deepEqual(calls2, []);
  });
  test('task: "Allow auto-merge" off = one comment (with the marker), no failure, once only', async () => {
    const { env } = project({ autoMerge: 'on' });
    const c = client([file(patch('v0.4.0', 'v0.4.1'))]);
    const enable = () => { throw new Error('GraphQL: Auto merge is not allowed for this repository (enablePullRequestAutoMerge)'); };
    assert.equal(await run({ env, client: c, sleep: async () => {}, out: lines().fn, enable }), 0);
    assert.equal(c.posted.length, 1);
    assert.match(c.posted[0].body, /teamwain-automerge v1/);
    const again = client([file(patch('v0.4.0', 'v0.4.1'))], [{ body: c.posted[0].body }]);
    assert.equal(await run({ env, client: again, sleep: async () => {}, out: lines().fn, enable }), 0);
    assert.equal(again.posted.length, 0);
  });
  test('task: a pull request that changes more is left alone', async () => {
    const calls = [];
    const { env } = project({ autoMerge: 'on' });
    await run({ env, client: client([file(patch('v0.4.0', 'v1.0.0'))]), sleep: async () => {}, out: lines().fn, enable: (u) => calls.push(u) });
    assert.deepEqual(calls, []);
  });
  const ok = [file(patch('v0.4.0', 'v0.4.1'))];
  test('task: no required check on the branch = no enable, one comment with the marker', async () => {
    const calls = [];
    const { env } = project({ autoMerge: 'on' });
    const c = client(ok, [], { rules: [{ type: 'pull_request' }] });
    await run({ env, client: c, out: lines().fn, sleep: async () => {}, enable: (u) => calls.push(u) });
    assert.deepEqual(calls, []);
    assert.equal(c.posted.length, 1);
    assert.ok(c.posted[0].body.includes(NO_REQUIRED_MARKER));
    const again = client(ok, [{ body: c.posted[0].body }], { rules: [] });
    await run({ env, client: again, out: lines().fn, sleep: async () => {}, enable: (u) => calls.push(u) });
    assert.equal(again.posted.length, 0);
  });
  test('task: a PR that is already mergeable (clean/unstable/has_hooks) is not enabled (it would merge at once)', async () => {
    const { env } = project({ autoMerge: 'on' });
    for (const state of ['clean', 'unstable', 'has_hooks']) {
      const calls = [];
      await run({ env, client: client(ok, [], { state }), out: lines().fn, sleep: async () => {}, enable: (u) => calls.push(u) });
      assert.deepEqual(calls, [], state);
    }
  });
  test('task: required check + blocked = enable', async () => {
    const calls = [];
    const { env } = project({ autoMerge: 'on' });
    await run({ env, client: client(ok), out: lines().fn, sleep: async () => {}, enable: (u) => calls.push(u) });
    assert.equal(calls.length, 1);
  });
  test('task: classic protection (/protection = 403) is read from branches/main: required check there = enable', async () => {
    const calls = [];
    const { env } = project({ autoMerge: 'on' });
    const c = client(ok, [], { rules: [], branch: { protected: true, protection: { required_status_checks: { contexts: ['pr-tests'] } } } });
    await run({ env, client: c, out: lines().fn, sleep: async () => {}, enable: (u) => calls.push(u) });
    assert.equal(calls.length, 1);
    assert.equal(c.posted.length, 0);
    const none = client(ok, [], { rules: [], branch: { protected: true, protection: { required_status_checks: { contexts: [], checks: [] } } } });
    await run({ env, client: none, out: lines().fn, sleep: async () => {}, enable: (u) => calls.push(u) });
    assert.equal(calls.length, 1);
    assert.ok(none.posted[0].body.includes(NO_REQUIRED_MARKER));
  });
  test('task: clean / behind / dirty = nothing enabled, one comment with the marker (not only a log)', async () => {
    const { env } = project({ autoMerge: 'on' });
    for (const [state, re] of [['clean', /manual merge/], ['unstable', /manual merge/], ['behind', /behind/], ['dirty', /conflicts/]]) {
      const calls = [];
      const c = client(ok, [], { state });
      await run({ env, client: c, out: lines().fn, sleep: async () => {}, enable: (u) => calls.push(u) });
      assert.deepEqual(calls, [], state);
      assert.equal(c.posted.length, 1, state);
      assert.ok(c.posted[0].body.includes(WAITING_MARKER) && re.test(c.posted[0].body), state);
      const again = client(ok, [{ body: c.posted[0].body }], { state });
      await run({ env, client: again, out: lines().fn, sleep: async () => {}, enable: () => {} });
      assert.equal(again.posted.length, 0, `${state} once`);
    }
  });
  test('task: a refusal comment carries the reason of gh (token redacted) and a squash hint', async () => {
    const { env } = project({ autoMerge: 'on' });
    const c = client(ok);
    const enable = () => { throw new Error('Merge method squash is not allowed. token t ghp_abc123'); };
    await run({ env, client: c, out: lines().fn, sleep: async () => {}, enable });
    const body = c.posted[0].body;
    assert.ok(body.includes(REFUSED_MARKER));
    assert.match(body, /squash is not allowed/);
    assert.match(body, /Allow squash merging/);
    assert.doesNotMatch(body, /ghp_abc123/);
  });
  test('ghAutoMerge runs `gh pr merge --auto --squash --match-head-commit <sha> <url>` (never an immediate merge)', () => {
    const seen = [];
    ghAutoMerge('u', HEAD, { GITHUB_TOKEN: 'x' }, (cmd, args) => seen.push([cmd, args]));
    assert.deepEqual(seen, [['gh', ['pr', 'merge', '--auto', '--squash', '--match-head-commit', HEAD, 'u']]]);
    assert.deepEqual(autoMergeArgs('u', HEAD), seen[0][1]);
  });
  test('task: enable gets the head SHA of the event; a moved head is no comment', async () => {
    const { env } = project({ autoMerge: 'on' });
    const c = client(ok);
    const seen = [];
    await run({ env, client: c, out: lines().fn, sleep: async () => {}, enable: (u, sha) => { seen.push(sha); throw new Error('GraphQL: Head branch was modified.'); } });
    assert.deepEqual(seen, [HEAD]);
    assert.equal(c.posted.length, 0);
  });
  test('task: a commit of someone else = no enable, auto-merge off, one comment', async () => {
    const { env } = project({ autoMerge: 'on' });
    const c = client(ok, [], { commits: [commit(), commit('someone', 'someone')] });
    const call = c.call;
    c.call = async (m, path, body) => { const r = await call(m, path, body); return m === 'GET' && /pulls\/9$/.test(path) ? { ...r, auto_merge: {} } : r; };
    const off = [];
    await run({ env, client: c, out: lines().fn, sleep: async () => {}, enable: () => assert.fail('no enable'), disable: (u) => off.push(u) });
    assert.equal(off.length, 1);
    assert.equal(c.posted.length, 1);
    assert.ok(c.posted[0].body.includes(FOREIGN_MARKER));
  });
  test('task: a Dependabot update of another dependency changed by a person gets no comment', async () => {
    const { env } = project({ autoMerge: 'on' });
    const c = client([file('@@ -1 +1 @@\n-a\n+b\n', 'package.json')], [], { commits: [commit('someone')] });
    await run({ env, client: c, out: lines().fn, sleep: async () => {}, enable: () => assert.fail('no enable') });
    assert.equal(c.posted.length, 0);
  });
  test('task: a SHA pin is checked against the upstream tag (annotated tag dereferenced)', async () => {
    const { env } = project({ autoMerge: 'on' });
    const base = '/repos/teamwain/teamwain/git';
    const refs = { [`${base}/ref/tags/v0.5.0`]: { type: 'tag', sha: 'e'.repeat(40) }, [`${base}/tags/${'e'.repeat(40)}`]: { type: 'commit', sha: NEW_SHA } };
    const calls = [];
    await run({ env, client: client([file(shaPatch)], [], { refs }), out: lines().fn, sleep: async () => {}, enable: (u) => calls.push(u) });
    assert.equal(calls.length, 1);
    const wrong = client([file(shaPatch)], [], { refs: { [`${base}/ref/tags/v0.5.0`]: { type: 'commit', sha: 'c'.repeat(40) } } });
    await run({ env, client: wrong, out: lines().fn, sleep: async () => {}, enable: (u) => calls.push(u) });
    assert.equal(calls.length, 1);
    assert.ok(wrong.posted[0].body.includes(WRONG_SHA_MARKER));
    assert.deepEqual(await resolveTags(client([], [], { refs }), ['v0.5.0', 'v9.9.9']), { 'v0.5.0': NEW_SHA });
  });
  test('task: a release that is not locked, or cannot be read = no enable, one readable comment, once', async () => {
    const { env } = project({ autoMerge: 'on' });
    for (const releases of [{ 'v0.4.1': release('v0.4.1', { immutable: false }) }, {}]) {
      const go = async (comments) => { const c = client(ok, comments, { releases }); assert.equal(await run({ env, client: c, out: lines().fn, sleep: async () => {}, enable: () => assert.fail('no enable') }), 0); return c.posted; };
      const [posted, ...more] = await go([]);
      assert.equal(more.length, 0);
      assert.ok(posted.body.includes(NOT_LOCKED_MARKER));
      assert.match(posted.body, /release v0\.4\.1 .*merge it yourself/s);
      assert.deepEqual(await go([{ body: posted.body }]), []);
    }
    assert.deepEqual(await readReleases(client(ok), ['v0.4.1', 'v9.9.9']), { 'v0.4.1': LOCKED['v0.4.1'] });
  });
  test('decide: the same SHA with only the # vX.Y.Z comment changed is not an upgrade', () => {
    const p = `@@ -3,3 +3,3 @@\n-    uses: ${UP}@${SHA} # v0.4.0\n+    uses: ${UP}@${SHA} # v0.4.1\n`;
    assert.equal(decide({ files: [file(p)] }).merge, false);
  });
  test('task: a ruleset rule with an empty required check list counts as no required check', async () => {
    const calls = [];
    const { env } = project({ autoMerge: 'on' });
    const c = client(ok, [], { rules: [{ type: 'required_status_checks', parameters: { required_status_checks: [] } }] });
    await run({ env, client: c, out: lines().fn, sleep: async () => {}, enable: (u) => calls.push(u) });
    assert.equal(calls.length, 0);
    assert.ok(c.posted[0].body.includes(NO_REQUIRED_MARKER));
  });
  test('task: auto-merge already on + a "no" decision turns it off', async () => {
    const off = [];
    const { env } = project({ autoMerge: 'on' });
    const c = client([file(patch('v0.4.0', 'v1.0.0'))]);
    const call = c.call;
    c.call = async (m, path, body) => { const r = await call(m, path, body); return m === 'GET' && /pulls\/9$/.test(path) ? { ...r, auto_merge: { merge_method: 'squash' } } : r; };
    const sum = [];
    await run({ env, client: c, out: lines().fn, summary: (t) => sum.push(t), sleep: async () => {}, enable: () => assert.fail('no enable'), disable: (u) => off.push(u) });
    assert.equal(off.length, 1);
    assert.match(sum.join(''), /turned off/);
    const none = [];
    await run({ env, client: client([file(patch('v0.4.0', 'v1.0.0'))]), out: lines().fn, sleep: async () => {}, disable: (u) => none.push(u) });
    assert.deepEqual(none, []);
  });
  test('disableAutoMerge runs `gh pr merge --disable-auto <url>`', () => {
    const seen = [];
    disableAutoMerge('u', { GITHUB_TOKEN: 'x' }, (cmd, args) => seen.push([cmd, args]));
    assert.deepEqual(seen, [['gh', ['pr', 'merge', '--disable-auto', 'u']]]);
    assert.ok(disableAutoMergeArgs('u').includes('--disable-auto'));
  });
  test('task: mergeable_state stays unknown = a line in the run summary, no comment', async () => {
    const { env } = project({ autoMerge: 'on' });
    const c = client(ok, [], { state: 'unknown' });
    const sum = [];
    await run({ env, client: c, out: lines().fn, summary: (t) => sum.push(t), sleep: async () => {}, enable: () => assert.fail('no enable') });
    assert.match(sum.join(''), /not computed the mergeability yet/);
    assert.equal(c.posted.length, 0);
  });
});
