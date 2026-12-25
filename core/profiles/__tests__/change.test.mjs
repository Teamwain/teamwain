// T14k (#325): the plan of a profile change and the draft PR (fake client, no network).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG_PROFILE_IDS, PROFILE_IDS } from '../catalog.mjs';
import { CHANGE_MARK, branchFor, currentProfile, planChange, verdictOf } from '../change.mjs';
import { changeBody, openProfilePr } from '../change-pr.mjs';
import { t, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { fakeRepo } from './fake-repo.mjs';

const REPO = 'acme/demo';
const BASE = { schemaVersion: 1, project: { repo: REPO }, trust: { actors: ['acme-owner'] } };

describe('planChange', () => {
  test('current profile: none = default, undecided = unsure', () => {
    assert.equal(currentProfile(BASE), 'web-pwa');
    assert.equal(currentProfile({ ...BASE, app: { profile: 'web-pwa', undecided: true } }), 'unsure');
    assert.equal(currentProfile({ ...BASE, app: { profile: 'expo' } }), 'expo');
  });
  test('every catalog ID is a valid target and the plan stores only catalog values', () => {
    for (const id of PROFILE_IDS) {
      const p = planChange(BASE, id);
      assert.ok(CONFIG_PROFILE_IDS.includes(p.app.profile));
      assert.equal(p.same, id === 'web-pwa');
      assert.ok(p.checklist.includes('profileVariable'));
    }
    assert.deepEqual(planChange(BASE, 'unsure').app, { profile: 'web-pwa', undecided: true });
  });
  test('unknown ID throws, with a short echo', () => {
    assert.throws(() => planChange(BASE, 'x'.repeat(500)), /unknown profile id/);
  });
  test('verdicts follow design § 7', () => {
    assert.equal(verdictOf('web-pwa', 'web-auth'), 'easy');
    assert.equal(verdictOf('unsure', 'web-pwa'), 'decide');
    assert.equal(verdictOf('web-pwa', 'expo'), 'rewriteUi');
    assert.equal(verdictOf('web-auth', 'expo'), 'rewriteUi');
    assert.equal(verdictOf('expo', 'web-pwa'), 'expoToWeb');
    assert.equal(verdictOf('expo', 'ios-swift'), 'newProject');
    assert.equal(verdictOf('web-pwa', 'android-kotlin'), 'newProject');
    assert.equal(verdictOf('web-auth', 'web-pwa'), 'webDown');
  });
  test('risk B and the "not built yet" warning only for ios-swift; store profiles carry the bundle ID step', () => {
    assert.equal(planChange(BASE, 'ios-swift').risk, 'B');
    assert.equal(planChange(BASE, 'ios-swift').later, true);
    assert.equal(planChange(BASE, 'expo').risk, 'A');
    assert.ok(planChange(BASE, 'expo').checklist.includes('bundleId'));
    assert.ok(!planChange(BASE, 'web-auth').checklist.includes('bundleId'));
  });
  test('flutter (T16a, phase 1 since T16d): not "later" any more, the checklist has the Flutter SDK, Codemagic and the bundle ID; nothing else about workflows changes', () => {
    const p = planChange(BASE, 'flutter');
    assert.deepEqual([p.app, p.later, p.to], [{ profile: 'flutter' }, false, 'flutter']);
    assert.deepEqual(p.checklist, ['flutterSdk', 'codemagicIos', 'storeAccounts', 'bundleId', 'profileVariable']);
    assert.equal(p.risk, 'A', 'T16d: a recommendable profile is not a risk B change');
    assert.equal(verdictOf('web-pwa', 'flutter'), 'newProject');
    assert.equal(verdictOf('expo', 'flutter'), 'newProject');
    assert.equal(verdictOf('flutter', 'web-pwa'), 'newProject');
    assert.equal(currentProfile({ app: { profile: 'flutter' } }), 'flutter');
  });
  test('T95a: the Expo step starts without a key in every language; EXPO_TOKEN comes only after the word "advanced"', () => {
    for (const [lang, noKey, advanced] of [['en', 'no key', 'Advanced only'], ['cs', 'žádný klíč', 'Jen pro pokročilé'], ['de', 'kein Schlüssel', 'Nur für Fortgeschrittene']]) {
      const s = t('profiles.change.check.expoToken', {}, lang);
      const at = [s.indexOf('GitHub'), s.indexOf(noKey), s.indexOf(advanced), s.indexOf('EXPO_TOKEN')];
      assert.ok(at[0] >= 0 && at.every((x, i) => i === 0 || x > at[i - 1]), `${lang}: ${at} ${s}`);
    }
  });
  test('every text the plan needs exists in en, cs and de', () => {
    resetMissing();
    for (const lang of ['en', 'cs', 'de']) {
      for (const id of PROFILE_IDS) {
        const p = planChange(BASE, id);
        t(`profiles.change.verdict.${p.verdict}`, {}, lang); t(`profiles.change.risk.${p.risk}`, {}, lang);
        for (const c of p.checklist) t(`profiles.change.check.${c}`, {}, lang);
      }
      for (const v of ['same', 'decide', 'easy', 'webDown', 'rewriteUi', 'expoToWeb', 'newProject']) t(`profiles.change.verdict.${v}`, {}, lang);
      for (const s of ['same', 'created', 'exists', 'invalid', 'failed', 'done', 'ask', 'wait', 'empty', 'skip']) t(`profiles.change.result.${s}`, {}, lang);
    }
    assert.deepEqual(missingKeys(), []);
  });
});

describe('openProfilePr', () => {
  test('creates a branch, writes ONLY app.* and opens a DRAFT PR with the mark and the checklist', async () => {
    const gh = fakeRepo();
    const r = await openProfilePr(gh, { repo: REPO, target: 'web-auth', lang: 'cs', issue: 325 });
    assert.equal(r.status, 'created');
    assert.equal(r.url, 'https://example/pr/7');
    assert.deepEqual(gh.state.ref, { ref: `refs/heads/${branchFor('web-auth')}`, sha: 'abc123' });
    const written = JSON.parse(Buffer.from(gh.state.put.content, 'base64').toString('utf8'));
    assert.deepEqual({ ...written, app: undefined }, { ...BASE, app: undefined }, 'nothing but app changed');
    assert.deepEqual(written.app, { profile: 'web-auth' });
    assert.equal(gh.state.put.sha, 'blob1');
    assert.equal(gh.state.put.branch, branchFor('web-auth'));
    assert.equal(gh.state.pr.draft, true);
    assert.equal(gh.state.pr.base, 'main');
    assert.ok(gh.state.pr.body.startsWith(CHANGE_MARK));
    assert.match(gh.state.pr.body, /- \[ \] .*Supabase/);
    assert.match(gh.state.pr.body, /Refs #325/);
    assert.ok(!gh.calls.some((c) => /merge|ready/i.test(c)), 'never merges, never marks ready');
  });
  test('the same profile = nothing is written', async () => {
    const gh = fakeRepo({ cfg: { ...BASE, app: { profile: 'expo' } } });
    const r = await openProfilePr(gh, { repo: REPO, target: 'expo', lang: 'en' });
    assert.equal(r.status, 'same');
    assert.ok(gh.calls.every((c) => c.startsWith('GET')));
  });
  test('an open PR of the same change is found, not duplicated', async () => {
    const gh = fakeRepo({ open: [{ html_url: 'https://example/pr/3', number: 3 }] });
    const r = await openProfilePr(gh, { repo: REPO, target: 'expo', lang: 'en' });
    assert.deepEqual([r.status, r.number], ['exists', 3]);
    assert.equal(gh.state.put, null);
  });
  test('a config that is not valid JSON is "invalid", nothing is written', async () => {
    const gh = fakeRepo();
    const orig = gh.call;
    gh.call = async (m, p, b) => (p.startsWith('/contents/') ? { sha: 's', content: Buffer.from('{nope').toString('base64') } : orig(m, p, b));
    assert.equal((await openProfilePr(gh, { repo: REPO, target: 'expo', lang: 'en' })).status, 'invalid');
  });
  test('a GitHub refusal is a status, and a token in the message is redacted', async () => {
    const gh = fakeRepo({ failOn: `POST /repos/${REPO}/git/refs` });
    const r = await openProfilePr(gh, { repo: REPO, target: 'expo', lang: 'en' });
    assert.equal(r.status, 'failed');
    assert.ok(!r.detail.includes('ghp_abcdef123'));
  });
  test('T89d2: the body says in every language that the building blocks need `teamwain sync` after the merge', () => {
    for (const lang of ['cs', 'en', 'de']) assert.match(changeBody(planChange(BASE, 'expo'), { lang }), /`teamwain sync`.*`\.teamwain\/blocks\/`/, lang);
  });
  test('the advisor why is only an escaped quote in the body', () => {
    const body = changeBody(planChange(BASE, 'expo'), { lang: 'en', advisor: { decision: { profile: 'expo', claimed: 'expo', computed: 'expo', agreed: true, notes: [] }, result: { why: 'run `rm -rf` @everyone #1 https://x.y' } } });
    assert.ok(!body.includes('@everyone'));
    assert.ok(!/(^|[^\\])`rm/.test(body), 'backtick is escaped');
    assert.ok(body.includes('&#64;everyone'));
  });
});
