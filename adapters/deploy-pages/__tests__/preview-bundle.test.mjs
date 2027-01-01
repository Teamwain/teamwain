// T52b (#587): bundling the previews into the Pages site, removing them from the branch, the GitHub steps around them (deploy start, the one comment, the weekly sweep).
// Git runs against a real local bare repository; GitHub is a fake client that records the requests.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { main } from '../lib/preview-run.mjs';
import { PREVIEW_BRANCH, previewUrl } from '../lib/preview.mjs';
import { publishPreview, realGit, removePreviews } from '../lib/preview-publish.mjs';
import { BUNDLE_TARGET, bundlePreviews, fetchPreviews, previewNumbers } from '../lib/preview-bundle.mjs';
import { COMMENT_MARKER, dispatchDeploy, openPrNumbers, previewNotes, safeRef, upsertComment } from '../lib/preview-announce.mjs';

const tmp = (p = 'b-') => mkdtempSync(join(tmpdir(), p));
const put = (r, rel, text = 'x') => { mkdirSync(join(r, rel, '..'), { recursive: true }); writeFileSync(join(r, rel), text); };
const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const remote = () => { const d = tmp('remote-'); git(d, 'init', '-q', '--bare', '-b', 'main'); return d; };
const site = (text = 'v1') => { const r = tmp('site-'); put(r, 'index.html', text); put(r, 'assets/a.js', 'a'); return r; };
const files = (bare) => git(bare, 'ls-tree', '-r', '--name-only', PREVIEW_BRANCH).split('\n');
const hasBranch = (bare) => spawnSync('git', ['rev-parse', '--verify', '-q', PREVIEW_BRANCH], { cwd: bare }).status === 0;

describe('previewUrl', () => {
  test('github.io address of the repository, the root of a user site, or the custom domain', () => {
    assert.equal(previewUrl({ repo: 'Acme/my-app', number: '7' }), 'https://acme.github.io/my-app/preview/pr-7/');
    assert.equal(previewUrl({ repo: 'Anna/anna.github.io', number: '7' }), 'https://anna.github.io/preview/pr-7/');
    assert.equal(previewUrl({ repo: 'o/app', domain: 'app.example.com', number: '12' }), 'https://app.example.com/preview/pr-12/');
  });
});

describe('removePreviews (a real local bare repository)', () => {
  test('deletes only the folders asked for; a folder that is not there, or a missing branch, is "unchanged" and nothing is created', () => {
    const bare = remote();
    assert.deepEqual(removePreviews({ numbers: ['1'], url: bare }), { status: 'unchanged', sha: '', removed: [] });
    assert.equal(hasBranch(bare), false, 'a missing branch is never created by a removal');
    publishPreview({ site: site(), number: '1', url: bare }); publishPreview({ site: site(), number: '2', url: bare });
    const r = removePreviews({ numbers: ['1', '5'], url: bare });
    assert.equal(r.status, 'published'); assert.deepEqual(r.removed, ['pr-1']);
    assert.deepEqual(files(bare), ['pr-2/assets/a.js', 'pr-2/index.html']);
    assert.equal(removePreviews({ numbers: ['1'], url: bare }).status, 'unchanged');
    assert.throws(() => removePreviews({ numbers: ['../x'], url: bare }), /number/);
    assert.deepEqual(files(bare), ['pr-2/assets/a.js', 'pr-2/index.html']);
  });
  test('a lost race on the removal is retried from a fresh fetch (the other preview survives)', () => {
    const bare = remote();
    publishPreview({ site: site(), number: '1', url: bare });
    let raced = false;
    const racing = (args, o) => { if (args[0] === 'push' && !raced) { raced = true; publishPreview({ site: site('o'), number: '9', url: bare }); } return realGit(args, o); };
    assert.equal(removePreviews({ numbers: ['1'], url: bare, git: racing }).status, 'published');
    assert.deepEqual(files(bare).filter((f) => f.endsWith('index.html')), ['pr-9/index.html']);
  });
});

describe('fetchPreviews + bundlePreviews', () => {
  test('no branch yet = null (the site stays as it is); with a branch the folders land in <site>/preview/ and nothing of git comes along', () => {
    const bare = remote();
    assert.equal(fetchPreviews({ url: bare }), null);
    publishPreview({ site: site('a'), number: '3', url: bare }); publishPreview({ site: site('b'), number: '12', url: bare });
    const f = fetchPreviews({ url: bare });
    const s = tmp('out-'); put(s, 'index.html', 'production');
    try {
      assert.deepEqual(previewNumbers(f.dir), ['12', '3'], 'newest first');
      const r = bundlePreviews({ site: s, src: f.dir });
      assert.equal(r.status, 'bundled'); assert.deepEqual(r.bundled, ['pr-12', 'pr-3']);
      assert.equal(readFileSync(join(s, BUNDLE_TARGET, 'pr-12', 'index.html'), 'utf8'), 'b');
      assert.equal(readFileSync(join(s, 'index.html'), 'utf8'), 'production', 'production files are never touched');
      assert.ok(!existsSync(join(s, BUNDLE_TARGET, '.git')) && !existsSync(join(f.dir, '.git')));
    } finally { f.drop(); }
    assert.ok(!existsSync(f.dir), 'the scratch folder is removed');
  });
  test('a bad folder is skipped with a reason and never blocks the others: a link, no index.html, a forbidden name, names that are not pr-<N>', () => {
    const src = tmp('src-');
    put(src, 'pr-1/index.html'); put(src, 'pr-2/a.js'); put(src, 'pr-3/index.html'); put(src, 'pr-3/node_modules/x.js'); put(src, 'pr-4/index.html');
    mkdirSync(join(src, 'pr-5')); put(src, 'pr-5/index.html'); symlinkSync('/etc/passwd', join(src, 'pr-5', 'link'));
    put(src, 'other/index.html'); put(src, 'pr-01/index.html'); put(src, 'pr-x/index.html'); put(src, 'README.md');
    symlinkSync(join(src, 'pr-1'), join(src, 'pr-6'));
    const s = tmp('out-');
    const r = bundlePreviews({ site: s, src });
    assert.deepEqual(r.bundled, ['pr-4', 'pr-1']);
    assert.deepEqual(r.skipped.map((x) => x.name).sort(), ['pr-2', 'pr-3', 'pr-5']);
    assert.match(r.skipped.find((x) => x.name === 'pr-5').reason, /symbolic link/); assert.match(r.skipped.find((x) => x.name === 'pr-2').reason, /index\.html/);
    assert.deepEqual(readdirSync(join(s, BUNDLE_TARGET)).sort(), ['pr-1', 'pr-4'], 'a rejected folder leaves nothing behind');
  });
  test('the total size is capped (newest first); a build with its own `preview` path is never touched; no previews = no change', () => {
    const src = tmp('src-'); put(src, 'pr-1/index.html', 'aaaa'); put(src, 'pr-2/index.html', 'bbbb'); put(src, 'pr-3/index.html', 'cccc');
    const r = bundlePreviews({ site: tmp('out-'), src, maxTotal: 8 });
    assert.deepEqual(r.bundled, ['pr-3', 'pr-2']); assert.deepEqual(r.skipped, [{ name: 'pr-1', reason: 'over the total size cap' }]);
    const own = tmp('out-'); put(own, 'preview/mine.html', 'mine');
    assert.equal(bundlePreviews({ site: own, src }).status, 'exists');
    assert.deepEqual(readdirSync(join(own, 'preview')), ['mine.html']);
    assert.equal(bundlePreviews({ site: tmp('out-'), src: tmp('empty-') }).status, 'none');
  });
});

describe('announce helpers (fake GitHub)', () => {
  const fake = (comments = []) => { const calls = []; return { calls, call: async (m, p, b) => { calls.push([m, p, b]); return null; }, paginate: async (p) => { calls.push(['PAGINATE', p]); return comments; } }; };
  test('safeRef accepts plain branch names only', () => {
    for (const ok of ['main', 'master', 'release/1.2', 'a_b-c.d']) assert.equal(safeRef(ok), ok);
    for (const bad of ['', undefined, '-x', '/main', 'main/', 'a..b', 'a//b', 'a b', 'a;b', 'x\ny', 'a'.repeat(101), '../x', 'a.']) assert.equal(safeRef(bad), null, String(bad));
  });
  test('the deploy starts deploy-pages.yml on the given (default) branch; a bad ref sends nothing', async () => {
    const g = fake();
    assert.equal(await dispatchDeploy(g, 'main'), 'main');
    assert.deepEqual(g.calls, [['POST', '/actions/workflows/deploy-pages.yml/dispatches', { ref: 'main' }]]);
    await assert.rejects(() => dispatchDeploy(g, 'a..b'), /plain branch name/);
    assert.equal(g.calls.length, 1);
  });
  test('one comment: created, then updated when the address changes, left alone when it is the same; a marker written by a person is never edited', async () => {
    let g = fake();
    assert.equal(await upsertComment(g, '4', 'Preview: u'), 'created');
    assert.deepEqual(g.calls.at(-1), ['POST', '/issues/4/comments', { body: `${COMMENT_MARKER}\nPreview: u` }]);
    const mine = { id: 77, user: { login: 'github-actions[bot]' }, body: `${COMMENT_MARKER}\nPreview: u` };
    g = fake([{ id: 5, user: { login: 'someone' }, body: `${COMMENT_MARKER}\nspoof` }, mine]);
    assert.equal(await upsertComment(g, '4', 'Preview: u'), 'same');
    assert.equal(g.calls.length, 1, 'only the listing');
    assert.equal(await upsertComment(g, '4', 'Preview: v'), 'updated');
    assert.deepEqual(g.calls.at(-1), ['PATCH', '/issues/comments/77', { body: `${COMMENT_MARKER}\nPreview: v` }]);
    g = fake([{ id: 5, user: { login: 'someone' }, body: `${COMMENT_MARKER}\nspoof` }]);
    assert.equal(await upsertComment(g, '4', 'x'), 'created', 'the spoofed comment is not touched');
    await assert.rejects(() => upsertComment(g, '0', 'x'), /number/);
  });
  test('the open PRs are read strictly (a cut-off list throws); numbers only', async () => {
    let seen; const g = { paginate: async (p, o) => { seen = [p, o]; return [{ number: 3 }, { number: 8 }, { nonsense: 1 }]; } };
    assert.deepEqual([...(await openPrNumbers(g))].sort(), ['3', '8']);
    assert.deepEqual(seen, ['/pulls?state=open', { strict: true }]);
  });
});

describe('the task steps (main)', () => {
  const ENV = { GH_TOKEN: 't', GITHUB_REPOSITORY: 'o/app', GITHUB_SERVER_URL: 'https://github.com' };
  /** git that talks to the local bare repository instead of github.com */
  const toLocal = (bare) => (args, o) => realGit(args[0] === 'remote' && args[1] === 'add' ? [...args.slice(0, 3), bare] : args, o);
  const io = (extra = {}, env = {}) => { const lines = []; const errs = []; return { lines, errs, io: { env: { ...ENV, ...env }, log: (l) => lines.push(l), err: (l) => errs.push(l), ...extra } }; };
  const cfg = (r, app = {}) => { const f = join(r, 'teamwain.config.json'); writeFileSync(f, JSON.stringify({ schemaVersion: 1, project: { repo: 'o/app', defaultBranch: 'main', timezone: 'Europe/Prague' }, app })); return `--config=${f}`; };

  test('usage: dispatch needs a plain --ref, comment / remove need --number, everything needs the token', async () => {
    for (const argv of [['--which=dispatch'], ['--which=dispatch', '--ref=a..b'], ['--which=comment'], ['--which=remove']]) { const c = io({ makeClient: () => assert.fail('no request') }); assert.equal(await main(argv, c.io), 2, argv.join(' ')); }
    for (const which of ['dispatch', 'comment', 'remove', 'sweep']) assert.equal(await main([`--which=${which}`, '--number=1', '--ref=main'], io({}, { GH_TOKEN: '' }).io), 2, which);
  });
  test('dispatch starts the deploy; a refused request is a failure (the preview would not appear)', async () => {
    const calls = []; const c = io({ makeClient: () => ({ call: async (...a) => { calls.push(a); } }) });
    assert.equal(await main(['--which=dispatch', '--ref=main'], c.io), 0); assert.equal(calls[0][1], '/actions/workflows/deploy-pages.yml/dispatches');
    const bad = io({ makeClient: () => ({ call: async () => { throw new Error('HTTP 403'); } }) });
    assert.equal(await main(['--which=dispatch', '--ref=main'], bad.io), 1); assert.match(bad.errs[0], /403/);
  });
  test('T263: the comment says what the preview shares and works with, in cs, en and de; an app with sign-in also says which database it has, and an older workflow claims nothing', () => {
    const say = (language, profile, PREVIEW_DATABASE) => previewNotes({ config: { project: { language }, app: { profile } }, env: { PREVIEW_DATABASE } });
    for (const [l, real, none, trial] of [['cs', /se skutečnými daty/, /Přihlášení v náhledu nejde/, /zkušební databázi, ne tu skutečnou/], ['en', /with real data/, /Signing in does not work in the preview/, /trial database, not the real one/], ['de', /mit echten Daten/, /Anmeldung funktioniert in der Vorschau nicht/, /Testdatenbank, nicht die echte/]]) {
      for (const p of ['web-pwa', 'web-auth']) assert.match(say(l, p, 'none'), real);
      assert.match(say(l, 'web-auth', 'none'), none); assert.match(say(l, 'web-auth', 'trial'), trial);
      assert.doesNotMatch(say(l, 'web-pwa', 'none'), none);
      assert.doesNotMatch(say(l, 'web-auth', undefined), new RegExp(`${none.source}|${trial.source}`));
      assert.doesNotMatch(say(l, 'web-auth', 'none'), /cli\.|\{\w+\}/);
    }
  });
  test('comment: the address is built from the config (custom domain, language); a failure only warns and the run stays green', async () => {
    const r = tmp('proj-'); const calls = [];
    const c = io({ makeClient: () => ({ paginate: async () => [], call: async (...a) => { calls.push(a); } }) });
    assert.equal(await main(['--which=comment', '--number=4', cfg(r)], c.io), 0);
    assert.match(calls[0][2].body, /https:\/\/o\.github\.io\/app\/preview\/pr-4\//);
    assert.match(calls[0][2].body, /sdílí s appkou[\s\S]*se skutečnými daty/); // T263 (#1597)
    const bad = io({ makeClient: () => ({ paginate: async () => { throw new Error('HTTP 500'); } }) });
    assert.equal(await main(['--which=comment', '--number=4', cfg(r)], bad.io), 0); assert.match(bad.lines[0], /^::warning::.*not written/);
  });
  test('bundle: previews off / no config = nothing bundled (green); a git failure only warns and the production deploy goes on without previews', async () => {
    const r = tmp('proj-'); put(r, 'dist/index.html', 'prod'); const bare = remote();
    publishPreview({ site: site(), number: '2', url: bare });
    const out = join(tmp(), 'o.txt'); writeFileSync(out, '');
    let c = io({ git: toLocal(bare) }, { GITHUB_OUTPUT: out });
    assert.equal(await main(['--which=bundle', '--github-output', cfg(r, { profile: 'web-pwa', previews: false })], c.io), 0);
    assert.equal(readFileSync(out, 'utf8').trim(), 'bundled=0'); assert.ok(!existsSync(join(r, 'dist', 'preview')));
    writeFileSync(out, ''); c = io({ git: toLocal(bare) }, { GITHUB_OUTPUT: out });
    assert.equal(await main(['--which=bundle', '--github-output', cfg(r, { profile: 'web-pwa' })], c.io), 0);
    assert.equal(readFileSync(out, 'utf8').trim(), 'bundled=1'); assert.ok(existsSync(join(r, 'dist', 'preview', 'pr-2', 'index.html')));
    assert.equal(readFileSync(join(r, 'dist', 'index.html'), 'utf8'), 'prod');
    const broken = io({ git: () => ({ status: 1, stdout: '', stderr: 'fatal: boom' }) });
    assert.equal(await main(['--which=bundle', cfg(r, { profile: 'web-pwa' })], broken.io), 0); assert.match(broken.lines.join('\n'), /::warning::.*without them/);
  });
  test('remove: the folder of the closed PR goes, `changed` says whether the site must be deployed again', async () => {
    const bare = remote(); publishPreview({ site: site(), number: '4', url: bare });
    const out = join(tmp(), 'o.txt'); writeFileSync(out, '');
    const run = async () => { writeFileSync(out, ''); const c = io({ git: toLocal(bare) }, { GITHUB_OUTPUT: out }); const code = await main(['--which=remove', '--number=4', '--github-output'], c.io); return { code, out: readFileSync(out, 'utf8').trim() }; };
    assert.deepEqual(await run(), { code: 0, out: 'changed=true' });
    assert.deepEqual(await run(), { code: 0, out: 'changed=false' });
    assert.equal(git(bare, 'ls-tree', '-r', '--name-only', PREVIEW_BRANCH), '', 'the branch is empty now, not deleted');
  });
  test('sweep: deletes only previews of PRs that are not open; an unreadable list of open PRs deletes NOTHING', async () => {
    const bare = remote(); for (const n of ['1', '2', '3']) publishPreview({ site: site(), number: n, url: bare });
    const out = join(tmp(), 'o.txt'); writeFileSync(out, '');
    const failing = io({ git: toLocal(bare), makeClient: () => ({ paginate: async () => { throw new Error('HTTP 502'); } }) }, { GITHUB_OUTPUT: out });
    assert.equal(await main(['--which=sweep', '--github-output'], failing.io), 1);
    assert.equal(files(bare).filter((f) => f.endsWith('index.html')).length, 3, 'nothing was deleted');
    const ok = io({ git: toLocal(bare), makeClient: () => ({ paginate: async () => [{ number: 2 }] }) }, { GITHUB_OUTPUT: out });
    assert.equal(await main(['--which=sweep', '--github-output'], ok.io), 0);
    assert.equal(readFileSync(out, 'utf8').trim(), 'changed=true');
    assert.deepEqual(files(bare).filter((f) => f.endsWith('index.html')), ['pr-2/index.html']);
    const again = io({ git: toLocal(bare), makeClient: () => ({ paginate: async () => [{ number: 2 }] }) }, { GITHUB_OUTPUT: out });
    writeFileSync(out, ''); assert.equal(await main(['--which=sweep', '--github-output'], again.io), 0); assert.equal(readFileSync(out, 'utf8').trim(), 'changed=false');
    const none = io({ git: toLocal(remote()), makeClient: () => ({ paginate: async () => [] }) }); assert.equal(await main(['--which=sweep'], none.io), 0);
  });
});
