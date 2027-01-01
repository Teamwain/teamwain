// T262 (#1593): a project whose pins moved by themselves (the pull request of Dependabot, `updates.autoMerge: on`) still gets the rest of the update: templates, rules for the AI, manifest.
// The old project = today's project with older texts of a few files, the way 0.7.2 / 0.8.0 left it: recorded in a manifest of that version, not touched by the person.
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { run as prepare } from '../update-prepare.mjs';
import { readTree, run as render } from '../update-render.mjs';
import { run as update } from '../update.mjs';
import { cli, tmp } from '../../../core/init/__tests__/helpers.mjs';
import { runInit } from '../../../core/init/init.mjs';
import { MANIFEST_FILE, entryOf } from '../../../core/init/manifest.mjs';
import { decideAutoMerge } from '../../../core/update/automerge.mjs';
import { updateIssue } from '../../../core/update/plan.mjs';
import { rewritePins } from '../../../core/update/version.mjs';
import { missingKeys, resetMissing } from '../../../core/i18n/index.mjs';
import { REPO } from './wf-helpers.mjs';

const NEW = 'v0.9.0';
const RELEASE = { tag_name: NEW, html_url: `https://github.com/teamwain/teamwain/releases/tag/${NEW}`, body: '## For users\nNews.\n' };
const fetchImpl = async () => ({ ok: true, json: async () => RELEASE });
const WF = '.github/workflows';
const REST = '<!-- teamwain-update-rest v1 -->';
const PINS_ISSUE = { user: { type: 'Bot' }, title: 't', body: `<!-- teamwain-update v1 for=${NEW} -->\n` };
const git = (dir, ...a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...a]); // no cleaning in the background: the folder is copied right after a commit
const commit = (dir) => { git(dir, 'init', '-q'); git(dir, 'add', '-A'); assert.equal(git(dir, 'commit', '-q', '-m', 'x').status, 0); };

/** A project of version `ref`; `pins` = the version its workflows were moved to afterwards. */
function project(ref, pins = NEW) {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref }).code, 0);
  if (ref !== NEW) {
    const m = JSON.parse(readFileSync(join(dir, MANIFEST_FILE), 'utf8'));
    const rules = Object.keys(m.files).filter((p) => p.endsWith('.md'));
    assert.ok(rules.length > 3);
    for (const p of rules.slice(0, 2)) { const old = `${readFileSync(join(dir, p), 'utf8')}\nAn older sentence of ${ref}.\n`; writeFileSync(join(dir, p), old); m.files[p] = entryOf(old, true); }
    rmSync(join(dir, rules[2])); delete m.files[rules[2]]; // a file that version did not have yet
    writeFileSync(join(dir, MANIFEST_FILE), `${JSON.stringify(m, null, 2)}\n`);
  }
  movePins(dir, (text) => rewritePins(text, pins));
  return dir;
}
/** What Dependabot does: only the workflow files change. */
function movePins(dir, edit) {
  for (const f of readdirSync(join(dir, WF))) { const p = join(dir, WF, f); writeFileSync(p, edit(readFileSync(p, 'utf8'))); }
  commit(dir);
}
/** The list of changes the render step leaves for `dir`. */
function rendered(dir) {
  symlinkSync(REPO, join(dir, '.teamwain-new'));
  const json = join(tmp(), 'sync.json');
  render({ env: { GITHUB_WORKSPACE: dir, TEAMWAIN_UPDATE_TAG: NEW, TEAMWAIN_SYNC_JSON: json, RUNNER_TEMP: tmp() }, out: () => {} });
  rmSync(join(dir, '.teamwain-new'));
  return json;
}

function fakeGh(issues = []) {
  const st = { writes: [], issues: issues.map((i) => ({ ...i })) };
  const notFound = () => { const e = new Error('404'); e.status = 404; return e; };
  return { st, paginate: async () => st.issues, call: async (method, path, body) => {
    if (method === 'GET') throw notFound();
    st.writes.push({ method, path, body });
    const n = /\/issues\/(\d+)$/.exec(path)?.[1];
    if (method === 'PATCH' && n) Object.assign(st.issues.find((i) => i.number === Number(n)), body);
    if (method === 'POST' && path.endsWith('/issues')) { st.issues.unshift({ number: 50, state: 'open', user: { type: 'Bot' }, ...body }); return { number: 50 }; }
    return {};
  } };
}

const BRANCH = `teamwain/update-${NEW}`;
/**
 * A repository with the files of `dir` as its default branch, judged branch by branch as GitHub does (a taken name = 422). `files` = the branch written last.
 * `prs` = its pull requests, newest first (`head.ref` = BRANCH and `head.user` = acme unless said otherwise); `moveBase` = the default branch goes on; `leave` = a branch that stayed there from the base of now.
 */
function fakeRepo(dir, prs = []) {
  let now = readTree(dir); let last = BRANCH;
  const blob = (b) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
  const fail = (status) => { throw Object.assign(new Error(String(status)), { status }); };
  const branches = new Map(); const pulls = []; const notes = []; const writes = [];
  const at = (sha) => (sha === 'basesha' ? now : branches.get(sha.replace(/^sha:/, '')).files);
  return { get files() { return branches.get(last).files; }, branches, pulls, notes, writes, prs, moveBase: () => { now = readTree(dir); },
    leave: (name, edit = () => {}) => { const files = new Map(now); edit(files); branches.set(name, { from: now, files }); },
    call: async (method, path, body) => {
      if (method !== 'GET') writes.push({ method, path, body });
      const file = path.includes('/contents/') ? decodeURIComponent(path.split('/contents/')[1].split('?')[0]) : null;
      if (method === 'PUT') { branches.get(body.branch).files.set(file, Buffer.from(body.content, 'base64')); return {}; }
      if (method === 'DELETE') { branches.get(body.branch).files.delete(file); return {}; }
      if (file) { const b = at(decodeURIComponent(path.split('ref=')[1])).get(file); return b ? { sha: blob(b) } : fail(404); }
      if (path.includes('/pulls?')) {
        const q = new URLSearchParams(path.split('?')[1]);
        return prs.filter((p) => (q.get('state') === 'all' || p.state === q.get('state')) && q.get('head') === `${p.head?.user ?? 'acme'}:${p.head?.ref ?? BRANCH}`);
      }
      if (path.includes('/comments')) { if (method === 'POST') notes.push(body.body); return []; }
      if (path.endsWith('/pulls')) { pulls.push(body); return { number: 12 }; }
      if (path.endsWith('/git/refs')) { const name = body.ref.replace('refs/heads/', ''); if (branches.has(name)) fail(422); branches.set(name, { from: now, files: new Map(now) }); last = name; return {}; }
      if (path.includes('/compare/')) {
        const { from, files } = branches.get(path.split('...sha:')[1]);
        const changed = [...new Set([...from.keys(), ...files.keys()])].filter((p) => !(from.get(p) && files.get(p)?.equals(from.get(p))));
        return { ahead_by: changed.length, behind_by: now === from ? 0 : 1, files: changed.map((p) => (files.has(p) ? { filename: p, status: from.has(p) ? 'modified' : 'added', sha: blob(files.get(p)) } : { filename: p, status: 'removed' })) };
      }
      const name = decodeURIComponent(path.split('/git/ref/heads/')[1]);
      return { object: { sha: name === 'main' ? 'basesha' : `sha:${name}` } };
    } };
}

const prep = async (dir) => { const set = {}; const out = []; await prepare({ env: { GITHUB_WORKSPACE: dir, HAS_UPDATE_TOKEN: 'true' }, fetchImpl, out: (l) => out.push(l), setOutput: (k, v) => { set[k] = v; } }); return { set, out }; };
const go = async (dir, { client = fakeGh(), patClient, json, event = 'schedule' } = {}) => {
  const out = [];
  const env = { GITHUB_WORKSPACE: dir, GITHUB_REPOSITORY: 'acme/demo', GITHUB_TOKEN: 'x', GITHUB_EVENT_NAME: event, ...(patClient ? { TEAMWAIN_UPDATE_TOKEN: 'pat' } : {}), ...(json ? { TEAMWAIN_SYNC_JSON: json } : {}) };
  assert.equal(await update({ env, client, patClient, fetchImpl, out: (l) => out.push(l) }), 0, out.join('\n'));
  return { out, client };
};

describe('the pins moved by themselves, the manifest is old', () => {
  for (const old of ['v0.7.2', 'v0.8.0']) {
    test(`${old}: the run prepares the rest and the pull request makes the project the same as \`sync\` does`, async () => {
      const dir = project(old);
      const { set } = await prep(dir);
      assert.deepEqual(set, { ok: 'true', target: NEW });
      const want = tmp(); cpSync(dir, want, { recursive: true });
      const synced = cli('sync', '--dir', want, '--ref', NEW);
      assert.equal(synced.code, 0, synced.lines?.join('\n'));
      const json = rendered(dir);
      const repo = fakeRepo(dir); const gh = fakeGh();
      await go(dir, { client: gh, patClient: repo, json });
      assert.equal(repo.pulls.length, 1, 'a pull request for a person');
      assert.deepEqual(gh.st.writes, [], 'no issue next to it');
      const text = (m) => Object.fromEntries([...m].sort().map(([k, v]) => [k, v.toString()]));
      assert.deepEqual(text(repo.files), text(readTree(want)));
      assert.equal(JSON.parse(repo.files.get(MANIFEST_FILE)).ref, NEW);
    });
    test(`${old}: an own workflow that is not UTF-8 is not in the pull request, it would be damaged there`, async () => {
      const dir = project(old), mine = join(dir, WF, 'mine.yml');
      writeFileSync(mine, Buffer.concat([Buffer.from(`jobs:\n  a:\n    uses: teamwain/teamwain/.github/workflows/gate.yml@${old}\n`), Buffer.from([0x23, 0xf8, 0x0a])]));
      commit(dir);
      const repo = fakeRepo(dir), before = readFileSync(mine);
      await go(dir, { client: fakeGh(), patClient: repo, json: rendered(dir) });
      assert.equal(repo.pulls.length, 1);
      assert.ok(Buffer.from(repo.files.get(`${WF}/mine.yml`)).equals(before));
    });
    test(`${old}: without the key ONE issue says what is missing and what to do without a terminal; a second run writes nothing`, async () => {
      const dir = project(old); const gh = fakeGh();
      await go(dir, { client: gh });
      assert.equal(gh.st.issues.length, 1);
      const { body } = gh.st.issues[0];
      assert.ok(body.includes(REST) && body.includes(`**${old}**`), body);
      for (const s of ['TEAMWAIN_UPDATE_TOKEN', '(https://github.com/settings/personal-access-tokens/new)', 'https://github.com/acme/demo/settings/secrets/actions/new', 'https://github.com/acme/demo/actions/workflows/update.yml']) assert.ok(body.includes(s), s);
      assert.doesNotMatch(body, /\/edit\/|chore\(teamwain\)/, 'the steps for the pins would lead nowhere');
      const before = gh.st.writes.length;
      await go(dir, { client: gh });
      assert.equal(gh.st.writes.length, before);
    });
  }
  test('both halves new: nothing is prepared, created or written; an open issue is closed only then', async () => {
    const dir = project(NEW); const gh = fakeGh();
    assert.deepEqual((await prep(dir)).set, {});
    await go(dir, { client: gh, patClient: { call: async () => { throw new Error('must not be called'); } } });
    assert.deepEqual(gh.st.writes, []);
    const open = () => fakeGh([{ ...PINS_ISSUE, number: 7, state: 'open' }]);
    assert.equal((await go(dir, { client: open() })).client.st.issues[0].state, 'closed');
    const half = (await go(project('v0.8.0'), { client: open() })).client.st.issues;
    assert.equal(half.length, 1);
    assert.equal(half[0].state, 'open');
    assert.ok(half[0].body.includes(REST), 'the same issue now talks about the rest');
  });
  test('a closed issue about the pins is no answer about the rest; a closed issue about the rest is', async () => {
    const dir = project('v0.8.0');
    const closed = { ...PINS_ISSUE, number: 7, state: 'closed' };
    assert.equal((await go(dir, { client: fakeGh([closed]) })).client.st.issues.length, 2);
    assert.deepEqual((await go(dir, { client: fakeGh([{ ...closed, body: `${closed.body}${REST}\n` }]) })).client.st.writes, []);
  });
  test('who refused the rest gets no new pull request from the weekly run; "Run workflow" always brings it', async () => {
    const dir = project('v0.8.0'); const json = rendered(dir);
    const issue = (over) => ({ ...PINS_ISSUE, number: 7, state: 'closed', body: `${PINS_ISSUE.body}${REST}\n`, ...over });
    const pr = (over) => ({ number: 4, state: 'closed', merged_at: null, ...over });
    const cases = [
      ['a closed issue about the rest', [issue()], [], 0], ['a closed, not merged pull request', [], [pr()], 0],
      ['a refusal of an older version', [issue({ body: `<!-- teamwain-update v1 for=v0.8.0 -->\n${REST}\n` })], [], 1],
      ['a closed issue about the pins', [issue({ body: PINS_ISSUE.body })], [], 1], ['an open issue about the rest', [issue({ state: 'open' })], [], 1], ['a merged pull request', [], [pr({ merged_at: '2026-12-29T00:00:00Z' })], 1],
      ['a closed pull request of a fork', [], [pr({ head: { user: 'mallory' } })], 1], ['a closed pull request of another branch', [], [pr({ head: { ref: 'fix' } })], 1],
      ['the second pull request closed too', [], [pr({ number: 9, head: { ref: `${BRANCH}-2` } }), pr()], 0], ['the second pull request merged', [], [pr({ number: 9, merged_at: 'x', head: { ref: `${BRANCH}-2` } }), pr()], 1],
    ];
    for (const [name, issues, prs, weekly] of cases) for (const [event, count] of [['schedule', weekly], ['workflow_dispatch', 1]]) {
      const repo = fakeRepo(dir, prs); const gh = fakeGh(issues);
      await go(dir, { client: gh, patClient: repo, json, event });
      assert.equal(repo.pulls.length, count, `${name}, ${event}`);
      if (!count) assert.deepEqual(gh.st.writes, [], `${name}: no issue instead`);
    }
  });
  /** The person closed the pull request, its branch stayed (`edit` = what else is in it) and the default branch went on. */
  const refusedAndMoved = (edit) => {
    const dir = project('v0.8.0'); const repo = fakeRepo(dir, [{ number: 4, state: 'closed', merged_at: null }]);
    repo.leave(BRANCH, edit);
    writeFileSync(join(dir, 'app.txt'), 'the work goes on\n'); commit(dir); repo.moveBase();
    return { dir, repo, json: rendered(dir) };
  };
  const restIssue = { ...PINS_ISSUE, number: 7, state: 'closed', body: `${PINS_ISSUE.body}${REST}\n` };
  test('"Run workflow" after a refusal: the branch stayed and the default branch moved, so the pull request comes from the next branch and the old one is left alone', async () => {
    const foreign = (files) => files.set('mine.txt', Buffer.from('my own commit'));
    for (const edit of [undefined, foreign]) for (const issues of [[], [restIssue]]) {
      const { dir, repo, json } = refusedAndMoved(edit); const gh = fakeGh(issues);
      const before = new Map(repo.branches.get(BRANCH).files);
      await go(dir, { client: gh, patClient: repo, json, event: 'workflow_dispatch' });
      assert.deepEqual(repo.pulls.map((p) => p.head), [`${BRANCH}-2`]);
      assert.equal(JSON.parse(repo.files.get(MANIFEST_FILE)).ref, NEW);
      assert.deepEqual(gh.st.writes, [], 'no issue next to it');
      assert.deepEqual(repo.branches.get(BRANCH).files, before);
      assert.ok(repo.writes.every((w) => w.method !== 'PATCH' && !w.body?.force && w.body?.branch !== BRANCH), 'nothing is forced, moved or written there');
      // the next runs find the open one, by hand or not
      repo.prs.unshift({ number: 12, state: 'open', head: { ref: `${BRANCH}-2`, repo: { full_name: 'acme/demo' } }, base: { ref: 'main' } });
      for (const event of ['workflow_dispatch', 'schedule']) await go(dir, { client: fakeGh(), patClient: repo, json, event });
      assert.equal(repo.pulls.length, 1); assert.deepEqual(repo.notes, []);
    }
  });
  test('"Run workflow" that cannot open a pull request always leaves an issue with the reason, also after a closed one; the weekly run stays silent', async () => {
    for (const issues of [[], [restIssue]]) for (const event of ['workflow_dispatch', 'schedule']) {
      const { dir, repo, json } = refusedAndMoved(); const gh = fakeGh(issues);
      for (const n of [2, 3, 4, 5]) repo.leave(`${BRANCH}-${n}`, (files) => files.set('mine.txt', Buffer.from('x')));
      await go(dir, { client: gh, patClient: repo, json, event });
      assert.deepEqual(repo.pulls, []);
      const made = gh.st.writes.filter((w) => w.path.endsWith('/issues'));
      assert.equal(made.length, event === 'schedule' ? 0 : 1);
      if (made.length) assert.ok(made[0].body.body.includes(BRANCH) && /^> /m.test(made[0].body.body), 'the reason');
    }
    const gh = fakeGh([restIssue]); // without the key too
    await go(project('v0.8.0'), { client: gh, event: 'workflow_dispatch' });
    assert.equal(gh.st.issues.filter((i) => i.state === 'open').length, 1);
  });
  test('a branch nobody made a pull request from is no reason for another branch: the issue says what to do', async () => {
    const { dir, repo, json } = refusedAndMoved(); repo.prs.length = 0; const gh = fakeGh([restIssue]);
    await go(dir, { client: gh, patClient: repo, json, event: 'workflow_dispatch' });
    assert.deepEqual([...repo.branches.keys()], [BRANCH]);
    assert.ok(gh.st.issues[0].body.includes(BRANCH));
  });
  test('a refused pull request says nothing about a project whose pins are old too', async () => {
    const dir = project('v0.8.0', 'v0.8.0'); const repo = fakeRepo(dir, [{ number: 4, state: 'closed', merged_at: null }]);
    await go(dir, { patClient: repo, json: rendered(dir) });
    assert.equal(repo.pulls.length, 1);
  });
  test('the pins reach the default branch while the whole pull request is open: no warning on it; a file nobody planned, or a planned one left as it was, still gets one', async () => {
    for (const spoil of [null, (repo) => repo.files.set('extra.txt', Buffer.from('x')), (repo, dir) => { // the default branch and the pull request hold the same manifest, but not the planned one
      const at = join(dir, MANIFEST_FILE); writeFileSync(at, `${readFileSync(at, 'utf8')}\n`); repo.files.set(MANIFEST_FILE, readFileSync(at));
    }]) {
      const dir = project('v0.8.0', 'v0.8.0'); const repo = fakeRepo(dir);
      await go(dir, { patClient: repo, json: rendered(dir) });
      assert.equal(repo.pulls.length, 1);
      repo.prs.push({ number: 12, state: 'open', head: { repo: { full_name: 'acme/demo' } }, base: { ref: 'main' } });
      spoil?.(repo, dir);
      movePins(dir, (text) => rewritePins(text, NEW)); repo.moveBase();
      const { out } = await go(dir, { patClient: repo, json: rendered(dir) });
      assert.match(out.join('\n'), /pull request #12 \(exists\)/);
      assert.equal(repo.notes.length, spoil ? 1 : 0);
    }
  });
  test('a project on `@v0` with an old manifest: no exact version to compare, so nothing is prepared or written', async () => {
    const dir = project('v0.8.0'); movePins(dir, (text) => text.replaceAll(`@${NEW}`, '@v0'));
    assert.deepEqual((await prep(dir)).set, {});
    const { out, client } = await go(dir);
    assert.deepEqual(client.st.writes, []);
    assert.match(out.join('\n'), /no exact version pin/);
  });
  test('the key is there but the rest could not be prepared: the issue with the reason, no empty pull request', async () => {
    const repo = fakeRepo(tmp()); const gh = fakeGh();
    await go(project('v0.8.0'), { client: gh, patClient: repo });
    assert.deepEqual(repo.pulls, []);
    assert.match(gh.st.issues[0].body, /^> .*(could not be prepared|nepodařilo připravit)/m);
    assert.doesNotMatch(gh.st.issues[0].body, /personal-access-tokens/, 'the key exists, so nobody is sent to make it');
  });
  test('the pins are behind too: the older of the two versions is the one of the project', async () => {
    const gh = fakeGh();
    await go(project('v0.7.2', 'v0.8.0'), { client: gh });
    assert.match(gh.st.issues[0].body, /\*\*v0\.7\.2\*\*/);
    assert.ok(!gh.st.issues[0].body.includes(REST), 'the pins come first');
  });
  test('a missing or broken manifest: the pins alone decide, as before, and the log says so', async () => {
    const dir = project('v0.8.0');
    writeFileSync(join(dir, MANIFEST_FILE), '{');
    const broken = await prep(dir);
    assert.deepEqual(broken.set, {});
    assert.match(broken.out.join('\n'), /::warning::.*not valid JSON/);
    rmSync(join(dir, MANIFEST_FILE));
    const { out, client } = await go(dir);
    assert.deepEqual(client.st.writes, []);
    assert.match(out.join('\n'), /::warning::.*manifest\.json is missing/);
  });
  test('a project with a SHA pin stays as it is: `sync` would replace the SHA by a tag', async () => {
    const dir = project('v0.8.0'); const sha = 'b'.repeat(40);
    writeFileSync(join(dir, WF, 'zz.yml'), `jobs:\n  a:\n    uses: teamwain/teamwain/.github/workflows/teamwain-lib-help.yml@${sha}\n`);
    const { set, out } = await prep(dir);
    assert.deepEqual(set, {});
    assert.match(out.join('\n'), /::warning::.*SHA pins/);
  });
});

test('nothing more than before merges by itself: a change of a template, a rule or the manifest is for a person', () => {
  const login = 'dependabot[bot]';
  const input = (filename) => ({ config: { updates: { autoMerge: 'on' } }, sender: login, commits: [{ author: { login }, committer: { login: 'web-flow' }, commit: { verification: { verified: true } } }],
    pr: { user: { login }, head: { repo: { full_name: 'a/b' } }, base: { repo: { full_name: 'a/b' } } }, releases: { [NEW]: { tag_name: NEW, draft: false, prerelease: false, immutable: true } },
    files: [{ filename, status: 'modified', patch: '@@ -1 +1 @@\n-    uses: teamwain/teamwain/x.yml@v0.8.0\n+    uses: teamwain/teamwain/x.yml@v0.9.0' }] });
  assert.equal(decideAutoMerge(input(`${WF}/update.yml`)).merge, true);
  for (const f of [MANIFEST_FILE, 'CLAUDE.md', '.claude/routines/implementator.md']) assert.equal(decideAutoMerge(input(f)).merge, false, f);
});

test('the texts about the rest exist in every language', () => {
  resetMissing();
  for (const lang of ['cs', 'en', 'de']) for (const fallbackWhy of [undefined, 'x']) {
    const { title, body } = updateIssue({ repo: 'acme/demo', branch: 'main', release: { tag: NEW, body: '' }, current: 'v0.8.0', outdated: [], lang, rest: true, fallbackWhy });
    assert.doesNotMatch(title + body, /\{\w+\}/, lang);
  }
  assert.deepEqual(missingKeys(), []);
});
