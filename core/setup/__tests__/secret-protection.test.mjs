// T12a (#265): the step "secret-protection" of the wizard (secret scanning + push protection), its checklist item and its behaviour in `--ci`. OFFLINE (fake gh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installItems, itemText, verifyItems, BEGINNER_OPTIONAL } from '../checklist.mjs';
import { STEPS, runSteps } from '../steps/index.mjs';
import { CI_STEPS } from '../steps/ci-steps.mjs';
import { enableBody, protectionState, secretProtectionStep, securityUrl } from '../steps/secret-protection.mjs';
import { ghApi } from '../steps/exec.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { fakeGithub } from './fake-gh.mjs';

const cfg = { adapters: { deploy: 'none' }, project: { repo: 'acme/demo', defaultBranch: 'main' } };
const ctx = (f, o = {}) => ({ exec: f.exec, repo: 'acme/demo', config: cfg, confirm: async () => true, lang: 'en', ...o });
const patches = (f) => f.calls.filter((c) => c.cmd === 'gh' && c.args.includes('PATCH'));

test('the step is registered after the ruleset and BEFORE the secrets (protection first, then a person types a key)', () => {
  const order = STEPS.map((s) => s.id);
  assert.ok(order.indexOf('secret-protection') > order.indexOf('ruleset'));
  assert.ok(order.indexOf('secret-protection') < order.indexOf('secrets'));
  assert.ok(CI_STEPS.some((s) => s.id === 'secret-protection'), 'the CI wizard has it too');
});

test('protectionState: both enabled = on, any disabled = off, no block (non-admin) = unknown', () => {
  const sa = (a, b) => ({ security_and_analysis: { secret_scanning: { status: a }, secret_scanning_push_protection: { status: b } } });
  assert.equal(protectionState(sa('enabled', 'enabled')), 'on');
  assert.equal(protectionState(sa('enabled', 'disabled')), 'off');
  assert.equal(protectionState(sa('disabled', 'disabled')), 'off');
  assert.equal(protectionState({}), 'unknown');
  assert.equal(protectionState(null), 'unknown');
  assert.deepEqual(enableBody(), { security_and_analysis: { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'enabled' } } });
});

test('off: it asks once, PATCHes both settings, reads again and says done', async () => {
  const f = fakeGithub({ secretProtection: 'off' });
  const asked = [];
  const r = await secretProtectionStep.apply(ctx(f, { confirm: async (q) => { asked.push(q); return true; } }));
  assert.equal(r.status, 'done');
  assert.equal(asked.length, 1);
  assert.equal(patches(f).length, 1);
  assert.deepEqual(JSON.parse(patches(f)[0].input), enableBody());
  assert.equal(protectionState({ security_and_analysis: f.st.sa }), 'on');
});

test('already on = nochange, not a single write (idempotent)', async () => {
  const f = fakeGithub();
  const r = await secretProtectionStep.apply(ctx(f));
  assert.equal(r.status, 'nochange');
  assert.equal(f.writes().length, 0);
});

test('a private repository: manual with the page and the reason, no question and no PATCH', async () => {
  const f = fakeGithub({ secretProtection: 'off', isPrivate: true });
  let asked = 0;
  const r = await secretProtectionStep.apply(ctx(f, { confirm: async () => { asked += 1; return true; } }));
  assert.equal(r.status, 'manual');
  assert.equal(asked, 0);
  assert.equal(patches(f).length, 0);
  assert.ok(r.manual[0].includes(securityUrl('acme/demo')));
  assert.match(r.manual[0], /private/i);
});

test('403 on the PATCH = manual with the settings URL (never failed); declined = skipped with the same page; a PATCH GitHub ignored is not "done"', async () => {
  const forbidden = fakeGithub({ secretProtection: 'off', forbidden: [/^\/repos\/[^/]+\/[^/]+$/] });
  const r = await secretProtectionStep.apply(ctx(forbidden));
  assert.equal(r.status, 'manual');
  assert.ok(r.manual[0].includes('/settings/security_analysis'));
  const declined = await secretProtectionStep.apply(ctx(fakeGithub({ secretProtection: 'off' }), { confirm: async () => false }));
  assert.equal(declined.status, 'skipped');
  assert.ok(declined.manual[0].includes('/settings/security_analysis'));
  const ignored = await secretProtectionStep.apply(ctx(fakeGithub({ secretProtection: 'off', secretProtectionIgnoresPatch: true })));
  assert.equal(ignored.status, 'manual');
});

test('`--ci` (token of a workflow): a refusal is manual for a classic project and an OPTIONAL ⚪ line for the beginner profile (never a manual step, never a failure)', async () => {
  const step = CI_STEPS.find((s) => s.id === 'secret-protection');
  const classic = await step.apply(ctx(fakeGithub({ secretProtection: 'off', forbidden: [/^\/repos\/[^/]+\/[^/]+$/] })));
  assert.equal(classic.status, 'manual');
  const beginnerCfg = { ...cfg, workflows: { repoRef: 'github.repository' } };
  const b = await step.apply(ctx(fakeGithub({ secretProtection: 'off', forbidden: [/^\/repos\/[^/]+\/[^/]+$/] }), { config: beginnerCfg }));
  assert.equal(b.status, 'skipped');
  assert.deepEqual(b.manual, []);
  assert.ok(b.optional[0].includes('/settings/security_analysis'));
  assert.ok(BEGINNER_OPTIONAL.includes('step-secret-protection'));
});

test('through the runner: a refusal of the READ is a manual step as well', async () => {
  const f = fakeGithub({ forbidden: [Object.assign(/^\/repos\/[^/]+\/[^/]+$/, { forGet: true })] });
  const g = await runSteps(ctx(f), { steps: [secretProtectionStep] });
  assert.equal(g.results[0].status, 'manual');
  assert.ok(g.manual[0].includes('/settings/security_analysis'));
});

test('no secret value anywhere: lines and manual texts name settings only', async () => {
  const f = fakeGithub({ secretProtection: 'off', isPrivate: true });
  const r = await secretProtectionStep.apply(ctx(f));
  assert.ok(!/ghp_|github_pat_|sk-/.test(JSON.stringify([r, f.calls])));
});

const profile = (o = {}) => ({ repo: 'acme/demo', sessions: 'none', deploy: 'none', notify: 'none', run: 'manual', trialIssue: 'ano', ...o });
const rowOf = (f, p, limited = false) => verifyItems(installItems(p).filter((i) => i.id === 'step-secret-protection'), { api: (m, path, b) => ghApi(f.exec, m, path, b), repo: 'acme/demo', root: '.', config: cfg, releaseTrain: {}, profile: p, limited }).then((r) => r[0].state);

test('checklist: verified by reading the repository; a block GitHub does not show, a private repository or the token of a workflow is "verify by hand", never a false ✅ / ⬜', async () => {
  const item = installItems(profile()).find((i) => i.id === 'step-secret-protection');
  assert.equal(item.who, 'auto');
  assert.equal(item.needsAdmin, true);
  assert.equal(await rowOf(fakeGithub(), profile()), 'done');
  assert.equal(await rowOf(fakeGithub({ secretProtection: 'off' }), profile()), 'todo');
  assert.equal(await rowOf(fakeGithub({ secretProtection: 'hidden' }), profile()), 'unknown');
  assert.equal(await rowOf(fakeGithub({ secretProtection: 'off', isPrivate: true }), profile()), 'unknown');
  assert.equal(await rowOf(fakeGithub({ secretProtection: 'off' }), profile(), true), 'unknown');
  assert.equal(installItems(profile({ beginner: true })).find((i) => i.id === 'step-secret-protection').optional, true);
});

test('texts exist in every language (plan, confirm, manual lines, checklist item, optional risk)', () => {
  for (const lang of LANGUAGES) {
    for (const k of ['setup.secretProtection.plan', 'setup.secretProtection.confirm', 'setup.secretProtection.manual', 'setup.secretProtection.manualPrivate', 'overview.item.step-secret-protection.what', 'overview.item.step-secret-protection.why', 'overview.optional.step-secret-protection']) {
      const text = t(k, { repo: 'a/b', url: 'u' }, lang);
      assert.ok(text.length > 10 && !text.includes(k), `${lang} ${k}`);
    }
    assert.ok(itemText({ id: 'step-secret-protection' }, lang).what.length > 10);
  }
});
