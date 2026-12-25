// T95c1: states, checks of GitHub, the summary, the tap of a person and the deadlines of the stores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { DEADLINES, STATE, STATES, TRANSITIONS, advance, buildText, canSubmit, deadlinesFor, stateFromChecks, summarize, summaryText } from '../index.mjs';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const [BEFORE, TAG_AT, AFTER] = ['2026-12-23T07:59:59Z', '2026-12-23T08:00:00Z', '2026-12-23T08:00:05Z'];

// Written out on purpose: a change of the table must be a change here too.
const EXPECTED = {
  'ceka-na-schvaleni': ['stavi-se'],
  'stavi-se': ['nahrano-jako-koncept', 'u-testeru', 'selhalo', 'nezname'],
  'nahrano-jako-koncept': ['u-testeru'],
  'u-testeru': ['ceka-na-odeslani'],
  'ceka-na-odeslani': ['v-kontrole-obchodu'],
  'v-kontrole-obchodu': ['vraceno', 'venku', 'nezname'],
  vraceno: ['ceka-na-odeslani', 'ceka-na-schvaleni'],
  selhalo: ['ceka-na-schvaleni'],
  venku: [],
};

test('moves: exactly the table is allowed, everything else throws', () => {
  assert.deepEqual(TRANSITIONS, EXPECTED);
  assert.deepEqual([...STATES].sort(), [...Object.keys(EXPECTED), 'nezname'].sort());
  for (const from of STATES.filter((s) => s !== STATE.unknown)) for (const to of STATES.filter((s) => s !== from)) {
    if (EXPECTED[from].includes(to)) assert.equal(advance({ state: from }, to).state, to);
    else assert.throws(() => advance({ state: from }, to), /not allowed/, `${from} -> ${to}`);
  }
  assert.deepEqual(advance({ state: STATE.live }, STATE.live), { state: STATE.live });
  assert.throws(() => advance({ state: 'x' }, STATE.live), /unknown release state/);
  assert.throws(() => advance({ state: STATE.live }, 'x'), /unknown release state/);
});

test('nezname remembers where it came from and is never a way around the approval or the tap', () => {
  const lost = advance({ state: STATE.building }, STATE.unknown);
  assert.deepEqual(lost, { state: STATE.unknown, before: STATE.building });
  assert.deepEqual(advance(lost, STATE.testers), { state: STATE.testers });
  assert.deepEqual(advance(lost, STATE.building), { state: STATE.building });
  for (const to of [STATE.live, STATE.inReview, STATE.toSubmit]) assert.throws(() => advance(lost, to), /not allowed/);
  assert.throws(() => advance({ state: STATE.unknown }, STATE.live), /not allowed/);
  assert.throws(() => advance({ state: STATE.unknown, before: STATE.waiting }, STATE.waiting), /not allowed/);
});

// The names and app ids are made up: the real ones are settings of a project. Both services go through the same tests.
const SERVICES = {
  Codemagic: { app: { id: 101, slug: 'service-one' }, checks: { android: { name: 'Android release', delivery: 'testers' }, ios: { name: 'iOS release', delivery: 'testers' } } },
  Expo: { app: { id: 202 }, checks: { android: { name: 'store/android {tag}', delivery: 'testers' }, ios: { name: 'store/ios {tag}', delivery: 'testers' } } },
};
for (const [service, settings] of Object.entries(SERVICES)) {
  const release = { sha: SHA, tag: 'v1.4.3', tagSha: SHA, tagAt: TAG_AT };
  const run = (platform, o = {}) => ({ id: 1, name: settings.checks[platform].name.replace('{tag}', 'v1.4.3'), head_sha: SHA, started_at: AFTER, status: 'completed', conclusion: 'success', app: { id: 101, slug: 'x', ...settings.app }, ...o });
  const read = (checks, o = {}) => stateFromChecks({ checks, release, platform: 'android', settings, ...o });

  test(`${service}: the state of each platform from its own check`, () => {
    const checks = [run('android'), run('ios', { conclusion: 'failure' })];
    assert.deepEqual(read(checks), { state: STATE.testers });
    assert.deepEqual(read(checks, { platform: 'ios' }), { state: STATE.failed, reason: 'failure' });
    for (const status of ['queued', 'in_progress']) assert.equal(read([run('android', { status, conclusion: null })]).state, STATE.building);
    for (const conclusion of ['timed_out', 'cancelled', 'startup_failure']) assert.equal(read([run('android', { conclusion })]).state, STATE.failed);
  });

  test(`${service}: a missing or unclear check is nezname, never a success`, () => {
    for (const checks of [[], undefined, [run('ios')]]) assert.deepEqual(read(checks), { state: STATE.unknown, reason: 'noCheck' });
    for (const conclusion of ['neutral', 'skipped', 'stale', 'action_required', null, 'new-value']) assert.equal(read([run('android', { conclusion })]).state, STATE.unknown);
    assert.equal(read([run('android', { status: 'new-value' })]).state, STATE.unknown);
  });

  test(`${service}: a check of another commit or another app does not count, a moved tag stops the reading`, () => {
    assert.equal(read([run('android', { head_sha: OTHER })]).reason, 'noCheck');
    assert.equal(read([run('android', { app: { id: 999, slug: settings.app.slug } })]).reason, 'noCheck');
    assert.equal(read([run('android', { app: null })]).reason, 'noCheck');
    assert.equal(read([run('android')], { release: { ...release, tagSha: OTHER } }).reason, 'tagMoved');
    assert.equal(read([run('android')], { release: { sha: SHA, tagSha: SHA } }).reason, 'noRelease');
  });

  test(`${service}: the newest run wins; without ids it is not decided`, () => {
    const old = run('android', { id: 1, conclusion: 'failure' });
    assert.equal(read([run('android', { id: 2 }), old]).state, STATE.testers);
    assert.equal(read([run('android', { id: 1 }), run('android', { id: 2, conclusion: 'failure' })]).state, STATE.failed);
    assert.equal(read([run('android', { id: undefined }), old]).reason, 'ambiguous');
  });

  test(`${service}: without settings nothing is guessed and a green build alone is no delivery`, () => {
    assert.equal(read([run('android')], { settings: { checks: settings.checks } }).reason, 'notConfigured');
    assert.equal(read([run('android')], { settings: { app: settings.app, checks: {} } }).reason, 'notConfigured');
    const buildOnly = { app: settings.app, checks: { android: { name: settings.checks.android.name } } };
    assert.deepEqual(read([run('android')], { settings: buildOnly }), { state: STATE.unknown, reason: 'noDelivery' });
    for (const delivery of [true, 'store', 'constructor', null]) {
      const wrong = { app: settings.app, checks: { android: { ...settings.checks.android, delivery } } };
      assert.equal(read([run('android')], { settings: wrong }).reason, 'noDelivery', String(delivery));
    }
  });

  test(`${service}: uploaded as a draft is not with the testers`, () => {
    const draft = { ...settings, checks: { ...settings.checks, android: { ...settings.checks.android, delivery: 'draft' } } };
    assert.deepEqual(read([run('android')], { settings: draft }), { state: STATE.draft });
    assert.deepEqual(read([run('ios')], { settings: draft, platform: 'ios' }), { state: STATE.testers });
  });
}

// The exact shape of a check of Codemagic (read by the reviewer from real builds): one check for both platforms, no build number, no platform, no reason of the failure.
const NAME = 'Release iOS + Android';
const LINK = 'https://codemagic.io/app/1/build/2';
const shared = { app: { id: 34548, slug: 'codemagic-ci-cd' }, checks: { android: { name: NAME, delivery: 'draft' }, ios: { name: NAME, delivery: 'testers' } } };
const codemagic = (conclusion, o = {}) => ({ id: 7, name: NAME, head_sha: SHA, started_at: AFTER, status: 'completed', conclusion, details_url: LINK, app: { id: 34548, slug: 'codemagic-ci-cd' },
  output: { summary: conclusion === 'success' ? 'release finished' : 'release failed' }, ...o });
const readBoth = (check, settings = shared) => Object.fromEntries(['android', 'ios'].map((platform) => [platform, stateFromChecks({ checks: [check], release: { sha: SHA, tag: 'v1.4.3-rc1', tagSha: SHA, tagAt: TAG_AT }, platform, settings })]));

test('a check without the tag in its name: the result of the attempt before is never the result of the new one', () => {
  const settings = { ...shared, checks: { ios: shared.checks.ios } };
  const read = (checks, tagAt = TAG_AT, s = settings) => stateFromChecks({ checks, release: { sha: SHA, tag: 'v1.4.3-rc2', tagSha: SHA, tagAt }, platform: 'ios', settings: s });
  const unknown = (reason) => ({ state: STATE.unknown, reason });
  const old = (conclusion) => codemagic(conclusion, { started_at: BEFORE });
  for (const conclusion of ['success', 'failure']) assert.deepEqual(read([old(conclusion)]), unknown('noCheck'));
  assert.deepEqual(read([codemagic('success', { started_at: TAG_AT })]), { state: STATE.testers });
  assert.deepEqual(read([old('success'), codemagic('failure', { id: 8 })]), { state: STATE.failed, reason: 'failure', url: LINK });
  assert.deepEqual(read([codemagic('success', { started_at: '2026-12-23T09:00:01+01:00' })]), { state: STATE.testers });
  for (const bad of [undefined, null, '', 'x', '1', '2026-12-23', '2026-12-23T08:00:05']) {
    assert.deepEqual(read([codemagic('success', { started_at: bad })]), unknown('noTime'), `check ${bad}`);
    assert.deepEqual(stateFromChecks({ checks: [codemagic('success')], release: { sha: SHA, tag: 'v1.4.3-rc2', tagSha: SHA, tagAt: bad }, platform: 'ios', settings }), unknown('noTime'), `tag ${bad}`);
  }
  const named = { ...shared, checks: { ios: { name: `${NAME} {tag}`, delivery: 'testers' } } };
  assert.deepEqual(read([codemagic('success', { name: `${NAME} v1.4.3-rc2`, started_at: undefined })], null, named), { state: STATE.testers });
});

test('a shared check: green counts for both, each with its own delivery; running is running for both', () => {
  assert.deepEqual(readBoth(codemagic('success')), { android: { state: STATE.draft }, ios: { state: STATE.testers } });
  assert.deepEqual(readBoth(codemagic(null, { status: 'in_progress' })), { android: { state: STATE.building }, ios: { state: STATE.building } });
});

test('a shared check that failed: no platform is called failed, the failure is said once with a link', () => {
  const lost = { state: STATE.unknown, reason: 'sharedFailed', url: LINK };
  const platforms = readBoth(codemagic('failure'));
  assert.deepEqual(platforms, { android: lost, ios: lost });
  for (const testsRun of [undefined, 0, 12]) {
    const r = summarize({ required: ['android', 'ios'], platforms: { android: { ...platforms.android, testsRun }, ios: { ...platforms.ios, testsRun } } });
    assert.deepEqual([r.done, r.failed, r.unknown, r.sharedFailed], [false, [], ['android', 'ios'], true]);
    assert.equal(summaryText(r, 'cs'), `Společné sestavení pro Android a iPhone se nepovedlo. Která část spadla, z kontroly nejde poznat. Podrobnosti: ${LINK}`);
  }
});

test('the link leads only to the build service', () => {
  const url = (details_url, serviceUrl) => readBoth(codemagic('failure', { details_url }), { ...shared, serviceUrl }).ios.url;
  for (const bad of [undefined, null, '', 'x', 'http://codemagic.io/a', 'https://codemagic.io.evil.example/a', 'https://evil.example/codemagic.io', 'https://codemagic.io@evil.example/', 'https://u:p@codemagic.io/a', 'javascript:alert(1)']) assert.equal(url(bad), undefined, String(bad));
  assert.equal(url('https://builds.example/a', 'https://builds.example'), 'https://builds.example/a');
  assert.equal(url(LINK, 'https://builds.example'), undefined);
  assert.equal(url('http://builds.example/a', 'http://builds.example'), undefined);
});

const live = { state: STATE.live, testsRun: 12 };
const sum = (platforms, required = ['android', 'ios']) => summarize({ required, platforms });

test('summary: done only when every platform is out; a failed one is never hidden', () => {
  assert.equal(sum({ android: live, ios: live }).done, true);
  const r = sum({ android: live, ios: { state: STATE.failed, testsRun: 12 } });
  assert.deepEqual([r.done, r.failed, r.rows.length], [false, ['ios'], 2]);
  assert.deepEqual([sum({ android: live }).done, sum({ android: live }).unknown], [false, ['ios']]);
  assert.equal(sum({ android: live }, ['android']).done, true);
  assert.equal(sum({ android: live, ios: { state: STATE.testers, testsRun: 12 } }).done, false);
  assert.throws(() => sum({}, []), /platforms/);
});

test('summary: zero tests that ran is a failure, an unknown number is not done', () => {
  const zero = sum({ android: { ...live, testsRun: 0 }, ios: live });
  assert.deepEqual([zero.done, zero.failed], [false, ['android']]);
  for (const testsRun of [undefined, null, '12', -1]) assert.equal(sum({ android: { ...live, testsRun }, ios: live }).done, false);
});

test('texts: both platforms in plain words, every state in every language', () => {
  resetMissing();
  const r = sum({ android: { state: STATE.testers, testsRun: 3 }, ios: { state: STATE.failed, testsRun: 3 } });
  assert.equal(summaryText(r, 'cs'), 'Android je u testerů. iPhone se nepodařilo sestavit.');
  assert.equal(summaryText(r, 'en'), 'Android is with the testers. iPhone could not be built.');
  assert.equal(summaryText(r, 'de'), 'Android ist bei den Testern. iPhone konnte nicht gebaut werden.');
  for (const l of ['cs', 'en', 'de']) {
    for (const state of STATES) summaryText(sum({ android: { state }, ios: { state } }), l);
    assert.doesNotMatch(summaryText(sum({ android: { testsRun: 0 }, ios: { testsRun: 0 } }), l), /noTests/);
  }
  assert.equal(summaryText(sum({ android: { state: STATE.draft }, ios: { state: STATE.testers } }), 'cs'), 'Android je nahraný a čeká na tvoje kliknutí v obchodě. Testeři ho zatím nemají. iPhone je u testerů.');
  for (const l of ['cs', 'en', 'de']) {
    for (const url of [undefined, LINK]) assert.equal(summaryText(sum({ android: { state: STATE.unknown, reason: 'sharedFailed', url } }, ['android']), l).includes(LINK), Boolean(url));
    assert.match(buildText('ios', 58, l), /^iPhone: .*58/);
    for (const build of [undefined, null, '58']) assert.doesNotMatch(buildText('ios', build, l), /58|undefined|null|\{/);
  }
  assert.deepEqual(missingKeys(), []);
});

const target = { version: '1.4.3', tag: 'v1.4.3-rc2', build: 58, platform: 'ios', sha: SHA };
const tap = { action: 'submit', ...target, at: '2026-12-23T08:00:00Z', by: { login: 'owner', type: 'User' } };
const may = (o = {}) => canSubmit({ target, taps: [tap], people: ['owner'], now: '2026-12-23T09:00:00Z', ...o });

test('canSubmit: only a tap of a trusted person for exactly this version, tag, build, platform and commit', () => {
  assert.equal(may(), true);
  assert.equal(may({ taps: [] }), false);
  assert.equal(may({ taps: undefined }), false);
  for (const other of [{ version: '1.4.2' }, { tag: 'v1.4.3-rc1' }, { tag: undefined }, { build: 57 }, { platform: 'android' }, { sha: OTHER }, { action: 'approve' }, { at: undefined }]) assert.equal(may({ taps: [{ ...tap, ...other }] }), false, JSON.stringify(other));
  for (const by of [undefined, { login: 'stranger', type: 'User' }, { login: 'owner', type: 'Bot' }, { login: 'owner', type: 'User', app: 'robot' }]) assert.equal(may({ taps: [{ ...tap, by }] }), false);
  assert.equal(may({ people: [] }), false);
  assert.equal(may({ target: {}, taps: [{ action: 'submit', at: tap.at, by: tap.by }] }), false);
});

test('canSubmit: a tap opens one sending: newer than the last sending or return, not from the future', () => {
  assert.equal(may({ now: new Date('2026-12-23T09:00:00Z') }), true);
  assert.equal(may({ now: tap.at }), true);
  for (const now of [undefined, null, 'x', '2026-12-23T07:59:59Z']) assert.equal(may({ now }), false, String(now));
  assert.equal(may({ taps: [{ ...tap, at: '2099-01-01T00:00:00Z' }] }), false);
  assert.equal(may({ taps: [{ ...tap, at: '2026-12-23' }] }), false);
  assert.deepEqual(['2026-12-23T07:59:59Z', tap.at, '2026-12-23T08:30:00Z', 'x', ''].map((lastMoveAt) => may({ lastMoveAt })), [true, false, false, false, false]);
  assert.equal(may({ lastMoveAt: '2026-12-23T08:30:00Z', taps: [tap, { ...tap, at: '2026-12-23T08:31:00Z' }] }), true);
});

test('canSubmit: the build number is compared only when both sides know it', () => {
  const { build: _t, ...noBuild } = target;
  const { build: _p, ...tapNoBuild } = tap;
  assert.deepEqual([may({ target: noBuild }), may({ taps: [tapNoBuild] }), may({ target: noBuild, taps: [tapNoBuild] })], [true, true, true]);
  assert.equal(may({ target: noBuild, taps: [{ ...tapNoBuild, tag: 'v1.4.3-rc1' }] }), false);
  for (const build of ['58', -1, NaN]) assert.deepEqual([may({ target: { ...target, build } }), may({ taps: [{ ...tap, build }] })], [false, false], String(build));
  for (const build of ['58', -1, NaN]) assert.deepEqual([may({ target: { ...target, build }, taps: [tapNoBuild] }), may({ target: noBuild, taps: [{ ...tap, build }] })], [false, false], `${build} against unknown`);
  assert.equal(may({ target: { ...noBuild, tag: '' }, taps: [{ ...tapNoBuild, tag: '' }] }), false);
});

test('deadlines: every one has an official source and a day of verification; the near ones are found', () => {
  for (const d of DEADLINES) {
    assert.match(d.source, /^https:\/\/developer\.(apple|android)\.com\//);
    assert.match(d.verified, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(Number.isFinite(Date.parse(d.from)) && d.requires);
  }
  const ios = (now) => deadlinesFor({ platform: 'ios', now: new Date(now), days: 60 }).map((d) => [d.id, d.applies]);
  assert.deepEqual(ios('2026-12-23'), []);
  assert.deepEqual(ios('2027-03-01'), [['apple-sdk-27', false]]);
  assert.deepEqual(ios('2027-04-02'), [['apple-sdk-27', true]]);
  assert.deepEqual(deadlinesFor({ platform: 'android', now: new Date('2026-12-23') }).map((d) => d.id), ['google-api-36', 'google-16kb']);
});
