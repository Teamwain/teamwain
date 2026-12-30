// T52a (#586): the staging of a PR preview (links, forbidden folders, size, the service worker with its own cache name), the gate, and the writing into the branch `teamwain-previews`
// (against a real local bare repository: new branch, replace, unchanged, a lost race is retried).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gateDecision, main } from '../lib/preview-run.mjs';
import { PREVIEW_BRANCH, STAGE_DIR, listSite, patchServiceWorker, previewBase, previewCachePrefix, previewsEnabled, prNumber, stagePreview } from '../lib/preview.mjs';
import { authEnv, publishPreview, realGit, remoteUrl } from '../lib/preview-publish.mjs';

const tmp = (p = 'prev-') => mkdtempSync(join(tmpdir(), p));
const put = (r, rel, text = 'x') => { mkdirSync(join(r, rel, '..'), { recursive: true }); writeFileSync(join(r, rel), text); };
const STARTER_SW = "const CACHE_VERSION = 'v1';\nconst CACHE = `app-shell-${CACHE_VERSION}`;\nkeys.filter((k) => k.startsWith('app-shell-') && k !== CACHE)";
const build = (extra = {}) => { const r = tmp(); put(r, 'dist/index.html', '<html></html>'); put(r, 'dist/assets/a.js', 'a'); for (const [k, v] of Object.entries(extra)) put(r, `dist/${k}`, v); return r; };
const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };

describe('names and switches', () => {
  test('a pull request number is plain digits; the base and the cache prefix are per PR; previews are on unless app.previews is false', () => {
    assert.equal(prNumber('586'), '586');
    for (const bad of ['0', '01', '-1', '1; rm', '', undefined, '12345678901', '../1']) assert.equal(prNumber(bad), null, String(bad));
    assert.equal(previewBase('my-app', '7'), '/my-app/preview/pr-7/');
    assert.equal(previewCachePrefix('7'), 'preview-pr-7-shell-');
    assert.ok(!previewCachePrefix('7').startsWith('app-shell-'), 'must not match the production cache cleanup');
    assert.equal(previewsEnabled({}), true);
    assert.equal(previewsEnabled({ app: { previews: true } }), true);
    assert.equal(previewsEnabled({ app: { previews: false } }), false);
  });
  test('gate: no config = off (green); web-pwa / web-auth on; another profile or previews:false off', () => {
    assert.equal(gateDecision(null).on, false);
    assert.equal(gateDecision({}).on, true, 'the default profile is web-pwa');
    assert.equal(gateDecision({ app: { profile: 'web-auth' } }).on, true);
    for (const profile of ['expo', 'flutter', 'python-data', 'ios-swift']) assert.equal(gateDecision({ app: { profile } }).on, false, profile);
    assert.equal(gateDecision({ app: { profile: 'web-pwa', previews: false } }).on, false);
  });
});

describe('stagePreview', () => {
  test('copies the build, never the original; the starter service worker gets a cache name that production never touches', () => {
    const r = build({ 'sw.js': STARTER_SW });
    const res = stagePreview({ root: r, dir: 'dist', number: '12' });
    assert.equal(res.ok, true); assert.equal(res.sw, 'patched'); assert.equal(res.files, 3);
    const staged = readFileSync(join(r, STAGE_DIR, 'sw.js'), 'utf8');
    assert.ok(!staged.includes('app-shell-'));
    assert.equal(staged.split('preview-pr-12-shell-').length - 1, 2, 'the name AND the cleanup filter changed together');
    assert.equal(readFileSync(join(r, 'dist', 'sw.js'), 'utf8'), STARTER_SW, 'the build folder is untouched');
  });
  test('a service worker that is not the starter one is removed (never installed with unknown cache names); no worker = none', () => {
    const r = build({ 'sw.js': 'self.addEventListener("fetch", () => {})', 'service-worker.js': 'x' });
    assert.equal(stagePreview({ root: r, dir: 'dist', number: '3' }).sw, 'removed');
    assert.ok(!existsSync(join(r, STAGE_DIR, 'sw.js')) && !existsSync(join(r, STAGE_DIR, 'service-worker.js')));
    assert.equal(stagePreview({ root: build(), dir: 'dist', number: '3' }).sw, 'none');
    const s = tmp(); put(s, 'sw.js', STARTER_SW);
    assert.equal(patchServiceWorker(s, '9'), 'patched');
  });
  test('nothing to preview (no build folder, no index.html, a folder outside the project) is a result, not an error', () => {
    assert.deepEqual(stagePreview({ root: tmp(), dir: 'dist', number: '1' }), { ok: false, reason: 'missing' });
    const r = tmp(); put(r, 'dist/app.js');
    assert.deepEqual(stagePreview({ root: r, dir: 'dist', number: '1' }), { ok: false, reason: 'noIndex' });
    const o = tmp(); put(o, 'dist/index.html'); const p = tmp(); symlinkSync(o, join(p, 'a'));
    assert.equal(stagePreview({ root: p, dir: 'a/dist', number: '1' }).reason, 'outside');
    const q = tmp(); symlinkSync(o, join(q, 'dist'));
    assert.equal(stagePreview({ root: q, dir: 'dist', number: '1' }).reason, 'missing', 'a link is not a folder and is never followed');
    assert.throws(() => stagePreview({ root: build(), dir: 'dist', number: '1; x' }), /number/);
  });
  test('a link, a forbidden folder or too many files in the build is refused (the build of a PR is not trusted)', () => {
    const l = build(); symlinkSync('/etc/passwd', join(l, 'dist', 'x.txt'));
    assert.throws(() => stagePreview({ root: l, dir: 'dist', number: '1' }), /symbolic link/);
    for (const bad of ['.git/config', '.github/workflows/x.yml', 'node_modules/p/i.js', '.env']) assert.throws(() => stagePreview({ root: build({ [bad]: 'x' }), dir: 'dist', number: '1' }), /never be published/, bad);
    const many = tmp(); for (let i = 0; i < 5; i += 1) put(many, `f${i}.txt`);
    assert.equal(listSite(many).length, 5);
  });
});

describe('publishPreview (a real local bare repository)', () => {
  const remote = () => { const d = tmp('remote-'); git(d, 'init', '-q', '--bare', '-b', 'main'); return d; };
  const site = (text = 'v1') => { const s = tmp('site-'); put(s, 'index.html', text); put(s, 'assets/a.js', 'a'); return s; };
  const files = (bare, ref = PREVIEW_BRANCH) => git(bare, 'ls-tree', '-r', '--name-only', ref).split('\n');

  test('creates the orphan branch, replaces one pr folder, leaves the others, and says unchanged when nothing changed', () => {
    const bare = remote();
    const a = publishPreview({ site: site(), number: '1', url: bare });
    assert.equal(a.status, 'published'); assert.equal(a.path, 'pr-1');
    assert.deepEqual(files(bare), ['pr-1/assets/a.js', 'pr-1/index.html']);
    assert.equal(git(bare, 'rev-list', '--max-parents=0', PREVIEW_BRANCH).split('\n').length, 1, 'an orphan branch: one root, unrelated to any other branch');
    publishPreview({ site: site(), number: '2', url: bare });
    const again = publishPreview({ site: site(), number: '1', url: bare });
    assert.equal(again.status, 'unchanged');
    const changed = site('v2'); put(changed, 'extra.css', 'c');
    assert.equal(publishPreview({ site: changed, number: '1', url: bare }).status, 'published');
    assert.deepEqual(files(bare), ['pr-1/assets/a.js', 'pr-1/extra.css', 'pr-1/index.html', 'pr-2/assets/a.js', 'pr-2/index.html']);
    assert.equal(git(bare, 'show', `${PREVIEW_BRANCH}:pr-1/index.html`), 'v2');
  });
  test('a replaced preview loses the files the new build no longer has', () => {
    const bare = remote();
    const first = site(); put(first, 'old.js', 'o');
    publishPreview({ site: first, number: '5', url: bare });
    publishPreview({ site: site('n'), number: '5', url: bare });
    assert.ok(!files(bare).includes('pr-5/old.js'));
  });
  test('a lost race (somebody pushed between the fetch and the push) is retried from a fresh fetch and both previews survive', () => {
    const bare = remote();
    publishPreview({ site: site(), number: '1', url: bare });
    let raced = false;
    const racing = (args, o) => {
      if (args[0] === 'push' && !raced) { raced = true; publishPreview({ site: site('other'), number: '9', url: bare }); }
      return realGit(args, o);
    };
    const r = publishPreview({ site: site('mine'), number: '2', url: bare, git: racing });
    assert.equal(r.status, 'published'); assert.ok(raced);
    assert.deepEqual(files(bare).filter((f) => f.endsWith('index.html')), ['pr-1/index.html', 'pr-2/index.html', 'pr-9/index.html']);
  });
  test('a push that keeps being refused fails (never "unchanged"); a site with a link or without index.html is refused before git runs', () => {
    const bare = remote();
    const refuse = (args, o) => (args[0] === 'push' ? { status: 1, stdout: '', stderr: 'remote: denied\n' } : realGit(args, o));
    assert.throws(() => publishPreview({ site: site(), number: '1', url: bare, git: refuse, attempts: 2 }), /refused 2 times: remote: denied/);
    const l = site(); symlinkSync('/etc/passwd', join(l, 'x'));
    let ran = false; const spy = (a, o) => { ran = true; return realGit(a, o); };
    assert.throws(() => publishPreview({ site: l, number: '1', url: bare, git: spy }), /symbolic link/);
    const noIndex = tmp(); put(noIndex, 'a.js');
    assert.throws(() => publishPreview({ site: noIndex, number: '1', url: bare, git: spy }), /index\.html/);
    assert.throws(() => publishPreview({ site: site(), number: 'x', url: bare, git: spy }), /number/);
    assert.equal(ran, false);
  });
  test('the scratch repository is removed afterwards; the remote url and the credential are checked / kept out of the arguments', () => {
    // A private scratch parent: the system temp folder is shared with test files running in parallel (preview-bundle also publishes),
    // so counting `teamwain-preview-*` there raced on the self-hosted runner (18. 12. 2026).
    const scratch = tmp('scratch-');
    publishPreview({ site: site(), number: '1', url: remote(), tmp: scratch });
    assert.deepEqual(readdirSync(scratch), []);
    assert.equal(remoteUrl('https://github.com', 'o/r'), 'https://github.com/o/r.git');
    for (const [s, r] of [['http://github.com', 'o/r'], ['https://u:p@github.com', 'o/r'], ['https://github.com/x', 'o/r'], ['https://github.com', 'o/r/x'], ['https://github.com', '../r'], ['nope', 'o/r']]) assert.throws(() => remoteUrl(s, r), undefined, `${s} ${r}`);
    const a = authEnv('https://github.com/o/r.git', 'tok');
    assert.equal(a.GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader');
    assert.match(a.GIT_CONFIG_VALUE_0, /^AUTHORIZATION: basic /);
    assert.equal(Buffer.from(a.basic, 'base64').toString(), 'x-access-token:tok');
  });
});

describe('the task (main)', () => {
  const io = (env = {}, extra = {}) => { const lines = []; const errs = []; return { lines, errs, io: { env, log: (l) => lines.push(l), err: (l) => errs.push(l), ...extra } }; };
  test('usage errors exit 2; publish needs the number, the site and the token', () => {
    for (const argv of [[], ['--which=nope'], ['--which=publish'], ['--which=publish', '--number=1', '--site=s'], ['--which=stage']]) { const c = io(); assert.equal(main(argv, c.io), 2, argv.join(' ')); }
  });
  test('gate and stage in a project folder: outputs on / ok, a notice (never a failure) when there is nothing to do', () => {
    const r = tmp(); const out = join(r, 'out.txt'); writeFileSync(out, '');
    const base = { GITHUB_OUTPUT: out, GITHUB_REPOSITORY: 'o/app' };
    let c = io(base); assert.equal(main(['--which=gate', `--config=${join(r, 'teamwain.config.json')}`, '--github-output'], c.io), 0);
    assert.equal(readFileSync(out, 'utf8').trim(), 'on=false'); assert.match(c.lines[0], /::notice::.*no teamwain\.config\.json/);
    const cfg = { schemaVersion: 1, project: { repo: 'o/app', defaultBranch: 'main', timezone: 'Europe/Prague' }, app: { profile: 'expo' } };
    writeFileSync(join(r, 'teamwain.config.json'), JSON.stringify(cfg));
    writeFileSync(out, ''); c = io(base);
    assert.equal(main(['--which=stage', '--number=4', `--config=${join(r, 'teamwain.config.json')}`, '--github-output'], c.io), 0);
    assert.equal(readFileSync(out, 'utf8').trim(), 'ok=false');
  });
  test('publish passes the checked url, the masked credential in the env of git (not in an argument), and writes the sha and status outputs', () => {
    const out = join(tmp(), 'o.txt'); writeFileSync(out, '');
    let seen; const c = io({ GH_TOKEN: 'tok', GITHUB_REPOSITORY: 'o/r', GITHUB_SERVER_URL: 'https://github.com', GITHUB_OUTPUT: out }, { publish: (o) => { seen = o; return { status: 'published', sha: 'a'.repeat(40), path: 'pr-4', files: 2 }; } });
    assert.equal(main(['--which=publish', '--number=4', '--site=preview-site', '--github-output'], c.io), 0);
    assert.equal(seen.url, 'https://github.com/o/r.git'); assert.equal(seen.number, '4');
    assert.ok(!JSON.stringify(seen.env).includes('"basic"') && seen.env.GIT_CONFIG_VALUE_0.startsWith('AUTHORIZATION: basic '));
    assert.ok(c.lines.some((l) => l.startsWith('::add-mask::')));
    assert.equal(readFileSync(out, 'utf8').trim(), `sha=${'a'.repeat(40)}\nstatus=published`);
    assert.ok(!c.lines.join('\n').includes(Buffer.from('x-access-token:tok').toString('base64').slice(5)) || c.lines[0].startsWith('::add-mask::'));
    const bad = io({ GH_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_SERVER_URL: 'http://evil' }, { publish: () => assert.fail('must not run') });
    assert.equal(main(['--which=publish', '--number=4', '--site=s'], bad.io), 1);
  });
});
