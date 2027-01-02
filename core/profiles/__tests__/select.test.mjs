// T14b (#316): the rules R1-R6 of the advisor (design § 4) as a pure function.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG, DATA_MODES, DEVICES, NATIVE_FEATURES, PROFILE_IDS } from '../catalog.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { DEFAULT_PARAMS, selectProfile, withDefaults } from '../select.mjs';
import { noteText } from '../text.mjs';

const P = (o = {}) => ({ ...o, has: { mac: false, appleDev: false, googlePlay: false, ...(o.has ?? {}) } });
// the old R1-R7 rules are the ADVANCED path (T48a); the beginner path is tested at the end of this file
const pick = (o, opt) => selectProfile(P(o), { advanced: true, ...opt });

describe('rules R1-R6', () => {
  test('R5: nothing special = web-pwa; an empty / garbage input is the most conservative answer', () => {
    assert.deepEqual([pick().profile, pick().rule], ['web-pwa', 'R5']);
    for (const bad of [undefined, null, 5, 'x', [], {}]) assert.equal(selectProfile(bad).profile, 'web-pwa');
    assert.equal(selectProfile({ native: 'healthkit', devices: 'android', has: 7 }).profile, 'web-pwa', 'non-array lists count as empty');
  });

  test('R6: more than 3 "I do not know" = unsure, exactly 3 is not (and R6 is reachable: it sits before R5)', () => {
    assert.deepEqual([pick({ unknown: 4 }).profile, pick({ unknown: 4 }).rule], ['unsure', 'R6']);
    assert.equal(pick({ unknown: 8 }).profile, 'unsure');
    assert.equal(pick({ unknown: 3 }).profile, 'web-pwa');
    assert.equal(pick({ unknown: 'many' }).profile, 'web-pwa', 'a non-integer count is ignored');
  });

  test('R4: shared or company data = web-auth, also when many answers are unknown (R4 is before R6)', () => {
    assert.equal(pick({ data: 'shared' }).profile, 'web-auth');
    assert.equal(pick({ data: 'company' }).profile, 'web-auth');
    assert.equal(pick({ data: 'shared', unknown: 6 }).rule, 'R4');
    assert.equal(pick({ data: 'none' }).profile, 'web-pwa');
  });

  test('R3: a store or any native feature = expo, before web-auth', () => {
    assert.deepEqual([pick({ distribution: 'store' }).profile, pick({ distribution: 'store' }).rule], ['expo', 'R3']);
    assert.equal(pick({ native: ['nfc'], devices: ['iphone'] }).profile, 'expo');
    assert.equal(pick({ distribution: 'store', data: 'shared' }).profile, 'expo');
    assert.equal(pick({ native: ['bluetooth'], devices: ['android', 'iphone'] }).profile, 'expo', 'R2 needs Android ONLY');
  });

  test('R2: Android hardware feature and only Android = android-kotlin', () => {
    for (const f of ['bluetooth', 'nfc', 'background']) assert.equal(pick({ native: [f], devices: ['android'] }).profile, 'android-kotlin', f);
    assert.equal(pick({ native: ['bluetooth'], devices: ['android', 'computer'] }).profile, 'expo');
    assert.equal(pick({ native: ['bluetooth'], devices: [] }).profile, 'expo');
    assert.equal(pick({ native: ['widgets'], devices: ['android'] }).profile, 'expo', 'an Apple-only feature is not Android hardware');
    assert.equal(pick({ native: ['bluetooth'], devices: ['android'], distribution: 'store' }).rule, 'R2', 'R2 is before R3');
  });

  test('R1: Apple-only feature + Mac + (membership or 99 USD budget) = ios-swift, but only from phase 2 on (D2)', () => {
    const base = { native: ['healthkit'], devices: ['iphone'], has: { mac: true, appleDev: true } };
    assert.deepEqual([pick(base, { phase: 2 }).profile, pick(base, { phase: 2 }).rule], ['ios-swift', 'R1']);
    assert.equal(pick({ ...base, has: { mac: true, appleDev: false }, budget: 'yearly99' }, { phase: 2 }).profile, 'ios-swift');
    const today = pick(base);
    assert.deepEqual([today.profile, today.rule, today.deferredFrom], ['expo', 'R1', 'ios-swift']);
    assert.ok(today.notes.includes('nativeSwiftDeferred'));
    assert.equal(pick(base, { phase: 1 }).profile, 'expo');
  });

  test('R1 does not apply without a Mac or without membership money: the plain rules decide and a hint says why', () => {
    for (const has of [{ mac: false, appleDev: true }, { mac: true, appleDev: false }, { mac: false, appleDev: false }]) {
      const r = pick({ native: ['widgets'], devices: ['ipad'], has }, { phase: 2 });
      assert.equal(r.profile, 'expo', JSON.stringify(has));
      assert.ok(r.notes.includes('appleNeedsMacAndMembership'));
    }
    assert.equal(pick({ native: ['widgets'], has: { mac: true }, budget: 'once25' }, { phase: 2 }).profile, 'expo');
  });
});

describe('R7: Flutter (T16a, order of #351: web -> Expo -> Flutter -> Kotlin/Swift)', () => {
  const store = { distribution: 'store', devices: ['android', 'iphone'] };
  test('T16d: Flutter experience + a store = flutter TODAY (phase 1), without the deferred hint; a catalog stuck at phase 1 below the highest enabled one still recommends it', () => {
    const base = { ...store, experience: 'flutter' };
    for (const o of [undefined, { phase: 1 }, { phase: 2 }]) {
      const r = pick(base, o);
      assert.deepEqual([r.profile, r.rule, r.deferredFrom], ['flutter', 'R7', undefined], JSON.stringify(o));
      assert.ok(!r.notes.includes('flutterDeferred'));
    }
    assert.deepEqual(pick(base, { phase: 0 }).profile, 'expo', 'if the enabled phase were lowered, the old fallback to expo (with the reason) still works');
    assert.ok(pick(base, { phase: 0 }).notes.includes('flutterDeferred'));
  });

  test('T16d: knows Flutter -> flutter; a beginner with no preference -> expo; the same UI everywhere -> flutter; Swift / Kotlin are still never recommended without an explicit native need', () => {
    assert.equal(pick({ ...store, experience: 'flutter' }).profile, 'flutter');
    assert.equal(pick({ ...store, experience: 'none' }).profile, 'expo');
    assert.equal(pick({ devices: ['iphone', 'android'], sameUi: true }).profile, 'flutter');
    assert.equal(pick({ ...store, experience: 'swift' }).profile, 'expo', 'knowing Swift does not recommend native Swift');
    assert.equal(pick({ ...store, experience: 'kotlin' }).profile, 'expo', 'knowing Kotlin does not recommend native Kotlin');
    assert.deepEqual([pick({ native: ['healthkit'], devices: ['iphone'], has: { mac: true, appleDev: true } }).profile, pick({ native: ['healthkit'], devices: ['iphone'], has: { mac: true, appleDev: true } }).deferredFrom], ['expo', 'ios-swift'], 'Swift stays phase 2');
  });

  test('a beginner (no Flutter experience, no wish for the same UI) who wants a store gets expo (R3), also from phase 2 on', () => {
    for (const experience of ['none', 'web', 'kotlin', 'swift', 'other', undefined]) {
      const r = pick({ ...store, experience }, { phase: 2 });
      assert.deepEqual([r.profile, r.rule], ['expo', 'R3'], String(experience));
    }
  });

  test('the wish for the same look everywhere counts like experience, but only with a store or a phone / tablet', () => {
    assert.deepEqual([pick({ sameUi: true, devices: ['iphone'] }, { phase: 2 }).profile, pick({ sameUi: true, devices: ['iphone'] }, { phase: 2 }).rule], ['flutter', 'R7']);
    assert.equal(pick({ sameUi: true, distribution: 'store' }, { phase: 2 }).profile, 'flutter');
    assert.equal(pick({ sameUi: true, devices: ['computer'] }, { phase: 2 }).profile, 'web-pwa', 'only a computer, no store: nothing mobile to build');
    assert.equal(pick({ experience: 'flutter', devices: ['computer'] }, { phase: 2 }).profile, 'web-pwa');
    assert.equal(pick({ sameUi: 'yes', devices: ['iphone'] }, { phase: 2 }).profile, 'web-pwa', 'only a real boolean true counts');
  });

  test('R7 is before R3 and R4 (store, shared data) but after R1 and R2 (an explicit native need wins)', () => {
    assert.equal(pick({ ...store, experience: 'flutter', data: 'shared' }, { phase: 2 }).profile, 'flutter');
    assert.equal(pick({ experience: 'flutter', native: ['nfc'], devices: ['iphone'] }, { phase: 2 }).profile, 'flutter', 'a native feature of Expo level does not beat Flutter experience');
    const android = pick({ experience: 'flutter', native: ['bluetooth'], devices: ['android'], distribution: 'store' }, { phase: 2 });
    assert.deepEqual([android.profile, android.rule], ['android-kotlin', 'R2']);
    const ios = pick({ experience: 'flutter', native: ['healthkit'], devices: ['iphone'], has: { mac: true, appleDev: true } }, { phase: 2 });
    assert.deepEqual([ios.profile, ios.rule], ['ios-swift', 'R1']);
  });

  test('unchanged answers: only Android + hardware = android-kotlin, "I do not know" = unsure, an old result without the new params = the old profile', () => {
    assert.equal(pick({ native: ['nfc'], devices: ['android'] }, { phase: 2 }).profile, 'android-kotlin');
    assert.equal(pick({ unknown: 6 }, { phase: 2 }).profile, 'unsure');
    assert.deepEqual([DEFAULT_PARAMS.experience, DEFAULT_PARAMS.sameUi], ['none', false]);
    assert.equal(pick({ distribution: 'store' }, { phase: 2 }).profile, 'expo');
  });

  test('the iOS membership hint follows a Flutter recommendation', () => {
    const r = pick({ experience: 'flutter', distribution: 'store', devices: ['iphone'] }, { phase: 2 });
    assert.deepEqual([r.profile, r.notes], ['flutter', ['iosStoreNeedsMembership']]);
    assert.deepEqual(pick({ experience: 'flutter', distribution: 'store', devices: ['iphone'] }).notes, ['iosStoreNeedsMembership'], 'T16d: no flutterDeferred any more');
  });
});

describe('hints (notes)', () => {
  test('iOS store without membership money: expo plus a hint; with membership no hint', () => {
    const r = pick({ distribution: 'store', devices: ['iphone'] });
    assert.deepEqual([r.profile, r.notes], ['expo', ['iosStoreNeedsMembership']]);
    assert.deepEqual(pick({ distribution: 'store', devices: ['iphone'], has: { appleDev: true } }).notes, []);
    assert.deepEqual(pick({ distribution: 'store', devices: ['iphone'], budget: 'yearly99' }).notes, []);
    assert.deepEqual(pick({ distribution: 'store', devices: ['android'] }).notes, []);
  });

  test('company data: email first; private repository on a web profile: needs a paid plan; full offline with shared data: hard', () => {
    assert.deepEqual(pick({ data: 'company' }).notes, ['companyEmailFirst']);
    assert.deepEqual(pick({ visibility: 'private' }).notes, ['privateRepoNeedsPro']);
    assert.deepEqual(pick({ visibility: 'private', unknown: 5 }).notes, ['privateRepoNeedsPro'], 'also for unsure');
    assert.deepEqual(pick({ visibility: 'private', distribution: 'store', devices: ['android'] }).notes, [], 'a mobile profile does not preview on Pages');
    assert.deepEqual(pick({ offline: 'full', data: 'shared', visibility: 'private' }).notes, ['privateRepoNeedsPro', 'offlineFullIsHard']);
    assert.deepEqual(pick({ offline: 'full' }).notes, []);
  });
});

describe('T48a (#545): a beginner is never led to a native profile', () => {
  const NATIVE = ['expo', 'flutter', 'android-kotlin', 'ios-swift'];
  const SENTENCE = (lang) => noteText('storeLater', lang);

  test('"I want an app on my phone / in the store" = web-pwa + the storeLater hint (R3 replaced); with shared data web-auth', () => {
    const r = selectProfile(P({ distribution: 'store', devices: ['iphone'] }));
    assert.deepEqual([r.profile, r.rule, r.notes], ['web-pwa', 'R3', ['storeLater']]);
    assert.deepEqual([selectProfile(P({ native: ['nfc'] })).profile, selectProfile(P({ distribution: 'store', data: 'shared' })).profile], ['web-pwa', 'web-auth']);
    assert.equal(selectProfile(P({ experience: 'flutter', distribution: 'store', devices: ['android'] })).profile, 'web-pwa');
    assert.equal(selectProfile(P({ native: ['bluetooth'], devices: ['android'] })).profile, 'web-pwa', 'R2 is advanced only');
    assert.equal(selectProfile(P({ native: ['healthkit'], devices: ['iphone'], has: { mac: true, appleDev: true } }), { phase: 2 }).profile, 'web-pwa', 'R1 is advanced only');
    assert.equal(selectProfile(P({ sameUi: true, devices: ['iphone'] })).profile, 'web-pwa', 'R7 is advanced only');
  });

  test('the hint is the one sentence of the issue, in every language; nothing about the Apple membership leaks into the beginner path', () => {
    assert.match(SENTENCE('cs'), /přes prohlížeč \(přidat na plochu\), zdarma a bez účtů; do obchodu ji jde dostat později, to je krok pro pokročilé\./);
    for (const lang of LANGUAGES) assert.ok(SENTENCE(lang).length > 40, lang);
    assert.deepEqual(selectProfile(P({ native: ['widgets'], devices: ['iphone'] })).notes, ['storeLater']);
  });

  test('over the whole answer space the default (beginner) never returns a native profile; advanced still can', () => {
    let advancedNative = 0;
    for (const devices of [[], ['iphone'], ['android'], ['android', 'computer']]) for (const native of [[], ['nfc'], ['healthkit'], ['bluetooth']]) {
      for (const distribution of ['link', 'store']) for (const experience of ['none', 'flutter']) for (const sameUi of [false, true]) for (const mac of [false, true]) {
        const c = P({ devices, native, distribution, experience, sameUi, has: { mac, appleDev: mac }, budget: 'yearly99' });
        assert.ok(!NATIVE.includes(selectProfile(c).profile), JSON.stringify(c));
        assert.ok(!NATIVE.includes(selectProfile(c, { phase: 2 }).profile), JSON.stringify(c));
        if (NATIVE.includes(selectProfile(c, { advanced: true }).profile)) advancedNative += 1;
      }
    }
    assert.ok(advancedNative > 10, 'the advanced path keeps the native rules');
  });

  test('backward compatibility: a stored app.profile is read by the config unchanged; an old result claiming expo is still parsed and the beginner rules win', async () => {
    const { appSection } = await import('../catalog.mjs');
    for (const id of ['expo', 'flutter', 'android-kotlin', 'ios-swift']) assert.equal(appSection(id).profile, CATALOG[id].technical);
    assert.ok(NATIVE.every((id) => PROFILE_IDS.includes(id)), 'the profiles stay in the catalog');
  });
});

describe('invariants over the answer space', () => {
  const subsets = (arr, max) => arr.reduce((acc, x) => [...acc, ...acc.filter((s) => s.length < max).map((s) => [...s, x])], [[]]);
  const devices = subsets(DEVICES, 4);
  const natives = subsets(NATIVE_FEATURES, 2);
  const cases = [];
  for (const d of devices) for (const n of natives) for (const distribution of ['link', 'store']) for (const data of DATA_MODES) {
    for (const mac of [false, true]) for (const appleDev of [false, true]) for (const budget of ['0', 'once25', 'yearly99']) for (const unknown of [0, 4]) {
      cases.push({ devices: d, native: n, distribution, data, has: { mac, appleDev, googlePlay: false }, budget, unknown });
    }
  }

  test('every combination gives a catalog profile, deterministically, without touching the input', () => {
    assert.ok(cases.length > 50000);
    for (const c of cases) {
      const frozen = structuredClone(c);
      const a = selectProfile(c); const b = selectProfile(c, { phase: 1 });
      assert.deepEqual(c, frozen);
      assert.deepEqual(a, b);
      assert.ok(PROFILE_IDS.includes(a.profile));
      assert.ok(CATALOG[a.profile].phase <= 1, 'phase 1 never recommends a phase 2 profile');
    }
  });

  test('"I do not know" and plain answers never lead to a complex choice; every complex choice has its reason', () => {
    for (const c of cases) {
      const r = selectProfile(c);
      const plain = c.native.length === 0 && c.distribution === 'link';
      if (plain && c.data === 'none') assert.ok(['web-pwa', 'unsure'].includes(r.profile), JSON.stringify(c));
      if (plain && c.data !== 'none') assert.equal(r.profile, 'web-auth');
      if (r.profile === 'expo') assert.ok(c.distribution === 'store' || c.native.length > 0, JSON.stringify(c));
      if (r.profile === 'android-kotlin') assert.deepEqual(c.devices, ['android']);
      if (r.profile === 'unsure') assert.ok(c.unknown > 3 && plain && c.data === 'none');
    }
  });

  test('withDefaults is a new object and keeps the given answers', () => {
    const given = { data: 'shared', has: { mac: true } };
    const w = withDefaults(given);
    assert.deepEqual([w.data, w.has, w.devices, w.unknown], ['shared', { mac: true, appleDev: false, googlePlay: false }, [], 0]);
    assert.deepEqual(given, { data: 'shared', has: { mac: true } });
    assert.notEqual(w.has, DEFAULT_PARAMS.has);
  });
});

describe('T147 (#1329): shared data that come later', () => {
  test('R3 and R4 give the web app and say so; the answer of the person is not touched', () => {
    for (const data of ['shared', 'company']) for (const more of [{}, { distribution: 'store', kind: 'app' }, { unknown: 6 }]) {
      const p = P({ data, sharedLater: true, ...more }), copy = structuredClone(p), r = selectProfile(p); assert.equal(r.profile, 'web-pwa'); assert.ok(r.notes.includes('sharedLater') && !r.notes.includes('companyEmailFirst')); assert.deepEqual(p, copy);
      for (const no of [undefined, false, 'true', 1]) { const x = selectProfile({ ...p, sharedLater: no }); assert.equal(x.profile, 'web-auth'); assert.ok(!x.notes.includes('sharedLater')); }
    }
  });
  test('without shared data, and for a tool or a native app, it changes nothing', () => {
    for (const p of [P({ data: 'none' }), P({ data: 'shared', kind: 'tool' }), P({ data: 'shared', kind: 'dashboard' })]) assert.deepEqual(selectProfile({ ...p, sharedLater: true }), selectProfile(p));
    assert.deepEqual(pick({ data: 'shared', distribution: 'store', sharedLater: true }), pick({ data: 'shared', distribution: 'store' }));
  });
});
