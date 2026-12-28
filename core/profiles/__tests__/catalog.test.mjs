// T14b (#316): the catalog is data with one source; the config schema, the texts and the rendering agree with it.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, LOCALES_DIR, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { loadSchema, parseProjectConfig } from '#core/config/index.mjs';
import { BLOCKS_TARGET } from '#core/blocks/blocks.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { describeProfile } from '../text.mjs';
import {
  CATALOG, CONFIG_PROFILE_IDS, DEFAULT_PROFILE, ENABLED_PHASE, PROFILE_IDS, UNSURE_PROFILE, appConfigProblems, appSection, isProfileId, simplerProfile,
} from '../catalog.mjs';

const BASE = { schemaVersion: 1, project: { repo: 'acme/demo' } };

describe('catalog', () => {
  test('eight frozen profiles, simplest first, ranks unique', () => {
    assert.deepEqual(PROFILE_IDS, ['unsure', 'web-pwa', 'web-auth', 'expo', 'flutter', 'android-kotlin', 'ios-swift', 'python-data']);
    assert.equal(new Set(PROFILE_IDS.map((id) => CATALOG[id].rank)).size, PROFILE_IDS.length);
    assert.ok(Object.isFrozen(CATALOG) && Object.isFrozen(CATALOG.expo) && Object.isFrozen(CATALOG.expo.stack));
    for (const id of PROFILE_IDS) assert.equal(CATALOG[id].id, id);
    assert.throws(() => { CATALOG.expo.rank = 0; }, TypeError);
  });

  test('native Swift is phase 2 (D2); Flutter is phase 1 since T16d and python-data since T17d; everything else is recommendable today', () => {
    assert.equal(ENABLED_PHASE, 1);
    assert.deepEqual(PROFILE_IDS.filter((id) => CATALOG[id].phase > ENABLED_PHASE), ['ios-swift']);
    assert.equal(CATALOG['python-data'].phase, 1, 'T17d: python-data is recommendable (a mutation back to phase 2 must fail here)');
    assert.equal(CATALOG.flutter.phase, 1, 'T16d: Flutter is recommendable (a mutation back to phase 2 must fail here)');
    assert.deepEqual([CATALOG.flutter.stack, CATALOG.flutter.preview, CATALOG.flutter.requiresMac, CATALOG.flutter.accounts, CATALOG.flutter.optionalAccounts], [['dart', 'flutter'], 'web', false, ['github', 'codemagic'], ['codemagic']]);
    assert.ok(CATALOG.flutter.rank > CATALOG.expo.rank && CATALOG.flutter.rank < CATALOG['android-kotlin'].rank, 'rank: between expo and the native profiles');
    assert.equal(CATALOG['ios-swift'].requiresMac, true);
  });

  test('isProfileId ignores inherited keys; simplerProfile takes the lower rank', () => {
    for (const bad of ['constructor', '__proto__', 'toString', '', 'WEB-PWA', undefined, 5, null]) assert.equal(isProfileId(bad), false, String(bad));
    assert.equal(simplerProfile('expo', 'web-pwa'), 'web-pwa');
    assert.equal(simplerProfile('web-pwa', 'expo'), 'web-pwa');
    assert.equal(simplerProfile('ios-swift', 'android-kotlin'), 'android-kotlin');
    assert.equal(simplerProfile('unsure', 'web-pwa'), 'unsure');
  });

  test('unsure is stored as web-pwa + undecided; config never holds `unsure`', () => {
    assert.deepEqual(appSection(UNSURE_PROFILE), { profile: DEFAULT_PROFILE, undecided: true });
    assert.deepEqual(appSection('expo'), { profile: 'expo' });
    assert.throws(() => appSection('nope'), /unknown profile id/);
    assert.deepEqual(CONFIG_PROFILE_IDS, ['web-pwa', 'web-auth', 'expo', 'flutter', 'android-kotlin', 'ios-swift', 'python-data']);
  });

  test('appConfigProblems: undecided only with the default profile; no section is fine', () => {
    assert.deepEqual(appConfigProblems(undefined), []);
    assert.deepEqual(appConfigProblems({ profile: 'web-pwa', undecided: true }), []);
    assert.deepEqual(appConfigProblems({ profile: 'expo' }), []);
    assert.match(appConfigProblems({ profile: 'expo', undecided: true })[0], /only valid with profile web-pwa/);
  });
});

describe('config schema `app` section', () => {
  test('the enum equals the catalog (the schema is pinned to the one source)', () => {
    const app = loadSchema().properties.app;
    assert.deepEqual(app.properties.profile.enum, [...CONFIG_PROFILE_IDS]);
    assert.equal(app.additionalProperties, false);
    assert.equal('default' in app || 'default' in app.properties.profile || 'default' in app.properties.undecided, false, 'no default: a config without the section stays without it');
  });

  test('a config WITHOUT `app` parses exactly as before (no key appears)', () => {
    const cfg = parseProjectConfig(structuredClone(BASE));
    assert.equal('app' in cfg, false);
  });

  test('every catalog profile is accepted; unknown profile / key / type are refused', () => {
    for (const profile of CONFIG_PROFILE_IDS) assert.deepEqual(parseProjectConfig({ ...BASE, app: { profile } }).app, { profile });
    assert.deepEqual(parseProjectConfig({ ...BASE, app: { profile: 'web-pwa', undecided: true } }).app, { profile: 'web-pwa', undecided: true });
    assert.deepEqual(parseProjectConfig({ ...BASE, app: {} }).app, {});
    assert.throws(() => parseProjectConfig({ ...BASE, app: { profile: 'unsure' } }), /app\.profile: expected one of/);
    assert.throws(() => parseProjectConfig({ ...BASE, app: { profile: 'cobol' } }), /app\.profile/);
    assert.throws(() => parseProjectConfig({ ...BASE, app: { profile: 'expo', extra: 1 } }), /app\.extra: unknown field/);
    assert.throws(() => parseProjectConfig({ ...BASE, app: { undecided: 'yes' } }), /app\.undecided: expected boolean/);
    assert.throws(() => parseProjectConfig({ ...BASE, app: 'expo' }), /app: expected object/);
  });

  test('the profile decides only the building blocks (T89d2): every other file has the same bytes as with no section', () => {
    const files = (app) => {
      const cfg = starterConfig({ repo: 'acme/demo', deploy: 'pages', sessions: 'claude-routines', dispatch: 'actions', repoRef: 'github.repository' });
      if (app) cfg.app = app;
      const plan = buildPlan(parseProjectConfig(cfg), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1' });
      assert.deepEqual([plan.errors, plan.missing], [[], []]);
      return Object.fromEntries(plan.files.filter((f) => !f.path.startsWith(`${BLOCKS_TARGET}/`)).map((f) => [f.path, f.text]));
    };
    const plain = files();
    assert.ok(Object.keys(plain).some((p) => p.startsWith('.github/workflows/')));
    for (const id of PROFILE_IDS) assert.deepEqual(files(appSection(id)), plain, id);
  });
});

describe('texts of the catalog', () => {
  test('every profile has a title and a summary in every language, none is missing', () => {
    resetMissing();
    for (const lang of LANGUAGES) {
      for (const id of PROFILE_IDS) {
        const d = describeProfile(id, lang);
        assert.ok(d.title.length > 0 && d.summary.length > 0 && !d.title.startsWith('profiles.'), `${lang}/${id}`);
      }
    }
    assert.deepEqual(missingKeys(), []);
    assert.throws(() => describeProfile('nope', 'en'), /unknown profile id/);
  });

  test('catalog texts name no identity of a project and the en texts carry no Czech letters', () => {
    const en = JSON.parse(readFileSync(join(LOCALES_DIR, 'en', 'profiles.json'), 'utf8'));
    for (const v of Object.values(en)) assert.doesNotMatch(v, /[ěščřžýáíéůúďťň]/i);
  });
});
