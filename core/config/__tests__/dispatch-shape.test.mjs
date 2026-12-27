// T94m (#968): the Dispatcher data never loses a setting silently - the start (loadDispatchConfig) and `doctor` see the same problems, older notations are converted.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { copyProject } from '#core/fixtures/project.mjs';
import { loadProjectFile, protectedProjectPaths, readDispatchSource } from '#core/config/index.mjs';
import { DISPATCH_DEFAULTS, loadDispatchConfig } from '#core/config/dispatch.mjs';
import { upgradeDispatch } from '#core/config/dispatch-legacy.mjs';
import { dispatchProblems, problemText } from '#core/config/dispatch-shape.mjs';
import { loadFactoryRepos } from '#core/dispatch/factory-repos.mjs';
import { collectFacts } from '#core/doctor/facts.mjs';
import { checkDispatchData } from '#core/doctor/checks-dispatch-data.mjs';
import { LANGUAGES, missingKeys, resetMissing, translator } from '#core/i18n/index.mjs';

const APP = { mode: 'app', appId: 11, installationId: 22, keyFileEnv: 'APP_KEY_FILE' };
const ACCOUNTS = [{ id: 'main', adapter: 'claude-routines', secretEnv: 'MAIN_KEY' }];
const REG = { schemaVersion: 1, defaultRepo: 'acme/web', repos: { 'acme/web': { projectId: 'web', enabled: true, mode: 'live', baseBranches: ['main'], defaultBase: 'main', merge: 'chat', routinesAttached: true } } };
const DATA = 'deploy/dispatch.json';
const REGISTRY = 'deploy/factory-repos.json';

/** A copy of the sample project with `over` merged into its Dispatcher data (and an optional registry file). */
function projectWith(over = {}, registry) {
  const root = copyProject();
  const file = join(root, DATA);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...over }));
  if (registry !== undefined) writeFileSync(join(root, REGISTRY), typeof registry === 'string' ? registry : JSON.stringify(registry));
  return root;
}
const findings = (root) => checkDispatchData(collectFacts(root));
const codes = (over, registry = null) => dispatchProblems({ raw: { schemaVersion: 1, routines: {}, ...over }, registry }, { defaults: DISPATCH_DEFAULTS, repo: 'acme/web' }).map((p) => p.code);

/** The start refuses and doctor reports an error, both naming `field` and neither showing `secret`. */
function refused(root, field, secret) {
  let start = '';
  assert.throws(() => loadDispatchConfig(root), (e) => { start = e.message; return true; });
  const errors = findings(root).filter((f) => f.level === 'error').map((f) => f.message);
  assert.ok(errors.length > 0, 'doctor is silent');
  for (const text of [start, errors.join('\n')]) {
    assert.ok(text.includes(field), text);
    if (secret) assert.ok(!text.includes(secret), 'a value leaked');
  }
}

describe('today`s data', () => {
  test('the sample, the defaults and every documented field pass; doctor says nothing', () => {
    assert.deepEqual(findings(copyProject()), []);
    assert.doesNotThrow(() => loadDispatchConfig(copyProject()));
    assert.deepEqual(codes(structuredClone(DISPATCH_DEFAULTS)), []);
    assert.deepEqual(codes({
      $comment: 'x', _note: 'y', repo: 'acme/web', accounts: ACCOUNTS, roles: { reviewerB: { account: 'main' } }, factoryRepos: REG, identity: { mode: 'pat' },
      tokenWatch: { usageFile: '/x', routinesStall: { windowMin: 1 }, weekReset: { timezone: 'UTC' }, unitsPerRun: { 'a:b': 1 } }, mergeWatch: { allowed: { someone: 'any' } }, sign: { notifyEnv: { token: 'A' } },
      chat: { waitMin: 1, minIntervalMin: 1, stopApp: 'x' }, revize: { enabled: false, timezone: 'UTC' }, recenzentB: { codeTtlMin: 5 }, adaptive: { underPlanGapPct: 1, tempo: { own: {} } }, paths: { mode: '/x' },
      label: { canary: { any: 1 } }, touchesRules: { newModulePattern: 'x', trainFiles: ['y'] }, routines: { a: { druh: 'chat', model: 'opus', enabled: true, sharesWith: 'b', riziko: 'A' } },
    }), []);
  });
  test('data without an older notation are not changed', () => {
    const raw = JSON.parse(readFileSync(join(copyProject(), DATA), 'utf8'));
    assert.deepEqual(upgradeDispatch(raw), { data: raw, used: [] });
  });
});

describe('an unknown or misspelled field = an error in doctor and at the start', () => {
  for (const [name, over, field] of [
    ['top level', { stateIsue: { number: 5 } }, 'stateIssue'],
    ['section', { stateIssue: { numbr: 5 } }, 'stateIssue.numbr'],
    ['nested section', { tokenWatch: { thresholds: { redPercentage: 1 } } }, 'tokenWatch.thresholds.redPercentage'],
    ['routine', { routines: { 'implementator-sonnet': { druh: 'implementator', model: 'sonnet', idEnv: 'X' } } }, 'routines.implementator-sonnet.idEnv'],
    ['App key', { identity: { ...APP, keyFileEnv: undefined, privateKeyPath: '/etc/demo/hidden.pem' } }, 'keyFileEnv'],
    ['other repo', { repo: 'other/hidden' }, 'project.repo'],
  ]) test(name, () => refused(projectWith(over), field, 'hidden'));
  test('a pasted secret is never shown, not even as a name of a field', () => {
    const secret = `gh${'p_'}${'a1B2'.repeat(9)}`;
    refused(projectWith({ [secret]: 1 }), '?', secret);
    refused(projectWith({ identity: { mode: secret } }), 'identity.mode', secret);
    refused(projectWith({ identity: { ...APP, keyFileEnv: undefined, keyFile: secret } }), 'identity.keyFile', secret);
    refused(projectWith({ accounts: ACCOUNTS, roles: { reviewerB: secret } }), 'reviewerB', secret);
  });
  for (const [name, secret] of [['AWS key', `AK${'IA'}IOSFODNN7EXAMPLE`], ['AI key', `sk${'-pr'}oj-a1B2c3D4e5`]]) {
    test(`a short secret used as a name (${name}) is hidden at every level`, () => {
      const entry = REG.repos['acme/web'];
      for (const [over, field] of [
        [{ [secret]: 1 }, '?'], [{ identity: { ...APP, [secret]: 1 } }, 'identity.?'], [{ chat: { waitMin: 5, minIntervalMin: 15, [secret]: 1 } }, 'chat.?'],
        [{ routines: { [secret]: { druh: 'implementator', model: 'sonnet', idEnv: 'X' } } }, 'routines.?.idEnv'],
        [{ factoryRepos: { ...REG, [secret]: 1 } }, 'factoryRepos.?'],
        [{ factoryRepos: { ...REG, repos: { ...REG.repos, [`acme/${secret}`]: { ...entry, merge: 'x' } } } }, 'repos["acme/[REDACTED]"].merge'],
      ]) refused(projectWith(over), field, secret);
    });
  }
  test('`repo` in other letter case is the same repo', () => {
    assert.deepEqual(codes({ repo: 'ACME/Web' }), []);
    assert.deepEqual(codes({ repo: 'acme/web2' }), ['repo']);
    assert.deepEqual(codes({ repo: 5 }), ['repo']);
    const root = copyProject(); const { repo } = JSON.parse(readFileSync(join(root, 'teamwain.config.json'), 'utf8')).project;
    assert.notEqual(repo.toUpperCase(), repo);
    assert.doesNotThrow(() => loadDispatchConfig(projectWith({ repo: repo.toUpperCase() })));
  });
  test('a plain note is refused too and every such message offers `$` and `_`', () => {
    for (const over of [{ comment: 'x' }, { stateIsue: 1 }, { identity: { mode: 'pat', comment: 'x' } }, { chat: { waitMin: 5, minIntervalMin: 15, comment: 'x' } }]) {
      const [p] = dispatchProblems({ raw: { schemaVersion: 1, routines: {}, ...over } }, { defaults: DISPATCH_DEFAULTS });
      for (const lang of LANGUAGES) assert.match(problemText(p, translator(lang)), /`\$`.*`_`/, `${lang} ${JSON.stringify(over)}`);
    }
    assert.deepEqual(codes({ $comment: 'x', _comment: 'y', chat: { $comment: 'z' }, routines: { a: { _why: 'w' } } }), []);
  });
  test('unreadable data are an error of doctor', () => {
    const root = copyProject(); writeFileSync(join(root, DATA), '{');
    assert.deepEqual(findings(root).map((f) => `${f.level}:${f.id}`), ['error:dispatch-data']);
  });
});

describe('older notations', () => {
  test('App key: a path and ids written as text are read; two keys or a half-written App are refused', () => {
    const root = projectWith({ identity: { mode: 'app', appId: '11', installationId: '22', keyFile: '/etc/demo/key.pem' } });
    assert.deepEqual(loadDispatchConfig(root).identity, { mode: 'app', appId: 11, installationId: 22, keyFile: '/etc/demo/key.pem' });
    assert.deepEqual(findings(root).map((f) => `${f.level}:${f.id}`), ['info:dispatch-data-legacy', 'warn:dispatch-pat-fallback']);
    assert.deepEqual(codes({ identity: { ...APP, keyFile: '/etc/demo/key.pem' } }), ['twoKeys']);
    for (const bad of [{ ...APP, mode: 'App' }, { ...APP, mode: undefined }, { ...APP, appId: 'x' }, { ...APP, keyFileEnv: undefined }, { ...APP, patFallback: 'yes' }, 'app']) assert.deepEqual(codes({ identity: bad }), ['identity'], JSON.stringify(bad));
  });
  test('role map: older names and plain ids are read; a conflict and a map of variables are refused with an example', () => {
    const root = projectWith({ accounts: ACCOUNTS, roles: { 'recenzent-b': 'main', opravar: { account: 'main' } } });
    assert.deepEqual(loadDispatchConfig(root).roles, { reviewerB: { account: 'main' }, fixer: { account: 'main' } });
    const two = [...ACCOUNTS, { ...ACCOUNTS[0], id: 'other' }];
    assert.deepEqual(codes({ accounts: two, roles: { opravar: 'main', fixer: 'other' } }), ['roles']);
    assert.deepEqual(codes({ roles: { reviewerB: 'missing' } }), ['roles']);
    refused(projectWith({ roles: { 'recenzent-a': 'ROUTINE_A' } }), 'adapterOptions', 'ROUTINE_A"');
  });
  test('registry: the older file next to the data is read by every reader and protected; a conflict or a broken file is refused', () => {
    const root = projectWith({}, REG);
    assert.deepEqual(loadDispatchConfig(root).factoryRepos, REG);
    assert.deepEqual(loadFactoryRepos(root), REG);
    assert.deepEqual(findings(root).map((f) => f.id), ['dispatch-data-legacy']);
    assert.deepEqual(codes({ factoryRepos: REG }, { path: REGISTRY, data: { ...REG, $comment: 'x' } }), ['twoRegistries']);
    assert.deepEqual(codes({ factoryRepos: REG }, { path: REGISTRY, data: Object.fromEntries(Object.entries(REG).reverse()) }), []);
    refused(projectWith({}, '{'), REGISTRY);
    refused(projectWith({}, { ...REG, defaultRepo: 'x/y' }), REGISTRY);
    assert.ok(protectedProjectPaths(copyProject()).includes(REGISTRY), 'protected even before it exists');
  });
  test('registry: an error in the older file names that file, in every language, and doctor does not say that it works', () => {
    for (const lang of LANGUAGES) {
      const root = projectWith({}, { schemaVersion: 2 });
      const config = join(root, 'teamwain.config.json'); const c = JSON.parse(readFileSync(config, 'utf8'));
      writeFileSync(config, JSON.stringify({ ...c, project: { ...c.project, language: lang } }));
      const text = translator(lang)('dispatch.data.registry', { field: 'schemaVersion', example: '{"schemaVersion": 1, "defaultRepo": "o/r", "repos": {"o/r": {…}}}' });
      assert.throws(() => loadDispatchConfig(root), { message: `${REGISTRY}: ${text}` });
      const said = checkDispatchData({ ...collectFacts(root), tr: translator(lang) });
      assert.deepEqual(said.map((f) => [f.level, f.message]), [['error', `${REGISTRY}: ${text}`]]);
    }
    refused(projectWith({ factoryRepos: { schemaVersion: 2 } }), `${DATA}: `);
  });
  test('registry: the message names the place in the language of the project, never the Czech text of the validator', () => {
    const entry = REG.repos['acme/web'];
    const broken = (over) => ({ ...REG, repos: { 'acme/web': { ...entry, ...over } } });
    for (const [reg, code, field] of [
      [broken({ merge: 'x' }), 'registry', 'repos["acme/web"].merge'], [broken({ enabled: false }), 'registry', 'repos["acme/web"].enabled'], [broken({ riskDefault: 'B' }), 'registry', 'repos["acme/web"].riskDefault'],
      [broken({ note: 'x' }), 'registryField', 'repos["acme/web"].note'], [{ ...REG, extra: 1 }, 'registryField', 'factoryRepos.extra'], [{ ...REG, defaultRepo: 'x/y' }, 'registry', 'defaultRepo'], [[], 'registry', 'factoryRepos'],
    ]) {
      const [p] = dispatchProblems({ raw: { factoryRepos: reg } }, { defaults: DISPATCH_DEFAULTS });
      assert.deepEqual([p.code, p.vars.field], [code, field]);
      for (const lang of ['en', 'de']) {
        const text = problemText(p, translator(lang));
        assert.ok(text.includes(field), text);
        assert.doesNotMatch(text, /[ěščřžýůťďň]|není|musí|chybí|neznám/i, `${lang}: Czech text`);
      }
    }
  });
  // Node quotes the file for a bad token at a value, and names only the line for a bad separator: both shapes of its message.
  for (const [name, text, line] of [['a bad value', '{"a": SECRETVALUE123456}'], ['a bad separator', '{\n"a": "SECRETVALUE123456"\n"b": 1}', 'line 3']]) {
    test(`broken JSON (${name}): the start and doctor name the file, never a piece of it`, () => {
      const data = projectWith(); writeFileSync(join(data, DATA), text);
      for (const [root, file, where] of [[data, DATA, line], [projectWith({}, text), REGISTRY]]) {
        let start; assert.throws(() => loadDispatchConfig(root), (e) => { start = e; return true; });
        const all = findings(root).filter((f) => f.level === 'error').map((f) => f.message).join('\n');
        for (const said of [start.message, all]) {
          assert.ok(said.includes(file) && /JSON/.test(said) && (!where || said.includes(where)), said);
        }
        assert.doesNotMatch(`${inspect(start)}\n${JSON.stringify(collectFacts(root).errors)}\n${all}`, /SECR|"a"/);
      }
    });
  }

  test('a registry file that is a symlink is not followed', () => {
    const root = copyProject(); writeFileSync(join(root, 'free.json'), JSON.stringify(REG)); symlinkSync(join(root, 'free.json'), join(root, REGISTRY));
    assert.equal(readDispatchSource(root).registry.data, undefined);
    assert.equal(loadProjectFile('dispatch', root).factoryRepos, undefined);
    refused(root, REGISTRY);
  });
});

describe('the fall back to the personal token', () => {
  const ids = (identity) => findings(projectWith({ identity })).map((f) => `${f.level}:${f.id}`);
  test('today`s project keeps working and doctor warns until the choice is written down', () => {
    assert.deepEqual(loadDispatchConfig(projectWith({ identity: APP })).identity, APP);
    assert.deepEqual(ids(APP), ['warn:dispatch-pat-fallback']);
    for (const patFallback of [true, false]) assert.deepEqual(ids({ ...APP, patFallback }), []);
    assert.deepEqual(ids({ mode: 'pat' }), []);
  });
});

test('every message exists in every language', () => {
  resetMissing();
  for (const lang of LANGUAGES) for (const code of ['notObject', 'similar', 'unknown', 'identityField', 'identity', 'twoKeys', 'roles', 'roleMap', 'registry', 'registryField', 'registryJson', 'twoRegistries', 'repo']) translator(lang)(`dispatch.data.${code}`, {});
  assert.deepEqual(missingKeys(), []);
});
