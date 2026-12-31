// Doctor and the Expo path (T14h5, #368): `build` check with the real adapter build-eas + the note "profile expo without adapters.build = eas".
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBuild, loadBuildDiagnose } from '../checks-build.mjs';
import { translator } from '#core/i18n/index.mjs';
import { buildStarter } from '#core/build/starter.mjs';
import { baseFacts, ids } from './helpers.mjs';

const OPTS = { 'build-eas': { ...buildStarter('eas').adapterOptions['build-eas'], projectId: '0a1b2c3d-1111-2222-3333-444455556666' } };
const facts = async (app, build, opts = OPTS, env = { EXPO_TOKEN: 'x' }) => {
  const f = baseFacts({ env }, (c) => ({ ...c, ...(app ? { app } : {}), adapters: { ...c.adapters, ...(build ? { build } : {}) }, adapterOptions: { ...c.adapterOptions, ...opts } }));
  f.buildDiagnose = await loadBuildDiagnose(f.config);
  return f;
};

describe('build check for the Expo path', () => {
  test('profile expo without build eas = an info, never a warning or an error (exit code stays 0)', async () => {
    for (const build of [undefined, 'none']) assert.deepEqual(ids(checkBuild(await facts({ profile: 'expo' }, build))), ['info:build-expo-eas'], String(build));
  });
  test('the note is in cs and de too (no key falls through)', async () => {
    const en = checkBuild(await facts({ profile: 'expo' }))[0].message;
    for (const lang of ['cs', 'de']) {
      const m = checkBuild({ ...(await facts({ profile: 'expo' })), tr: translator(lang) })[0].message;
      assert.ok(!m.startsWith('doctor.') && m !== en, lang);
    }
  });
  test('other profiles and a missing `app` section: no note', async () => {
    for (const app of [undefined, { profile: 'web-pwa' }, { profile: 'flutter' }]) assert.deepEqual(checkBuild(await facts(app)), [], JSON.stringify(app));
  });
  test('profile expo with build eas and filled options = clean', async () => assert.deepEqual(checkBuild(await facts({ profile: 'expo' }, 'eas')), []));
  test('EXPO_TOKEN missing = a warning with the NAME only', async () => {
    const f = checkBuild(await facts({ profile: 'expo' }, 'eas', OPTS, {}));
    assert.deepEqual(ids(f), ['warn:build-token-missing']);
    assert.match(f[0].message, /EXPO_TOKEN/);
  });
  test('projectId still a placeholder (the starter value) = an error', async () => {
    const f = checkBuild(await facts({ profile: 'expo' }, 'eas', { 'build-eas': buildStarter('eas').adapterOptions['build-eas'] }));
    assert.ok(ids(f).includes('error:build-project-id'), ids(f).join());
  });
  test('a token value never appears in a finding', async () => {
    const f = checkBuild(await facts({ profile: 'expo' }, 'eas', { 'build-eas': buildStarter('eas').adapterOptions['build-eas'] }, { EXPO_TOKEN: 'SECRETVALUE123' }));
    assert.ok(!JSON.stringify(f).includes('SECRETVALUE123'));
  });
});
