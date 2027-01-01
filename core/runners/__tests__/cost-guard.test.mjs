// T69a (#630): the estimate of GitHub-hosted minutes, the doctor check `runners-cost` and the line of `setup --plan`.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ASSUMPTIONS, DAYS_PER_MONTH, FREE_MINUTES, SLIM_SLOWER, USD_PER_MIN, costMessageValues, estimateCost } from '../cost-guard.mjs';
import { NEW_PROJECT_RUNNERS } from '../job-sizes.mjs';
import { checkRunnersCost } from '../../doctor/checks-config.mjs';
import { CHECKS } from '../../doctor/run.mjs';
import { baseFacts, REPO_ROOT } from '../../doctor/__tests__/helpers.mjs';
import { planLines } from '../../setup/guide.mjs';
import { translator } from '../../i18n/index.mjs';

const cfg = (runners = {}, deploy = 'none') => ({ runners, adapters: { deploy } });
const facts = (priv, runners = {}, lang = 'en') => baseFacts({ tr: translator(lang) }, (c) => ({ ...c, project: { ...c.project, ...(priv === undefined ? {} : { private: priv }) }, runners: { ...c.runners, ...runners } }));
const GATE_CONTROL = (ASSUMPTIONS.prsPerDay * (ASSUMPTIONS.gateMinutesPerPr + ASSUMPTIONS.controlMinutesPerPr)) * DAYS_PER_MONTH;

describe('estimateCost', () => {
  test('private repository + hosted gate / control -> warn with minutes and USD', () => {
    const e = estimateCost({ config: cfg(), isPrivate: true });
    assert.equal(e.level, 'warn');
    assert.deepEqual(e.roles, ['gate', 'control']);
    assert.equal(e.minutes, GATE_CONTROL);
    assert.equal(e.usd, Math.round(GATE_CONTROL * USD_PER_MIN.standard * 100) / 100);
  });
  test('public repository -> info (free)', () => assert.equal(estimateCost({ config: cfg(), isPrivate: false }).level, 'info'));
  test('unknown visibility -> nothing is claimed', () => { assert.equal(estimateCost({ config: cfg() }), null); assert.equal(estimateCost({ config: cfg(), isPrivate: null }), null); });
  test('self-hosted roles cost nothing; the hosted ones still count', () => {
    assert.equal(estimateCost({ config: cfg({ gate: ['self-hosted', 'x'], control: ['self-hosted', 'y'], deploy: ['self-hosted'] }), isPrivate: true }), null);
    assert.deepEqual(estimateCost({ config: cfg({ gate: ['self-hosted', 'x'] }), isPrivate: true }).roles, ['control']);
  });
  test('jobs of the allow-list (runners.light / runners.hosted) are not counted', () => {
    const base = estimateCost({ config: cfg(), isPrivate: true });
    assert.equal(estimateCost({ config: cfg({ light: 'ubuntu-24.04', hosted: 'ubuntu-latest' }), isPrivate: true }).minutes, base.minutes);
  });
  test('deploy counts only with a deploy adapter; slim is cheaper', () => {
    assert.ok(estimateCost({ config: cfg({}, 'firebase'), isPrivate: true }).roles.includes('deploy'));
    const slim = estimateCost({ config: cfg({ gate: 'ubuntu-slim', control: 'ubuntu-slim' }), isPrivate: true });
    assert.equal(slim.usd, Math.round(Math.round(GATE_CONTROL * SLIM_SLOWER) * USD_PER_MIN.slim * 100) / 100);
  });
});

describe('doctor check runners-cost', () => {
  test('is part of the offline checks', () => assert.ok(CHECKS.some(([id]) => id === 'runners-cost')));
  test('private + hosted gate -> one warn with the estimate and the pointer to docs/servery.md', () => {
    const f = checkRunnersCost(facts(true));
    assert.deepEqual(f.map((x) => `${x.level}:${x.id}`), ['warn:runners-cost']);
    assert.match(f[0].message, /docs\/servery\.md/);
    const perMonth = ASSUMPTIONS.prsPerDay * DAYS_PER_MONTH; // a new project: the gate on the standard machine, control on the small (slower) one
    assert.match(f[0].message, new RegExp(`${perMonth * ASSUMPTIONS.gateMinutesPerPr + Math.round(perMonth * ASSUMPTIONS.controlMinutesPerPr * SLIM_SLOWER)} min`));
  });
  test('public -> info; unknown -> nothing; self-hosted -> nothing', () => {
    assert.deepEqual(checkRunnersCost(facts(false)).map((x) => x.level), ['info']);
    assert.deepEqual(checkRunnersCost(facts(undefined)).map((x) => `${x.level}:${x.id}`), ['info:runners-cost']); // T69a: unknown visibility = a hint, no claim of money
    assert.doesNotMatch(checkRunnersCost(facts(undefined))[0].message, /min\/month/);
    assert.deepEqual(checkRunnersCost(facts(undefined, { gate: ['self-hosted', 'g'], control: ['self-hosted', 'c'], deploy: ['self-hosted', 'd'] })), []);
    assert.deepEqual(checkRunnersCost(facts(true, { gate: ['self-hosted', 'g'], control: ['self-hosted', 'c'], deploy: ['self-hosted', 'd'] })), []);
  });
  test('the texts exist in en, cs and de', () => {
    for (const l of ['en', 'cs', 'de']) assert.match(checkRunnersCost(facts(true, {}, l))[0].message, /docs\/servery\.md/);
    assert.notEqual(checkRunnersCost(facts(true, {}, 'cs'))[0].message, checkRunnersCost(facts(true, {}, 'en'))[0].message);
  });
  test('adds no network call: the check is a pure function of the facts', () => assert.doesNotMatch(readFileSync(join(REPO_ROOT, 'core/runners/cost-guard.mjs'), 'utf8'), /fetch\(|node:(http|https|net|child_process|fs)|process\.env/));
});

describe('setup --plan', () => {
  const a = { repo: 'acme/demo', deploy: 'none', run: 'manual', trialIssue: 'ne' };
  test('a private repository gets one cost line; public / unknown none', () => {
    const line = (isPrivate) => planLines(a, { github: true, lang: 'en', isPrivate }).filter((l) => /Cost:/.test(l));
    assert.equal(line(true).length, 1);
    assert.match(line(true)[0], /docs\/servery\.md/);
    assert.deepEqual([line(false), line(null)], [[], []]);
  });
  test('constants are the quota of GitHub plans', () => assert.deepEqual({ ...FREE_MINUTES }, { Free: 2000, 'Pro/Team': 3000 }));
  test('both plans are compared by the price: a new project with pages is under the Free allowance and no bare minutes of a plan stand next to its own', () => {
    const est = estimateCost({ config: { runners: NEW_PROJECT_RUNNERS, adapters: { deploy: 'pages' } }, isPrivate: true });
    assert.ok(est.minutes > FREE_MINUTES.Free && est.usd < FREE_MINUTES.Free * USD_PER_MIN.standard && est.freeQuotaX < 1 && est.proQuotaX < est.freeQuotaX, JSON.stringify(est));
    for (const lang of ['en', 'cs', 'de']) for (const key of ['doctor.runnersCost.warn', 'setup.plan.cost']) {
      const text = translator(lang)(key, costMessageValues(est));
      assert.match(text, /0\.9× .*\$12\.00.* 0\.6× .*\$18\.00/, `${lang} ${key}`); assert.doesNotMatch(text, /2000|3000|\{/);
    }
  });
  test('message values', () => assert.equal(costMessageValues(estimateCost({ config: cfg(), isPrivate: true })).roles, 'runners.gate, runners.control'));
});

describe('macOS and the hint for an unknown visibility', () => {
  test('a macOS label is not priced as Linux and is named in the note (en / cs / de)', () => {
    const e = estimateCost({ config: cfg({ gate: 'macos-15' }), isPrivate: true });
    assert.deepEqual(e.roles, ['control']);
    assert.deepEqual(e.macosRoles, ['gate']);
    for (const l of ['en', 'cs', 'de']) assert.match(checkRunnersCost(facts(true, { gate: 'macos-15' }, l))[0].message, /runners\.gate/);
    assert.equal(estimateCost({ config: cfg({ gate: 'macos-15', control: ['self-hosted', 'c'] }), isPrivate: true }), null);
  });
  test('the unknown-visibility hint exists in en, cs and de and names project.private', () => {
    for (const l of ['en', 'cs', 'de']) assert.match(checkRunnersCost(facts(undefined, {}, l))[0].message, /project\.private/);
  });
});
