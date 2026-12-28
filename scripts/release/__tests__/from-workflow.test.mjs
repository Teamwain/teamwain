// T11r (#1190): releasing with one approval. Fake GitHub, a real small git repository; the commands of the release are recorded, never run. Rule of every refusal: no token, no command.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { TOKEN_PERMISSIONS, inputOf, main, prepare, publicToken, publish } from '../from-workflow.mjs';
import { BUNDLE, CHANGES, MANIFEST, NOTES, changesOf, sealImage, summaryOf, treeOfApi, treeOfGit } from '../image.mjs';
import { makeSnapshotRepo } from '../publish-public.mjs';
import { DEV_REPO, PUBLIC_REPO } from '../repos.mjs';
import { sbomName } from '../sbom.mjs';
import { RELEASE_CHECKS, conclusionsOf, stateOfRuns } from '../tag.mjs';

const TAG = 'v1.2.3';
const SOURCE = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const TOKEN = 'made-up-token';
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: cleanGitEnv() }).trim();
let root;
let image;
let sealed;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'rel-wf-'));
  const snapshot = join(root, 'snapshot');
  image = join(root, 'image');
  for (const d of [snapshot, image]) mkdirSync(d);
  writeFileSync(join(snapshot, 'a.txt'), 'one\n');
  const commit = makeSnapshotRepo(snapshot, '1.2.3', '2026-12-27T12:00:00+00:00');
  git(snapshot, 'bundle', 'create', join(image, BUNDLE), 'main', `refs/tags/${TAG}`);
  for (const f of [NOTES, CHANGES, sbomName(TAG)]) writeFileSync(join(image, f), `${f}\n`);
  const tagObject = git(snapshot, 'rev-parse', `refs/tags/${TAG}`);
  sealed = { commit, tagObject, fingerprint: sealImage(image, { tag: TAG, source: SOURCE, commit, tagObject, publicMain: BASE }) };
});
after(() => rmSync(root, { recursive: true, force: true }));

const envOf = (temp, over = {}) => ({
  PATH: process.env.PATH, HOME: process.env.HOME, RUNNER_TEMP: temp, GITHUB_REPOSITORY: DEV_REPO, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '7',
  GITHUB_SHA: 'c'.repeat(40), GITHUB_TRIGGERING_ACTOR: 'starter', GITHUB_TOKEN: 'own', GITHUB_OUTPUT: join(temp, 'output'), GITHUB_STEP_SUMMARY: join(temp, 'summary'),
  RELEASE_WORKFLOW: 'on', RELEASE_VERSION: '1.2.3', RELEASE_COMMIT: SOURCE, RELEASE_APP_ID: '42', RELEASE_FINGERPRINT: sealed.fingerprint, RELEASE_APP_PRIVATE_KEY: 'made-up-key', ...over,
});
const PROTECTED = { name: 'release', can_admins_bypass: false, deployment_branch_policy: { custom_branch_policies: true }, protection_rules: [{ type: 'required_reviewers', prevent_self_review: true, reviewers: [{ type: 'User', reviewer: { login: 'boss' } }] }] };
const APPROVED = [{ state: 'approved', environments: [{ name: 'release' }], user: { login: 'boss' } }];
const http = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const give = (v) => { if (v instanceof Error) throw v; return v; };
const GREEN = { head_sha: SOURCE, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success' };
const devApi = ({ environment = PROTECTED, approvals = APPROVED, ci = [GREEN], seen = [] } = {}) => async (path) => {
  seen.push(path);
  if (path.includes('/deployment-branch-policies')) return { branch_policies: [{ name: 'main', type: 'branch' }] };
  if (path.endsWith('/environments/release')) return give(environment);
  if (path.endsWith('/actions/runs/7/approvals')) return give(approvals);
  if (path.includes('/workflows/ci.yml/runs')) return { workflow_runs: give(ci) };
  throw new Error(`unexpected GET ${path}`);
};
const pubApi = ({ tags = [], base = BASE, published = sealed.tagObject, immutable = true, tree = [] } = {}) => async (path) => {
  if (path.includes('/matching-refs/')) return give(tags);
  if (path.endsWith('/git/ref/heads/main')) return { object: { sha: base } };
  if (path.endsWith(`/git/ref/tags/${TAG}`)) return { object: { sha: published } };
  if (path.endsWith(`/releases/tags/${TAG}`)) return { immutable };
  if (path.includes('/git/trees/')) return { tree };
  throw new Error(`unexpected GET ${path}`);
};

/** One run of `publish` over a fresh copy of the image. */
async function tryPublish({ env = {}, dev, pub, spoil, chain, run } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'rel-pub-'));
  const seen = { tokens: 0, chains: [], log: [] };
  try {
    cpSync(image, join(temp, 'release/image'), { recursive: true });
    spoil?.(join(temp, 'release/image'));
    seen.error = await publish(envOf(temp, env), {
      dev: devApi(dev), pub: pubApi(pub), log: (l) => seen.log.push(l), token: async () => { seen.tokens += 1; return TOKEN; }, run,
      chain: (commands, e) => { seen.chains.push({ commands, env: e, head: git(join(temp, 'release/approved'), 'rev-parse', 'HEAD') }); chain?.(); },
    }).then(() => null, (e) => e.message);
  } finally { rmSync(temp, { recursive: true, force: true }); }
  return seen;
}
const refused = async (o, re) => { const r = await tryPublish(o); assert.match(r.error ?? 'WRITTEN', re); assert.deepEqual([r.tokens, r.chains.length], [0, 0], 'no token and no command'); };

describe('publish', () => {
  test('approved: the commands of docs/vydani.md run over exactly the approved commit; the token is only in the environment', async () => {
    const r = await tryPublish();
    assert.equal(r.error, null);
    const [{ commands, env, head }] = r.chains;
    assert.equal(head, sealed.commit);
    assert.ok(commands.indexOf(`git push origin ${TAG}`) > 0 && commands.some((c) => c.startsWith('gh release create')) && commands.at(-1).includes('check-pages.mjs'));
    assert.ok(!commands.join('\n').includes(TOKEN));
    assert.equal(env.GH_TOKEN, TOKEN);
    assert.ok(!('RELEASE_APP_PRIVATE_KEY' in env) && !('GITHUB_TOKEN' in env), 'neither the key nor the own token goes further');
    assert.ok(r.log.filter((l) => l.includes(TOKEN)).every((l) => l.startsWith('::add-mask::')));
  });
  test('switched off', async () => { for (const RELEASE_WORKFLOW of ['', 'ON', 'off', undefined]) await refused({ env: { RELEASE_WORKFLOW } }, /is off/); });
  test('without an approval nothing is written: no record, a rejection, another environment, an unreadable answer', async () => {
    for (const approvals of [[], null, {}, [{ ...APPROVED[0], state: 'rejected' }], [APPROVED[0], { ...APPROVED[0], state: 'rejected' }], [{ ...APPROVED[0], environments: [{ name: 'worker' }] }], [{ ...APPROVED[0], user: null }]]) {
      await refused({ dev: { approvals } }, /no recorded approval/);
    }
    await refused({ dev: { approvals: http(403) } }, /HTTP 403/);
  });
  test('an environment that would let the job through at once is refused even with a record', async () => {
    await refused({ dev: { environment: { ...PROTECTED, protection_rules: [] } } }, /noReviewers/);
    await refused({ dev: { environment: http(404) } }, /missing/);
    await refused({ dev: { environment: http(500) } }, /unreadable/);
    await refused({ dev: { environment: { ...PROTECTED, deployment_branch_policy: null } } }, /branch/);
    const { can_admins_bypass: _, ...unsaid } = PROTECTED;
    for (const environment of [unsaid, ...[true, null, 'false'].map((can_admins_bypass) => ({ ...PROTECTED, can_admins_bypass }))]) await refused({ dev: { environment } }, /administrator/);
  });
  test('a repeated run, another branch, another trigger or another repository', async () => {
    await refused({ env: { GITHUB_RUN_ATTEMPT: '2' } }, /start a new run/);
    for (const env of [{ GITHUB_REF: 'refs/heads/x' }, { GITHUB_EVENT_NAME: 'push' }, { GITHUB_REPOSITORY: 'a/b' }]) await refused({ env }, /only by hand from main/);
  });
  test('the image changed between the approval and the write', async () => {
    for (const f of [BUNDLE, NOTES, CHANGES, sbomName(TAG)]) await refused({ spoil: (d) => appendFileSync(join(d, f), 'x') }, /not the approved file/);
    await refused({ spoil: (d) => writeFileSync(join(d, 'extra'), 'x') }, /other files/);
    await refused({ spoil: (d) => rmSync(join(d, MANIFEST)) }, /no manifest/);
    // the whole image replaced by a consistent other one: only the comparison of the fingerprint sees it
    await refused({ spoil: (d) => { writeFileSync(join(d, NOTES), 'other\n'); sealImage(d, { tag: TAG, source: SOURCE, publicMain: BASE, commit: sealed.commit, tagObject: sealed.tagObject }); } }, /another fingerprint/);
    for (const RELEASE_FINGERPRINT of ['', undefined]) await refused({ env: { RELEASE_FINGERPRINT } }, /fingerprint is missing/);
    await refused({ env: { RELEASE_COMMIT: 'd'.repeat(40) } }, /another version or commit/);
  });
  test('a bundle with another commit or tag than the approved manifest names', async () => {
    for (const other of [{ commit: BASE }, { tagObject: BASE }]) {
      const manifest = { tag: TAG, source: SOURCE, publicMain: BASE, commit: sealed.commit, tagObject: sealed.tagObject, ...other };
      const copy = mkdtempSync(join(tmpdir(), 'rel-img-'));
      try {
        cpSync(image, copy, { recursive: true });
        await refused({ env: { RELEASE_FINGERPRINT: sealImage(copy, manifest) }, spoil: (d) => sealImage(d, manifest) }, /another commit or tag/);
      } finally { rmSync(copy, { recursive: true, force: true }); }
    }
  });
  test('git signs in by a header for github.com only, and the commands before the write see neither the key nor the own token', async () => {
    const envs = [];
    const r = await tryPublish({ run: (cmd, args, o) => { envs.push(o.env); return execFileSync(cmd, args, { encoding: 'utf8', ...o }); } });
    assert.equal(r.error, null);
    assert.ok(envs.length >= 3 && envs.every((e) => e && !('RELEASE_APP_PRIVATE_KEY' in e) && !('GITHUB_TOKEN' in e)));
    const headerFor = (url) => { try { return execFileSync('git', ['config', '--get-urlmatch', 'http.extraheader', url], { cwd: root, encoding: 'utf8', env: r.chains[0].env }).trim(); } catch { return ''; } };
    assert.equal(headerFor(`https://github.com/${PUBLIC_REPO}.git`), `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`);
    assert.equal(headerFor('https://example.com/a/b.git'), '');
  });
  test('the push replaces only the approved public main: a change that came after the check stays', async () => {
    const push = (await tryPublish()).chains[0].commands.find((c) => c.endsWith(' origin main'));
    assert.equal(push, `git push --force-with-lease=main:${BASE} origin main`);
    const [remote, old, next] = ['remote.git', 'old', 'next'].map((d) => join(root, d));
    git(root, 'init', '-q', '--bare', remote);
    for (const [d, version] of [[old, '1.2.1'], [next, '1.2.2']]) { mkdirSync(d); writeFileSync(join(d, 'a.txt'), version); makeSnapshotRepo(d, version, '2026-12-27T12:00:00+00:00'); git(d, 'remote', 'add', 'origin', remote); }
    git(old, 'push', '-q', 'origin', 'main');
    const approved = git(old, 'rev-parse', 'HEAD');
    const write = (lease) => execFileSync('git', push.replace(BASE, lease).split(' ').slice(1), { cwd: next, env: cleanGitEnv(), stdio: 'pipe' });
    assert.throws(() => write(BASE), /stale info/);
    assert.equal(git(remote, 'rev-parse', 'main'), approved, 'nothing was overwritten');
    write(approved);
    assert.equal(git(remote, 'rev-parse', 'main'), git(next, 'rev-parse', 'HEAD'));
  });
  test('the tag exists already, or the public repository moved', async () => {
    await refused({ pub: { tags: [{ ref: `refs/tags/${TAG}` }] } }, /never moved/);
    await refused({ pub: { tags: http(502) } }, /HTTP 502/);
    await refused({ pub: { base: 'e'.repeat(40) } }, /start a new run/);
    assert.equal((await tryPublish({ pub: { tags: [{ ref: `refs/tags/${TAG}0` }] } })).error, null, 'v1.2.30 is another tag');
  });
  test('missing key or app: one sentence says what to set', async () => {
    await refused({ env: { RELEASE_APP_PRIVATE_KEY: '' } }, /secret RELEASE_APP_PRIVATE_KEY of the environment release/);
    await refused({ env: { RELEASE_APP_ID: '' } }, /variable RELEASE_APP_ID/);
  });
  test('a failed command, another public tag and an unlocked release are red; the token is never in the message', async () => {
    const failed = await tryPublish({ chain: () => { throw new Error(`git ${TOKEN}`); } });
    assert.match(failed.error, /do not repeat the run/);
    assert.ok(!failed.error.includes(TOKEN));
    assert.match((await tryPublish({ pub: { published: BASE } })).error, /not the approved one/);
    assert.match((await tryPublish({ pub: { immutable: false } })).error, /not locked/);
  });
});

describe('prepare', () => {
  /** Runs `prepare`; the scripts are recorded, git answers from the small snapshot. */
  async function tryPrepare({ env = {}, dev, pub, inMain = true, notes = true } = {}) {
    const temp = mkdtempSync(join(tmpdir(), 'rel-pre-'));
    const scripts = [];
    const asked = [];
    try {
      const run = (_, args, { cwd }) => {
        if (args[0] === 'merge-base') { if (!inMain) throw new Error('exit 1'); return ''; }
        if (args[0] === 'show') { if (!notes) throw new Error('exit 128'); return '## Pro uživatele\n- x\n'; }
        if (args[0] === 'worktree') return '';
        return execFileSync('git', args, { cwd, encoding: 'utf8', env: cleanGitEnv() });
      };
      const show = (_, args) => {
        scripts.push(args);
        if (args[0].endsWith('publish-public.mjs')) { cpSync(join(root, 'snapshot'), args[args.indexOf('--out') + 1], { recursive: true }); writeFileSync(join(temp, 'release', sbomName(TAG)), '{}'); }
      };
      const error = await prepare(envOf(temp, env), { dev: devApi({ ...dev, seen: asked }), pub: pubApi(pub), run, show }).then(() => null, (e) => e.message);
      const read = (f) => { try { return readFileSync(join(temp, f), 'utf8'); } catch { return ''; } };
      return { error, scripts, asked, output: read('output'), summary: read('summary') };
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }
  const stops = async (o, re) => { const r = await tryPrepare(o); assert.match(r.error ?? 'PREPARED', re); assert.deepEqual([r.scripts.length, r.output], [0, ''], 'nothing was built'); };

  test('runs the scripts of docs/vydani.md in their order and shows the files, the size and the fingerprint', async () => {
    const r = await tryPrepare({ pub: { tree: [{ path: 'old.txt', mode: '100644', type: 'blob', sha: BASE }] } });
    assert.equal(r.error, null);
    assert.deepEqual(r.scripts.map((a) => a[0].split('/').at(-1)), ['tag.mjs', 'publish-public.mjs', 'verify-pin.mjs', 'sbom.mjs']);
    assert.ok(r.scripts[1].includes('--verify') && !r.scripts[1].includes('--skip-live-test'));
    const valueOf = (args, name) => args[args.indexOf(name) + 1];
    assert.equal(valueOf(r.scripts[0], '--sha'), SOURCE, 'the plan judges the commit of the input');
    assert.equal(valueOf(r.scripts[1], '--from'), SOURCE, 'the snapshot is made of the commit of the input');
    const ci = new URL(r.asked.find((p) => p.includes('/workflows/ci.yml/runs')), 'https://api.github.com').searchParams;
    assert.deepEqual([ci.get('head_sha'), ci.get('branch'), ci.get('event')], [SOURCE, 'main', 'push']);
    const fingerprint = /^fingerprint=([0-9a-f]{64})\n$/.exec(r.output)[1];
    for (const s of [fingerprint, SOURCE, 'A a.txt', 'D old.txt', 'size:']) assert.ok(r.summary.includes(s), s);
  });
  test('switched off, a commit outside main, red or unfinished CI, an existing tag, no notes', async () => {
    await stops({ env: { RELEASE_WORKFLOW: 'off' } }, /is off/);
    await stops({ inMain: false }, /is not in main/);
    const ci = (o) => ({ dev: { ci: o ? [{ ...GREEN, ...o }] : [] } });
    for (const o of [{ conclusion: 'failure' }, { conclusion: 'skipped' }, { status: 'in_progress', conclusion: null }, { head_sha: BASE }, { head_branch: 'x' }, { event: 'pull_request' }, null]) await stops(ci(o), /is not green/);
    await stops({ pub: { tags: [{ ref: `refs/tags/${TAG}` }] } }, /never moved/);
    await stops({ notes: false }, /no release notes docs\/vydani\/v1\.2\.3\.md/);
  });
  test('without required reviewers it stops before the build, so nobody waits for an approval that would not come', async () => {
    await stops({ dev: { environment: { ...PROTECTED, protection_rules: [] } } }, /GitHub Enterprise/);
    await stops({ env: { RELEASE_APP_ID: '' } }, /RELEASE_APP_ID/);
  });
  test('the person is told about self-approval and about changed workflows', async () => {
    const own = { ...PROTECTED, protection_rules: [{ type: 'required_reviewers', prevent_self_review: false, reviewers: [{ type: 'User', reviewer: { login: 'starter' } }] }] };
    const r = await tryPrepare({ dev: { environment: own }, pub: { tree: [{ path: '.github/workflows/x.yml', mode: '100644', type: 'blob', sha: BASE }] } });
    assert.match(r.summary, /may also approve it/);
    assert.match(r.summary, /Workflows write/);
  });
});

test('input: only a plain version and a full commit; a value for the shell is refused', () => {
  for (const [k, v] of [['RELEASE_VERSION', '1.2'], ['RELEASE_VERSION', '1.2.3; id'], ['RELEASE_VERSION', '$(id)'], ['RELEASE_COMMIT', 'main'], ['RELEASE_COMMIT', 'abc1234'], ['RUNNER_TEMP', '/tmp/a b'], ['RUNNER_TEMP', '/tmp/$(id)']]) {
    assert.throws(() => inputOf(envOf('/tmp/x', { [k]: v })), undefined, `${k}=${v}`);
  }
});

test('the token: one repository, contents only; a wrong installation is one clear sentence', async () => {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push({ url, body: o.body && JSON.parse(o.body) }); return url.endsWith('/installation') ? Response.json({ id: 9 }) : Response.json({ token: TOKEN, expires_at: '2099-01-01T00:00:00Z', permissions: { contents: 'write', metadata: 'read' } }); };
  assert.equal(await publicToken({ appId: '42', key, fetchImpl }), TOKEN);
  assert.ok(calls[0].url.endsWith(`/repos/${PUBLIC_REPO}/installation`));
  assert.deepEqual(calls[1].body, { repositories: [PUBLIC_REPO.split('/')[1]], permissions: { contents: 'write' } });
  assert.deepEqual(TOKEN_PERMISSIONS, { contents: 'write' });
  await assert.rejects(publicToken({ appId: '42', key, fetchImpl: async () => new Response('', { status: 404 }) }), /not installed on/);
});

test('the list of changes: modes count, a cut public tree is refused, a file name cannot leave the code block', () => {
  assert.deepEqual(changesOf({ a: '1 x', b: '1 x', c: '1 x' }, { b: '2 x', c: '1 x', d: '1 x' }), ['D a', 'M b', 'A d']);
  assert.deepEqual(treeOfGit('100644 blob abc\ta b.txt\0'), { 'a b.txt': '100644 abc' });
  assert.throws(() => treeOfApi({ tree: [], truncated: true }), /whole/);
  assert.throws(() => treeOfApi(null), /whole/);
  const s = summaryOf({ tag: TAG, source: SOURCE, fingerprint: 'f', bytes: 1, count: 1, changes: ['A x```\n# y', ...Array(400).fill('A z')] });
  assert.equal(s.match(/```/g).length, 2);
  assert.match(s, /… 101 more/);
});

test('the plan of the release does not wait for the release that runs it, any other check still counts', () => {
  const runs = [{ name: 'test', conclusion: 'success' }, { name: RELEASE_CHECKS[0], conclusion: null }, { name: RELEASE_CHECKS[1], conclusion: 'failure' }];
  assert.equal(stateOfRuns(conclusionsOf(runs)).state, 'green');
  assert.equal(stateOfRuns(conclusionsOf([...runs, { name: 'deploy', conclusion: null }])).state, 'unknown');
  assert.equal(stateOfRuns(conclusionsOf(runs.slice(1))).state, 'unknown', 'only release jobs = nothing is known');
});

test('main: an unknown step is refused, a refusal is one error line and exit 1', async () => {
  const lines = [];
  assert.equal(await main([], {}, (l) => lines.push(l)), 2);
  assert.equal(await main(['publish'], {}, (l) => lines.push(l)), 1);
  assert.match(lines.at(-1), /^::error::releasing from GitHub is off/);
});
