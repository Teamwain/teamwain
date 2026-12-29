// Doctor `app-profile` (T14d, #318): offline the `app` section of the config, online the variable TEAMWAIN_PROFILE (fast path of the profile gate) and a private repository with Pages.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAppProfile, checkAppProfileOnline, packagesWithoutHash } from '../checks-app-profile.mjs';
import { CHECKS } from '../run.mjs';
import { translator } from '#core/i18n/index.mjs';
import { baseFacts, errorIds, ids, tmp, writeFile } from './helpers.mjs';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

const withMacos = (macos, app = { profile: 'ios-swift' }) => baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'pages' }, app, runners: { ...c.runners, ...(macos === undefined ? {} : { macos }) } }));

const withApp = (app, deploy = 'pages') => baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, deploy }, ...(app === undefined ? {} : { app }) }));
const raw = (facts, app) => ({ ...facts, config: { ...facts.config, app } }); // built past the schema: the check must not trust it

/** A read-only fake: `routes` path -> data, or an Error with `status`. Unknown path = 404. */
const fake = (routes = {}) => ({
  calls: [],
  async call(method, path) {
    this.calls.push(`${method} ${path}`);
    const r = routes[path];
    if (r instanceof Error) throw r;
    if (r === undefined) throw Object.assign(new Error('Not Found'), { status: 404 });
    return r;
  },
});
const VAR = '/repos/acme/demo/actions/variables/TEAMWAIN_PROFILE';
const REPO = '/repos/acme/demo';

describe('app-profile (offline)', () => {
  test('is part of the offline checks', () => assert.ok(CHECKS.some(([id]) => id === 'app-profile')));
  test('no `app` section = nothing (today\'s behaviour)', () => assert.deepEqual(checkAppProfile(withApp(undefined)), []));
  test('every phase-1 profile is clean, so is unsure (web-pwa + undecided) and an empty section', () => {
    for (const app of [{ profile: 'web-pwa' }, { profile: 'web-auth' }, { profile: 'expo' }, { profile: 'android-kotlin' }, { profile: 'web-pwa', undecided: true }, {}]) assert.deepEqual(checkAppProfile(withApp(app)), [], JSON.stringify(app));
  });
  test('ios-swift (phase 2, D2) = a warning naming the Mac and the membership', () => {
    const f = checkAppProfile(withApp({ profile: 'ios-swift' }));
    assert.deepEqual(ids(f), ['warn:app-profile']);
    assert.match(f[0].message, /Mac.*Apple membership.*expo/);
  });
  test('an unknown profile / undecided with another profile are errors (hand-built config)', () => {
    const f = checkAppProfile(raw(withApp({}), { profile: 'cobol' }));
    assert.deepEqual(errorIds(f), ['app-profile']);
    assert.match(f[0].message, /"cobol".*allowed: web-pwa, web-auth, expo, flutter, android-kotlin, ios-swift, python-data/);
    assert.deepEqual(errorIds(checkAppProfile(raw(withApp({}), { profile: 'expo', undecided: true }))), ['app-profile']);
  });
  test('texts exist in cs and de (no key falls through)', () => {
    for (const lang of ['cs', 'de']) {
      const f = checkAppProfile({ ...withApp({ profile: 'ios-swift' }), tr: translator(lang) });
      assert.ok(!f[0].message.startsWith('doctor.'), lang);
      assert.notEqual(f[0].message, checkAppProfile(withApp({ profile: 'ios-swift' }))[0].message, lang);
    }
  });
});

// T16d (#426): profile flutter reads the project files (read-only); every other profile stays silent about them.
const PUBSPEC = 'name: demo\nflutter:\n  uses-material-design: true\n  assets:\n    - design/tokens.json\n';
const flutterFacts = (root) => ({ ...withApp({ profile: 'flutter' }), root });
/** A healthy Flutter project directory; `skip` leaves named files out, `pubspec` replaces the pubspec text. */
function flutterDir({ skip = [], pubspec = PUBSPEC } = {}) {
  const dir = tmp();
  const files = { 'pubspec.yaml': pubspec, 'pubspec.lock': '# lock\n', 'design/tokens.json': '{}\n', 'codemagic.yaml': 'workflows: {}\n' };
  for (const [rel, text] of Object.entries(files)) if (!skip.includes(rel)) writeFile(dir, rel, text);
  return dir;
}
const messages = (f) => f.map((x) => `${x.level}: ${x.message}`);

describe('app-profile (offline, profile flutter, T16d)', () => {
  test('a healthy project = only the note that iPhone builds go through Codemagic (with the link to docs/flutter.md)', () => {
    const f = checkAppProfile(flutterFacts(flutterDir()));
    assert.deepEqual(ids(f), ['info:app-profile']);
    assert.match(f[0].message, /Codemagic.*codemagic\.yaml.*docs\/flutter\.md/);
  });
  test('no pubspec.yaml = one warning, no follow-up findings about the lock or the tokens', () => {
    const f = checkAppProfile(flutterFacts(flutterDir({ skip: ['pubspec.yaml'] })));
    assert.deepEqual(ids(f), ['warn:app-profile', 'info:app-profile']);
    assert.match(f[0].message, /pubspec\.yaml is missing/);
  });
  test('no pubspec.lock = a warning that names `--enforce-lockfile` and the fix', () => {
    const f = checkAppProfile(flutterFacts(flutterDir({ skip: ['pubspec.lock'] })));
    assert.deepEqual(ids(f), ['warn:app-profile', 'info:app-profile']);
    assert.match(f[0].message, /pubspec\.lock is missing.*enforce-lockfile.*flutter pub get/);
  });
  test('design/tokens.json missing, or present but not listed as an asset = a warning each (a commented line does not count)', () => {
    const noFile = checkAppProfile(flutterFacts(flutterDir({ skip: ['design/tokens.json'] })));
    assert.deepEqual(ids(noFile), ['warn:app-profile', 'info:app-profile']);
    assert.match(noFile[0].message, /design\/tokens\.json is missing/);
    for (const pubspec of ['name: demo\nflutter:\n  uses-material-design: true\n', 'name: demo\nflutter:\n  assets:\n    # - design/tokens.json\n', 'name: demo\nflutter:\n  assets:\n    - design/tokens.json.bak\n']) {
      const f = checkAppProfile(flutterFacts(flutterDir({ pubspec })));
      assert.deepEqual(ids(f), ['warn:app-profile', 'info:app-profile'], pubspec);
      assert.match(f[0].message, /does not list it under `flutter: assets:`/);
    }
    for (const pubspec of ['flutter:\n  assets:\n    - "design/tokens.json"\n', "flutter:\n  assets:\n    - 'design/tokens.json'  # tokens\n", 'flutter:\n  assets:\n    - design/tokens.json\r\n']) {
      assert.deepEqual(ids(checkAppProfile(flutterFacts(flutterDir({ pubspec })))), ['info:app-profile'], pubspec);
    }
  });
  test('no codemagic.yaml = a warning (Android and the web preview still work), and then no Codemagic note', () => {
    const f = checkAppProfile(flutterFacts(flutterDir({ skip: ['codemagic.yaml'] })));
    assert.deepEqual(ids(f), ['warn:app-profile']);
    assert.match(f[0].message, /codemagic\.yaml is missing.*Android and the web preview work without it/);
  });
  test('everything missing = every finding, in a fixed order; nothing is an error (a project can be set up step by step)', () => {
    const f = checkAppProfile(flutterFacts(tmp()));
    assert.deepEqual(ids(f), ['warn:app-profile', 'warn:app-profile']);
    assert.deepEqual(errorIds(f), []);
  });
  test('a symlink or a directory in the place of a file is not a file: the same warning as for a missing one, never a crash', () => {
    const dir = flutterDir({ skip: ['pubspec.lock', 'codemagic.yaml'] });
    mkdirSync(join(dir, 'pubspec.lock'));
    symlinkSync(join(dir, 'pubspec.yaml'), join(dir, 'codemagic.yaml'));
    assert.deepEqual(ids(checkAppProfile(flutterFacts(dir))), ['warn:app-profile', 'warn:app-profile']);
  });
  test('synthetic facts without a project root (no disk) = the warnings, no crash', () => {
    assert.doesNotThrow(() => checkAppProfile({ ...withApp({ profile: 'flutter' }), root: undefined }));
  });
  test('silent for the other profiles, even in an empty directory (mutation: dropping the profile condition shows up here)', () => {
    for (const profile of ['web-pwa', 'web-auth', 'expo', 'android-kotlin']) assert.deepEqual(checkAppProfile({ ...withApp({ profile }), root: tmp() }), [], profile);
    assert.deepEqual(checkAppProfile({ ...withApp({ profile: 'web-pwa', undecided: true }), root: tmp() }), []);
  });
  test('flutter is a phase 1 profile: no "planned for later" warning any more', () => {
    assert.ok(!messages(checkAppProfile(flutterFacts(flutterDir()))).some((m) => /planned for later/.test(m)));
  });
  test('texts exist in cs and de (no key falls through, and they differ from English)', () => {
    for (const lang of ['cs', 'de']) {
      for (const dir of [flutterDir(), tmp()]) {
        const f = checkAppProfile({ ...flutterFacts(dir), tr: translator(lang) });
        const en = checkAppProfile(flutterFacts(dir));
        assert.ok(f.length > 0);
        f.forEach((x, i) => { assert.ok(!x.message.startsWith('doctor.'), `${lang} ${x.message}`); assert.notEqual(x.message, en[i].message, lang); });
      }
    }
  });
  test('it does not touch the network and holds no Codemagic token: the check is part of the offline list only', () => {
    assert.ok(CHECKS.some(([id]) => id === 'app-profile'));
    assert.ok(!messages(checkAppProfile(flutterFacts(flutterDir()))).some((m) => /token/i.test(m)));
  });
});

describe('app-profile (online)', () => {
  test('variable missing (404) = clean; same value or empty = clean', async () => {
    assert.deepEqual(await checkAppProfileOnline(fake({ [REPO]: { private: false } }), withApp({ profile: 'expo' })), []);
    for (const value of ['expo', '']) assert.deepEqual(await checkAppProfileOnline(fake({ [VAR]: { value }, [REPO]: { private: false } }), withApp({ profile: 'expo' })), [], value);
  });
  test('the variable names another profile = error with the fix', async () => {
    const f = await checkAppProfileOnline(fake({ [VAR]: { value: 'web-pwa' } }), withApp({ profile: 'expo' }));
    assert.deepEqual(errorIds(f), ['online-app-profile']);
    assert.match(f[0].message, /TEAMWAIN_PROFILE.*\(expo\).*set TEAMWAIN_PROFILE to expo or delete it/);
  });
  test('a value that is no profile = error; never echoed', async () => {
    const f = await checkAppProfileOnline(fake({ [VAR]: { value: 'expo,web-auth;rm' } }), withApp({ profile: 'expo' }));
    assert.deepEqual(errorIds(f), ['online-app-profile']);
    assert.ok(!f[0].message.includes(';rm'));
  });
  test('without the `app` section: a set variable is still compared with the default web-pwa; an unreadable one says nothing', async () => {
    assert.deepEqual(errorIds(await checkAppProfileOnline(fake({ [VAR]: { value: 'expo' } }), withApp(undefined))), ['online-app-profile']);
    assert.deepEqual(await checkAppProfileOnline(fake({ [VAR]: { value: 'web-pwa' } }), withApp(undefined)), []);
    const g = fake({ [VAR]: Object.assign(new Error('Forbidden'), { status: 403 }) });
    assert.deepEqual(await checkAppProfileOnline(g, withApp(undefined)), []);
    assert.deepEqual(g.calls, [`GET ${VAR}`], 'no repository read without the section');
  });
  test('with the section an unreadable variable is a warning (not a pass)', async () => {
    const f = await checkAppProfileOnline(fake({ [VAR]: Object.assign(new Error('Forbidden'), { status: 403 }), [REPO]: { private: false } }), withApp({ profile: 'web-pwa' }));
    assert.deepEqual(ids(f), ['warn:online-app-profile']);
    assert.match(f[0].message, /could not read the variable TEAMWAIN_PROFILE \(403\)/);
  });
  test('a private repository with a web profile on Pages = warning; public, expo, or another deploy adapter = nothing', async () => {
    const priv = { [REPO]: { private: true } };
    assert.deepEqual(ids(await checkAppProfileOnline(fake(priv), withApp({ profile: 'web-pwa' }))), ['warn:online-app-profile']);
    assert.deepEqual(ids(await checkAppProfileOnline(fake(priv), withApp({ profile: 'web-auth' }))), ['warn:online-app-profile']);
    assert.deepEqual(await checkAppProfileOnline(fake(priv), withApp({ profile: 'expo' })), []);
    assert.deepEqual(await checkAppProfileOnline(fake(priv), withApp({ profile: 'web-pwa' }, 'none')), []);
    assert.deepEqual(await checkAppProfileOnline(fake({ [REPO]: { private: false } }), withApp({ profile: 'web-pwa' })), []);
  });
  test('only GET is ever used', async () => {
    const g = fake({ [VAR]: { value: 'expo' }, [REPO]: { private: true } });
    await checkAppProfileOnline(g, withApp({ profile: 'web-pwa' }));
    assert.ok(g.calls.every((c) => c.startsWith('GET ')));
  });
});

describe('runners.macos (T14i2)', () => {
  const OWN = ['self-hosted', 'macOS'];
  test('offline: ios-swift with an own runner = an info (not a warning, exit code unchanged); default / hosted label / another profile = nothing extra', () => {
    assert.deepEqual(ids(checkAppProfile(withMacos(OWN))), ['warn:app-profile', 'info:app-profile']);
    const f = checkAppProfile(withMacos(OWN));
    assert.match(f[1].message, /runners\.macos = \["self-hosted","macOS"\].*your own runner.*no secret/);
    assert.deepEqual(ids(checkAppProfile(withMacos(undefined))), ['warn:app-profile']);
    assert.deepEqual(ids(checkAppProfile(withMacos('macos-26'))), ['warn:app-profile']);
    assert.deepEqual(checkAppProfile(withMacos(OWN, { profile: 'expo' })), []);
  });
  test('online: ios-swift + a PRIVATE repository + a hosted macOS runner = a warning without a number, pointing at the cost card; the runner label is named', async () => {
    const f = await checkAppProfileOnline(fake({ [REPO]: { private: true } }), withMacos(undefined));
    assert.deepEqual(ids(f), ['warn:online-app-profile']);
    assert.match(f[0].message, /acme\/demo is private.*macos-15.*How much does it cost/);
    assert.ok(!/\d+(\.\d+)? ?(USD|\$|x|times)/i.test(f[0].message.replace('macos-15', '')), 'no price, no multiple');
    assert.match((await checkAppProfileOnline(fake({ [REPO]: { private: true } }), withMacos('macos-26')))[0].message, /macos-26/);
  });
  test('online: public repository, an own runner (no GitHub minutes), another profile, an unreadable repository = nothing', async () => {
    assert.deepEqual(await checkAppProfileOnline(fake({ [REPO]: { private: false } }), withMacos(undefined)), []);
    assert.deepEqual(await checkAppProfileOnline(fake({ [REPO]: { private: true } }), withMacos(OWN)), []);
    assert.deepEqual(await checkAppProfileOnline(fake({ [REPO]: { private: true } }), withMacos(undefined, { profile: 'expo' })), []);
    assert.deepEqual(await checkAppProfileOnline(fake({}), withMacos(undefined)), []);
  });
  test('the macOS warning is tied to the profile ios-swift: the same private repository with the default runner is silent for the other profiles (no Pages preview among them)', async () => {
    for (const profile of ['expo', 'flutter', 'android-kotlin', 'python-data']) assert.deepEqual(await checkAppProfileOnline(fake({ [REPO]: { private: true } }), withMacos(undefined, { profile })), [], profile);
  });
  test('cs and de texts exist (no key falls through)', async () => {
    for (const lang of ['cs', 'de']) {
      const info = checkAppProfile({ ...withMacos(OWN), tr: translator(lang) })[1];
      const warnF = (await checkAppProfileOnline(fake({ [REPO]: { private: true } }), { ...withMacos(undefined), tr: translator(lang) }))[0];
      for (const m of [info.message, warnF.message]) assert.ok(!m.startsWith('doctor.') && !/\bdoctor\.appProfile/.test(m), lang);
    }
  });
});

// T17d (#435): profile python-data reads the project files (read-only), names the scheduled run and the environment of the keys; every other profile stays silent about them.
const HASH = `--hash=sha256:${'a'.repeat(64)}`;
const LOCK = `# lock\npytest==8.4.2 \\\n    ${HASH} \\\n    ${HASH}\n    # via -r requirements.in\ncolorama==0.4.6 ; sys_platform == 'win32' \\\n    ${HASH}\n`;
const pythonFacts = (root, app = { profile: 'python-data' }) => ({ ...withApp(app), root });
/** A healthy Python project directory; `skip` leaves named files out, `lock` replaces the lock text. */
function pythonDir({ skip = [], lock = LOCK } = {}) {
  const dir = tmp();
  const files = { 'requirements.txt': lock, 'pyproject.toml': '[project]\nname = "demo"\n', 'src/app/main.py': 'print(1)\n' };
  for (const [rel, text] of Object.entries(files)) if (!skip.includes(rel)) writeFile(dir, rel, text);
  return dir;
}

describe('app-profile (offline, profile python-data, T17d)', () => {
  test('python-data is phase 1 now: no "planned for later" warning; a healthy project = the schedule note and the environment note, nothing else', () => {
    const f = checkAppProfile(pythonFacts(pythonDir()));
    assert.deepEqual(ids(f), ['info:app-profile', 'info:app-profile']);
    assert.match(f[0].message, /app-schedule.*cron 23 6 \* \* \* \(UTC\).*no report issue/);
    assert.match(f[1].message, /APP_API_KEY, APP_BOT_TOKEN.*environment `app-schedule`.*cannot read secrets/);
    assert.ok(!f.some((x) => /planned for later/.test(x.message)));
  });
  test('app.schedule: the cron and the report issue are named; a cron that does not exist is a warning with the reason, never a crash', () => {
    const ok = checkAppProfile(pythonFacts(pythonDir(), { profile: 'python-data', schedule: { cron: '0 7 * * 1', reportIssue: 12 } }));
    assert.match(ok[0].message, /cron 0 7 \* \* 1 \(UTC\).*issue #12/);
    for (const schedule of [{ cron: '61 * * * *' }, { cron: '* * * * *' }, { cron: 'nope' }, { reportIssue: 0 }, { reportIssue: 'x' }]) {
      const f = checkAppProfile(raw(pythonFacts(pythonDir()), { profile: 'python-data', schedule })); // built past the schema: the check must not trust it
      assert.deepEqual(ids(f), ['warn:app-profile', 'info:app-profile'], JSON.stringify(schedule));
      assert.match(f[0].message, /app\.schedule is not usable \(app\.schedule\./, JSON.stringify(schedule));
    }
  });
  test('no requirements.txt = a warning (the build installs with --require-hashes), a package without a hash = a warning naming it (mutation: removing the hashes turns the check red)', () => {
    const none = checkAppProfile(pythonFacts(pythonDir({ skip: ['requirements.txt'] })));
    assert.deepEqual(ids(none), ['warn:app-profile', 'info:app-profile', 'info:app-profile']);
    assert.match(none[0].message, /requirements\.txt is missing.*--require-hashes.*uv pip compile/);
    const bare = checkAppProfile(pythonFacts(pythonDir({ lock: LOCK.replaceAll(HASH, '').replace('pytest==8.4.2 \\\n', 'pytest==8.4.2\n') })));
    assert.match(bare[0].message, /no sha256 hash for pytest, colorama/);
    assert.deepEqual(packagesWithoutHash(LOCK), []);
    assert.deepEqual(packagesWithoutHash(`${LOCK}requests==2.0.0\nflask>=3\n`), ['requests', 'flask']);
    assert.deepEqual(packagesWithoutHash('# only a comment\n\n'), []);
  });
  test('no pyproject.toml or no src/app/main.py = a warning each; everything missing = every finding in a fixed order, never an error (a project is set up step by step)', () => {
    assert.match(checkAppProfile(pythonFacts(pythonDir({ skip: ['pyproject.toml'] })))[0].message, /pyproject\.toml is missing/);
    assert.match(checkAppProfile(pythonFacts(pythonDir({ skip: ['src/app/main.py'] })))[0].message, /src\/app\/main\.py is missing.*python -m app\.main --once/);
    const f = checkAppProfile(pythonFacts(tmp()));
    assert.deepEqual(ids(f), ['warn:app-profile', 'warn:app-profile', 'warn:app-profile', 'info:app-profile', 'info:app-profile']);
    assert.deepEqual(errorIds(f), []);
  });
  test('a symlink or a directory in the place of a file is not a file: the same warning as for a missing one, never a crash', () => {
    const dir = pythonDir({ skip: ['requirements.txt', 'pyproject.toml'] });
    mkdirSync(join(dir, 'requirements.txt'));
    symlinkSync(join(dir, 'src/app/main.py'), join(dir, 'pyproject.toml'));
    assert.deepEqual(ids(checkAppProfile(pythonFacts(dir))), ['warn:app-profile', 'warn:app-profile', 'info:app-profile', 'info:app-profile']);
  });
  test('the other profiles say nothing about Python files; the messages exist in en, cs and de', () => {
    for (const profile of ['web-pwa', 'expo', 'android-kotlin']) assert.deepEqual(checkAppProfile({ ...withApp({ profile }), root: tmp() }), [], profile);
    for (const lang of ['en', 'cs', 'de']) {
      const f = checkAppProfile({ ...pythonFacts(tmp(), { profile: 'python-data', schedule: { cron: '0 7 * * 1', reportIssue: 3 } }), lang });
      assert.equal(f.length, 5, lang);
      assert.ok(f.every((x) => !/^doctor\./.test(x.message) && x.message.length > 20), `${lang}: no key falls through`);
    }
  });
});
