// T42 (#511): the wizard (Pages of the public repo) is deployed by every release, independent of the `paths` filter, and the release is done only when the wizard serves the released version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { main, pagesProblems, waitForPages, PAGES_WORKFLOW, VERSION_FILE } from '../check-pages.mjs';
import { pushCommands } from '../publish-public.mjs';
import { PUBLIC_REPO, WIZARD_URL, wizardUrlOf } from '../repos.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const pagesYml = readFileSync(join(ROOT, '.github', 'workflows', PAGES_WORKFLOW), 'utf8');
const code = pagesYml.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const URL_ = 'https://o.github.io/r/wizard/';
/** Fake GET: `{ url: { status, text } }`; anything else = 404. No network in tests. */
const fake = (map) => async (url) => map[url] ?? { status: 404, text: '' };
const site = (version, pageStatus = 200) => fake({ [URL_]: { status: pageStatus, text: '<html>' }, [`${URL_}${VERSION_FILE}`]: { status: 200, text: JSON.stringify({ version }) } });
const quiet = [() => {}, () => {}];

test('pages.yml: the release and a tag push deploy the wizard (no `paths` on them); dispatch and the main push stay', () => {
  const on = /^on:\n([\s\S]*?)\n(?=\S)/m.exec(code)?.[1] ?? '';
  assert.match(on, /^ {2}release:\n {4}types: \[published\]$/m, 'a published Release triggers the deploy');
  const release = /^ {2}release:\n((?: {4}.*\n?)*)/m.exec(on)[1];
  assert.doesNotMatch(release, /paths/, 'the release trigger has no paths filter');
  assert.match(on, /^ {2}push:\n(?: {4}.*\n)*? {4}tags: \['v\*'\]$/m, 'a pushed tag v* triggers the deploy (GitHub does not evaluate paths for tag pushes)');
  assert.match(on, /^ {2}workflow_dispatch:/m, 'by hand (the fallback the check prints)');
  assert.match(on, /^ {4}branches: \[main\]$/m);
  assert.doesNotMatch(on, /pull_request/);
});

test('pages.yml: the build stamps the version the check reads; permissions and WIZARD_PAGES are unchanged', () => {
  assert.match(code, new RegExp(`writeFileSync\\('_site/wizard/${VERSION_FILE.replace('.', '\\.')}'.*require\\('\\./package\\.json'\\)\\.version`));
  assert.ok(code.indexOf('stage.mjs _site/wizard') < code.indexOf(VERSION_FILE), 'stamped after the site is assembled');
  assert.match(code, /^permissions: \{\}$/m);
  assert.match(code, /if: \$\{\{ vars\.WIZARD_PAGES == 'on' \}\}/);
  assert.match(code, / {6}pages: write\n {6}id-token: write/);
});

test('pagesProblems: 200 + the released version = green; 404, a missing stamp, bad JSON and an old version each fail', async () => {
  assert.deepEqual(await pagesProblems({ url: URL_, version: '0.3.0', get: site('0.3.0') }), []);
  assert.match((await pagesProblems({ url: URL_, version: '0.3.0', get: site('0.3.0', 404) })).join(), /answered 404 \(expected 200\)/);
  assert.match((await pagesProblems({ url: URL_, version: '0.3.0', get: fake({ [URL_]: { status: 200, text: '' } }) })).join(), /version\.json answered 404/);
  assert.match((await pagesProblems({ url: URL_, version: '0.3.0', get: fake({ [URL_]: { status: 200, text: '' }, [`${URL_}${VERSION_FILE}`]: { status: 200, text: 'nope' } }) })).join(), /not JSON/);
  assert.match((await pagesProblems({ url: URL_, version: '0.3.0', get: site('0.2.9') })).join(), /serves version 0\.2\.9, the release is 0\.3\.0/);
  assert.match((await pagesProblems({ url: URL_, version: '0.3.0', get: async () => { throw new Error('offline'); } })).join(), /answered nothing/);
});

test('waitForPages: retries until the deploy finishes, gives up after `tries`', async () => {
  let n = 0;
  const later = async (url) => (++n > 2 ? site('1.0.0')(url) : { status: 404, text: '' });
  const slept = [];
  assert.deepEqual(await waitForPages({ url: URL_, version: '1.0.0', get: later, tries: 5, waitMs: 7, sleep: async (ms) => slept.push(ms) }), []);
  assert.deepEqual(slept, [7, 7]);
  const none = await waitForPages({ url: URL_, version: '1.0.0', get: site('0.9.0'), tries: 3, waitMs: 0, sleep: async () => {} });
  assert.equal(none.length, 1);
});

test('CLI: green = exit 0; red = exit 1 with "NOT done" and the dispatch command; no tag = exit 1', async () => {
  const out = [];
  assert.equal(await main(['--tag', 'v0.3.0', '--url', URL_, '--tries', '1'], (l) => out.push(l), () => {}, { get: site('0.3.0') }), 0);
  assert.match(out.join('\n'), /answers 200 and serves 0\.3\.0/);
  const err = [];
  assert.equal(await main(['--tag', 'v0.3.0', '--url', URL_, '--tries', '1', '--repo', 'o/r'], () => {}, (l) => err.push(l), { get: site('0.2.0') }), 1);
  assert.match(err.join('\n'), /NOT done/);
  assert.ok(err.includes(`  gh workflow run ${PAGES_WORKFLOW} --repo o/r --ref main`));
  assert.equal(await main(['--url', URL_], ...quiet, { get: site('0.3.0') }), 1);
});

test('the wizard URL comes from the public repo; the release commands end with the wizard check (the step the owner really runs)', () => {
  assert.equal(WIZARD_URL, wizardUrlOf(PUBLIC_REPO));
  assert.equal(wizardUrlOf('o/r'), URL_);
  const pub = pushCommands({ out: '/o', tag: 'v0.3.0', major: 'v0', repo: PUBLIC_REPO, notes: '/n.md', sbom: '/s.json' });
  assert.match(pub.at(-1), /node scripts\/release\/check-pages\.mjs --tag v0\.3\.0$/);
  assert.ok(pub.at(-3).startsWith('gh release create v0.3.0'), 'checked after the Release exists');
  const other = pushCommands({ out: '/o', tag: 'v0.3.0', major: 'v0', repo: 'o/r', notes: '/n.md', sbom: '/s.json' });
  assert.match(other.at(-1), /--repo o\/r --url https:\/\/o\.github\.io\/r\/wizard\/$/);
});
