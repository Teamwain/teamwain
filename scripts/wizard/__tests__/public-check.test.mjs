// T88n (#1061): only public code is deployed (public-check.mjs) and the Worker says what it runs from (GET /api/version). No network: the "public repo" is a local git repository.
import { describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { cleanGitEnv } from '../../../core/findings/lib/clean-git-env.mjs';
import { ROOT } from './helpers.mjs';
import { harness } from './worker-harness.mjs';
import { CONFIG_VARS, fillConfig } from '../deploy-config.mjs';
import { comparedPaths, decide, localFiles, main, publicFiles } from '../public-check.mjs';
import { siteFiles } from '../stage.mjs';

const WF = readFileSync(join(ROOT, '.github', 'workflows', 'deploy-worker.yml'), 'utf8');
const REASON = 'sign-in is broken for everybody';
const copyOfRepo = () => {
  const dir = mkdtempSync(join(tmpdir(), 'public-check-test-'));
  for (const d of comparedPaths()) cpSync(join(ROOT, d), join(dir, d), { recursive: true, filter: (p) => !p.includes('node_modules') });
  return dir;
};
const released = copyOfRepo();
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: released, stdio: 'ignore', env: cleanGitEnv() });
git('init', '-q'); git('add', '-A', '-f'); git('commit', '-qm', 'release'); git('tag', '-a', 'v1.2.3', '-m', 'v1.2.3');
const readPublic = (tag) => publicFiles(tag, released);
/** The decision for a copy of the released files changed by `edit`. */
const after = (edit, over = {}) => { const root = copyOfRepo(); edit(root); return decide({ root, version: '1.2.3', readPublic, ...over }); };

describe('public-check: what stops the deploy', () => {
  test('the released files pass; files that are not deployed do not matter', () => {
    assert.deepEqual(after(() => {}), { ok: true, isPublic: true, lines: [] });
    assert.equal(after((r) => { appendFileSync(join(r, 'worker/README.md'), 'x'); writeFileSync(join(r, 'worker/test/new.test.mjs'), ''); }).isPublic, true);
  });

  test('one changed character stops, in every deployed place; the name is listed, the content is not', () => {
    for (const f of ['worker/src/app.mjs', 'worker/wrangler.toml', 'worker/package-lock.json', 'worker/migrations/0001_invitations.sql', 'wizard/js/app.js', 'wizard/config.json', 'wizard/soubor.html',
      'deploy/start/prehled/index.html', 'deploy/start/wrangler.toml', 'deploy/start/headers.mjs', 'brand/theme.css', 'locales/en/wizard.json', 'ui/app.css', 'ui/js/render-desk.js', 'core/profiles/select.mjs',
      'core/intake/xlsx/zip.mjs', 'core/redact/patterns.mjs', 'scripts/wizard/stage.mjs', 'scripts/wizard/file-page.mjs']) {
      const text = readFileSync(join(ROOT, f), 'utf8');
      const r = after((root) => writeFileSync(join(root, f), `${text.slice(0, -1)}~`));
      assert.deepEqual(r, { ok: false, isPublic: false, lines: [`changed: ${f}`] });
    }
  });

  test('an extra file stops, also a config that wrangler would prefer and a link', () => {
    for (const f of ['worker/src/extra.mjs', 'worker/wrangler.json', 'wizard/js/extra.js', 'brand/extra.svg', 'deploy/start/prehled/js/extra.js', 'deploy/start/wrangler.json']) assert.deepEqual(after((r) => writeFileSync(join(r, f), '')).lines, [`not public: ${f}`]);
    const linked = after((r) => { rmSync(join(r, 'wizard/app.css')); symlinkSync(join(ROOT, 'wizard/app.css'), join(r, 'wizard/app.css')); });
    assert.deepEqual([linked.ok, linked.lines], [false, ['changed: wizard/app.css']]);
  });

  test('a missing file stops', () => {
    for (const f of ['worker/src/log.mjs', 'brand/theme.css', 'deploy/start/prehled/page.css', 'locales/cs/wizard.json', 'ui/js/keep.js', 'core/profiles/catalog.mjs', 'core/intake/csv.mjs']) {
      const r = after((root) => rmSync(join(root, f)));
      assert.deepEqual([r.ok, r.lines], [false, [`missing here: ${f}`]]);
    }
  });

  test('every file the page is made of is compared; a file of the page that the release does not know stops', () => {
    const local = localFiles(ROOT);
    for (const [from] of siteFiles()) assert.ok(local.has(relative(ROOT, from).split(sep).join('/')), from);
    const older = (tag) => { const m = readPublic(tag); m.delete('ui/js/render-desk.js'); return m; };
    assert.deepEqual(after(() => {}, { readPublic: older }).lines, ['not public: ui/js/render-desk.js']);
  });

  test('a GIT_DIR left by a git hook is not used', () => {
    const before = process.env.GIT_DIR;
    const hookRepo = join(mkdtempSync(join(tmpdir(), 'public-check-hook-')), 'git');
    process.env.GIT_DIR = hookRepo;
    try { assert.ok(readPublic('v1.2.3').size > 0); } finally { if (before === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = before; }
    assert.equal(existsSync(hookRepo), false, 'git wrote into the repository of the hook');
  });

  test('no tag, no GitHub or an empty tag = stop, never "fine"', () => {
    assert.equal(after(() => {}, { version: '9.9.9' }).ok, false);
    assert.equal(after(() => {}, { readPublic: (t) => publicFiles(t, join(released, 'nowhere')) }).ok, false);
    const empty = mkdtempSync(join(tmpdir(), 'public-check-empty-'));
    for (const d of ['worker', 'wizard']) mkdirSync(join(empty, d));
    assert.equal(decide({ root: empty, version: '1.2.3', readPublic: () => new Map() }).ok, false);
  });
});

describe('public-check: an urgent fix', () => {
  const edit = (r) => writeFileSync(join(r, 'worker/src/extra.mjs'), '');
  test('a reason lets it through, also while GitHub is down; it is visible and the code is never called public', () => {
    for (const over of [{}, { readPublic: () => { throw new Error('down'); } }]) {
      const r = after(edit, { reason: REASON, ...over });
      assert.deepEqual([r.ok, r.isPublic], [true, false]);
      assert.ok(r.lines.at(-1).endsWith(`Reason: ${REASON}`));
    }
    assert.equal(after(() => {}, { reason: REASON }).isPublic, false);
  });
  test('fewer than 10 characters (spaces do not count) is no reason; a reason stays on one line', () => {
    assert.equal(after(edit, { reason: 'too short' }).ok, false);
    assert.equal(after(edit, { reason: `fix${' '.repeat(20)}` }).ok, false);
    assert.equal(after(edit, { reason: '   ' }).ok, false);
    assert.ok(!after(edit, { reason: 'urgent fix\n::set-env::x' }).lines.at(-1).includes('\n'));
  });
});

describe('public-check: main() = what the workflow gets', () => {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const run = (readFrom, env = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'public-check-main-'));
    const [GITHUB_ENV, GITHUB_STEP_SUMMARY] = ['env', 'summary'].map((n) => { writeFileSync(join(dir, n), ''); return join(dir, n); });
    const tags = [];
    const quiet = ['log', 'error'].map((n) => mock.method(console, n, () => {})); // an `::error::` line would mark a green CI run
    const code = main({ DEPLOY_COMMIT: 'c0', GITHUB_ENV, GITHUB_STEP_SUMMARY, ...env }, (tag) => { tags.push(tag); return readFrom(); });
    quiet.forEach((m) => m.mock.restore());
    assert.deepEqual(tags, [`v${version}`]);
    return { code, env: readFileSync(GITHUB_ENV, 'utf8'), summary: readFileSync(GITHUB_STEP_SUMMARY, 'utf8') };
  };
  const same = () => localFiles(ROOT);
  const other = () => localFiles(ROOT).set('worker/src/app.mjs', 'other');
  const written = (isPublic) => `BUILD_VERSION=${version}\nBUILD_COMMIT=c0\nBUILD_PUBLIC=${isPublic}\n`;
  test('the same files: 0 and public: true', () => assert.deepEqual(run(same), { code: 0, env: written(true), summary: '' }));
  test('a difference: 1, nothing for the next steps, the file in the summary', () => {
    assert.deepEqual(run(other), { code: 1, env: '', summary: '    changed: worker/src/app.mjs\n\n' });
  });
  test('a difference with a reason: 0, public: false, that very reason in the summary', () => {
    const r = run(other, { UNPUBLISHED_REASON: REASON });
    assert.deepEqual([r.code, r.env], [0, written(false)]);
    assert.ok(r.summary.includes(`Reason: ${REASON}\n`));
  });
});

describe('deploy-worker.yml and the settings', () => {
  const steps = WF.split('      - name: ');
  const at = (name) => steps.findIndex((s) => s.startsWith(name));
  test('the check is the first named step: before the install, the filled settings and every secret; the reason goes through env', () => {
    assert.equal(at('Compare with the public release'), 1);
    assert.ok(!/npm |npx |continue-on-error|\n\s+if:/.test(steps[0].split('  deploy:')[1].split('steps:')[1] + steps[1]));
    assert.match(steps[1], /^ {10}UNPUBLISHED_REASON: \$\{\{ inputs\.unpublished_reason \}\}$/m);
    assert.match(steps[1], /^ {8}run: node scripts\/wizard\/public-check\.mjs$/m);
    assert.equal(WF.split('inputs.unpublished_reason').length, 2);
  });
  test('git holds only placeholders, so what the deploy fills in is no difference', () => {
    const toml = readFileSync(join(ROOT, 'worker/wrangler.toml'), 'utf8');
    for (const n of CONFIG_VARS) assert.ok(toml.includes(`"SET_${n}"`), n);
    const env = { ...Object.fromEntries(CONFIG_VARS.map((n) => [n, 'x'])), BUILD_VERSION: '1.2.3', BUILD_PUBLIC: 'false' };
    assert.match(fillConfig(toml, env).toml, /^BUILD_VERSION = "1\.2\.3"\nBUILD_COMMIT = "x"\nBUILD_PUBLIC = "false"$/m);
  });
  test('the Worker imports nothing from outside worker/, where the check does not look', () => {
    for (const f of readdirSync(join(ROOT, 'worker/src'))) assert.doesNotMatch(readFileSync(join(ROOT, 'worker/src', f), 'utf8'), /(from|import)\s*\(?\s*['"](?!\.\/)/, f);
  });
});

describe('GET /api/version', () => {
  const COMMIT = 'a1'.repeat(20);
  const BUILD = { BUILD_VERSION: '1.2.3', BUILD_COMMIT: COMMIT, BUILD_PUBLIC: 'true' };
  const get = async (env) => { const res = await harness({ env }).req('GET', '/api/version', { origin: null }); return [res.status, await res.json()]; };
  test('exactly three fields, without a sign-in, whatever is switched on or off', async () => {
    for (const s of ['on', 'off']) assert.deepEqual(await get({ ...BUILD, HANDOVER: s, DESK: s, INVITES: s }), [200, { version: '1.2.3', commit: COMMIT, public: true }]);
    assert.deepEqual((await get({ ...BUILD, BUILD_PUBLIC: 'false' }))[1].public, false);
  });
  test('placeholders, missing values and anything of another shape are not repeated and are not public', async () => {
    const nothing = { version: null, commit: null, public: false };
    for (const v of ['SET_BUILD_X', undefined, '', 'secret', `${COMMIT}\n`]) assert.deepEqual(await get({ BUILD_VERSION: v, BUILD_COMMIT: v, BUILD_PUBLIC: v }), [200, nothing]);
  });
});
