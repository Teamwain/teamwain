// T10j (#284): the step "pages" of the wizard, the checklist item `step-pages` and the optional item `github-token`. OFFLINE (fake gh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installItems, itemText, verifyItems } from '../checklist.mjs';
import { STEPS, runSteps } from '../steps/index.mjs';
import { pagesStep } from '../steps/pages.mjs';
import { ghApi } from '../steps/exec.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { fakeGithub } from './fake-gh.mjs';

const cfg = (deploy = 'pages') => ({ adapters: { deploy }, project: { repo: 'acme/demo', defaultBranch: 'main' } });
const ctx = (f, o = {}) => ({ exec: f.exec, repo: 'acme/demo', config: cfg(), confirm: async () => true, lang: 'en', ...o });
const posts = (f) => f.calls.filter((c) => c.cmd === 'gh' && c.args.includes('POST') && /\/pages$/.test(c.args[3] ?? ''));

test('the step is registered (before `files`), and only `deploy: pages` does anything', async () => {
  assert.ok(STEPS.map((s) => s.id).indexOf('pages') < STEPS.map((s) => s.id).indexOf('files'));
  const f = fakeGithub();
  const r = await pagesStep.apply(ctx(f, { config: cfg('none') }));
  assert.equal(r.status, 'nochange');
  assert.equal(f.calls.length, 0, 'no call at all for another deploy adapter');
});

test('Pages off: it asks, switches them on with the source "GitHub Actions" and says done', async () => {
  const f = fakeGithub();
  const asked = [];
  const r = await pagesStep.apply(ctx(f, { confirm: async (q) => { asked.push(q); return true; } }));
  assert.equal(r.status, 'done');
  assert.equal(asked.length, 1);
  assert.equal(f.st.pages.build_type, 'workflow');
  assert.equal(posts(f).length, 1);
});

test('Pages already on = nochange, no write; another source is the project\'s own choice: never switched, a manual note names the page', async () => {
  const on = fakeGithub({ pages: { build_type: 'workflow', html_url: 'https://acme.github.io/demo/' } });
  assert.equal((await pagesStep.apply(ctx(on))).status, 'nochange');
  assert.equal(posts(on).length, 0);
  const other = fakeGithub({ pages: { build_type: 'legacy' } });
  const r = await pagesStep.apply(ctx(other));
  assert.equal(r.status, 'nochange');
  assert.equal(posts(other).length, 0);
  assert.equal(other.st.pages.build_type, 'legacy');
  assert.match(r.manual[0], /settings\/pages/);
});

test('403 on the write = manual with the settings URL (never failed); declined = skipped with the same manual line; works with `yes`-less confirm too', async () => {
  const f = fakeGithub({ forbidden: [/\/pages$/] });
  const r = await pagesStep.apply(ctx(f));
  assert.equal(r.status, 'manual');
  assert.match(r.manual[0], /https:\/\/github\.com\/acme\/demo\/settings\/pages/);
  const d = await pagesStep.apply(ctx(fakeGithub(), { confirm: async () => false }));
  assert.equal(d.status, 'skipped');
  assert.match(d.manual[0], /settings\/pages/);
  // through the runner: a refusal of the READ (a thrown 403) is a manual step as well
  const g = await runSteps(ctx(fakeGithub({ forbidden: [/\/pages$/] })), { steps: [pagesStep] });
  assert.equal(g.results[0].status, 'manual');
});

test('texts exist in every language (plan, confirm, manual lines, checklist item)', () => {
  for (const lang of LANGUAGES) {
    for (const k of ['setup.pages.plan', 'setup.pages.confirm', 'setup.pages.manual', 'setup.pages.manualOther', 'setup.ci.optionalHeader', 'setup.ci.secretManualRoutines', 'setup.ci.secretManualBeginner', 'setup.ci.secretOptional', 'overview.item.step-pages.what', 'overview.item.github-token.what', 'overview.optional.github-token']) {
      assert.ok(t(k, { repo: 'a/b', url: 'u', name: 'N', package: 'p' }, lang).length > 10 && !t(k, { repo: 'a/b', url: 'u', name: 'N', package: 'p' }, lang).includes(k), `${lang} ${k}`);
    }
  }
});

const profile = (o = {}) => ({ repo: 'acme/demo', sessions: 'claude-routines', deploy: 'pages', notify: 'none', run: 'actions', trialIssue: 'ano', ...o });
const rowsOf = (f, p, limited = false) => verifyItems(installItems(p).filter((i) => i.id === 'step-pages' || i.id === 'github-token'), { api: (m, path, b) => ghApi(f.exec, m, path, b), repo: 'acme/demo', root: '.', config: cfg(), releaseTrain: {}, profile: p, limited });

test('checklist: `step-pages` only for deploy pages; verified by reading Pages; the token of a workflow never gives a false ⬜ / ✅', async () => {
  assert.ok(!installItems(profile({ deploy: 'none' })).some((i) => i.id === 'step-pages'));
  const item = installItems(profile()).find((i) => i.id === 'step-pages');
  assert.equal(item.who, 'auto');
  assert.ok(item.url.endsWith('/settings/pages'));
  assert.equal(installItems(profile()).find((i) => i.id === 'step-pages').needsAdmin, undefined, 'readable with the token: it is asked, but never a false answer (below)');
  assert.equal((await rowsOf(fakeGithub({ pages: { build_type: 'workflow' } }), profile()))[0].state, 'done');
  assert.equal((await rowsOf(fakeGithub(), profile()))[0].state, 'todo', 'off, read with a right to see it');
  assert.equal((await rowsOf(fakeGithub(), profile(), true))[0].state, 'unknown', 'off or invisible to the token of a workflow = verify by hand, not ⬜');
  assert.equal((await rowsOf(fakeGithub({ pages: { build_type: 'legacy' } }), profile()))[0].state, 'unknown', 'another source: the project\'s own choice');
  for (const lang of LANGUAGES) assert.ok(itemText(item, lang).what.length > 10);
});

test('checklist: `github-token` is an optional ⚪ item of the beginner profile only; a repository secret counts as done; never asked with the token of a workflow', async () => {
  assert.ok(!installItems(profile()).some((i) => i.id === 'github-token'), 'not in the classic profile');
  const items = installItems(profile({ beginner: true }));
  const it = items.find((i) => i.id === 'github-token');
  assert.equal(it.optional, true);
  assert.equal(it.needsAdmin, true);
  const config = { ...cfg(), dispatch: { mode: 'actions' } };
  const api = (f) => (m, path, b) => ghApi(f.exec, m, path, b);
  const base = { repo: 'acme/demo', root: '.', config, releaseTrain: { notifyEnvironment: 'n' }, profile: profile({ beginner: true }) };
  assert.equal((await verifyItems([it], { ...base, api: api(fakeGithub()), limited: true }))[0].state, 'unknown', 'limited (token of a workflow): not asked');
  assert.equal((await verifyItems([it], { ...base, api: api(fakeGithub({ repoSecrets: ['TEAMWAIN_DISPATCH_GITHUB_TOKEN'] })) }))[0].state, 'done', 'a repository secret by that name');
  assert.equal((await verifyItems([it], { ...base, api: api(fakeGithub({ repoSecrets: [] })) }))[0].state, 'todo', 'absent = ⚪ (optional), never a problem');
});
