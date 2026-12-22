// Ported from <upstream> scripts/ops/__tests__/factory-repos.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): schema (fail closed), `base` and riskDefault of the header, merged rules (T2l2).
// Port changes: the registry is project data (`dispatch.factoryRepos`) - here a neutral registry of two repos; `repoMetaErrors` is tested directly (upstream through validateIssue; core's validateIssue
// does not read the registry); the default branch of a registry-less repo is `defaultBranch`, not the literal `master`. NOT ported (CLI / gate): prompt-queue --target-repo, the gate against the target branch (docs/testy-parita-vynechano.json).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { baseAllowed, baseFor, loadFactoryRepos, repoEntry, repoMetaErrors, resolveTargetRepo, rulesFor, safeBranch, validateFactoryRepos } from '#core/dispatch/factory-repos.mjs';
import { wq, FIXTURE_PROJECT } from '../../dispatch/__tests__/work-helpers.mjs';

const WEB = 'acme/web';
const APP = 'acme/app';
const reg = {
  schemaVersion: 1,
  defaultRepo: WEB,
  repos: {
    [WEB]: { projectId: 'web', enabled: true, mode: 'live', baseBranches: ['main'], defaultBase: 'main', merge: 'kapitan', routinesAttached: true },
    [APP]: { projectId: 'app', enabled: true, mode: 'shadow', baseBranches: ['main', 'release/*'], defaultBase: 'main', merge: 'chat', routinesAttached: false, riskDefault: 'B',
      repoCheck: { opusOnlyTouches: ['app/billing/**'], haikuForbiddenTouches: ['app/ios/**'] } },
  },
};
const appCfg = rulesFor(APP, wq, reg);
const clone = (o) => structuredClone(o);

describe('deploy/factory-repos.json — schéma', () => {
  test('skutečný registr projde; web je defaultRepo, enabled, base jen master', () => {
    assert.doesNotThrow(() => validateFactoryRepos(clone(reg)));
    assert.equal(repoEntry(WEB, reg).enabled, true);
    assert.deepEqual(repoEntry(WEB, reg).baseBranches, ['main']);
  });
  test('neplatný registr = výjimka (fail closed)', () => {
    const bad = [
      [(r) => { r.repos[APP].neznamePole = 1; }, /neznámé pole/],
      [(r) => { r.repos[APP].mode = 'prod'; }, /mode/],
      [(r) => { r.repos[APP].merge = 'auto'; }, /merge/],
      [(r) => { r.repos[APP].defaultBase = 'develop'; }, /defaultBase/],
      [(r) => { delete r.repos[r.defaultRepo]; }, /defaultRepo chybí/],
      [(r) => { r.repos[r.defaultRepo].enabled = false; }, /není enabled/],
      [(r) => { r.repos[APP].baseBranches = ['release/../main']; }, /baseBranches/],
      [(r) => { r.repos[APP].repoCheck.opusOnlyTouches = ['../x']; }, /repoCheck/],
      [(r) => { r.repos[r.defaultRepo].repoCheck = { opusOnlyTouches: ['x'] }; }, /defaultRepo nesmí/],
      [(r) => { r.extra = true; }, /neznámé pole/],
    ];
    for (const [mutate, re] of bad) {
      const r = clone(reg);
      mutate(r);
      assert.throws(() => validateFactoryRepos(r), re);
    }
  });
  test('neznámé repo = výjimka; cílové repo: přepínač > GITHUB_REPOSITORY > defaultRepo', () => {
    assert.throws(() => repoEntry('o/neexistuje', reg), /není v registru/);
    assert.equal(resolveTargetRepo(undefined, undefined, reg).repo, WEB);
    assert.equal(resolveTargetRepo(undefined, APP, reg).repo, APP);
    assert.equal(resolveTargetRepo(APP, WEB, reg).isDefault, false);
    assert.throws(() => resolveTargetRepo(undefined, 'o/cizi', reg), /není v registru/);
  });
  test('T2l2: registr je data projektu — ukázkový projekt ho nemá = výjimka (fail closed), teamwain sama v něm není', () => {
    assert.throws(() => loadFactoryRepos(FIXTURE_PROJECT), /factoryRepos/);
  });
});

describe('base a riskDefault v hlavičce', () => {
  test('větve: glob jen jako celý poslední segment, žádné ..', () => {
    const e = repoEntry(APP, reg);
    assert.equal(baseAllowed(e, 'release/1.4.1'), true);
    assert.equal(baseAllowed(e, 'main'), true);
    for (const b of ['develop', 'release/../main', 'release/', 'release/a/b', 'release', '-main', 'release/.x', '']) assert.equal(baseAllowed(e, b), false, b);
    assert.equal(safeBranch('release/1.4.1'), true);
  });
  test('app: base release/1.4.1 OK, develop a release/../main chyba; bez base = defaultBase', () => {
    assert.deepEqual(repoMetaErrors({ risk: 'B', base: 'release/1.4.1' }, appCfg), []);
    assert.match(repoMetaErrors({ risk: 'B', base: 'develop' }, appCfg).join('\n'), /base „develop“ není povolená/);
    assert.match(repoMetaErrors({ risk: 'B', base: 'release/../main' }, appCfg).join('\n'), /není povolená/);
    assert.equal(baseFor({}, appCfg), repoEntry(APP, reg).defaultBase);
    assert.equal(baseFor({ base: 'release/1.4.1' }, appCfg), 'release/1.4.1');
    assert.throws(() => baseFor({ base: 'develop' }, appCfg), /fail closed/);
  });
  test('web: base main = chyba, base master OK, bez base beze změny (registr se nečte)', () => {
    // T2l2: the default repo has no `factoryRepo` in its rules; the default branch comes from `defaultBranch`, the registry is read only for a `base`
    const boom = () => { throw new Error('registr se nemá číst'); };
    assert.deepEqual(repoMetaErrors({ risk: 'A' }, wq, boom), []);
    assert.equal(baseFor({}, wq, boom, { defaultBranch: 'main' }), 'main');
    assert.throws(() => baseFor({}, wq, boom), /defaultBranch/);
    assert.match(repoMetaErrors({ base: 'develop' }, wq, () => reg).join('\n'), /base „develop“ není povolená/);
    assert.deepEqual(repoMetaErrors({ base: 'main' }, wq, () => reg), []);
  });
  test('riskDefault B: risk A = chyba, risk B OK', () => {
    assert.match(repoMetaErrors({ risk: 'A' }, appCfg).join('\n'), /riskDefault B/);
    assert.deepEqual(repoMetaErrors({ risk: 'B' }, appCfg), []);
  });
});

describe('rulesFor', () => {
  test('web = tentýž objekt work-queue.json (nic se nemění)', () => {
    assert.equal(rulesFor(WEB, wq, reg), wq);
  });
  test('app = společné cesty + per-repo, žádná společná neubrána; wq se nemění', () => {
    const before = JSON.stringify(wq);
    const own = repoEntry(APP, reg).repoCheck;
    for (const p of [...wq.repoCheck.haikuForbiddenTouches, ...own.haikuForbiddenTouches]) assert.ok(appCfg.repoCheck.haikuForbiddenTouches.includes(p), p);
    for (const p of [...wq.limits.day.opusOnlyTouches, ...own.opusOnlyTouches]) assert.ok(appCfg.limits.day.opusOnlyTouches.includes(p), p);
    assert.equal(appCfg.factoryRepo.repo, APP);
    assert.equal(JSON.stringify(wq), before);
  });
});
