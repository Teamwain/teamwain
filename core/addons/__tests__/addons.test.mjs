// T87a (#810): the add-on list, the switch and the doctor check. Everything is off today.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADDONS, ADDON_STATES, ADDON_TIERS, PLANNED } from '#core/addons/catalog.mjs';
import { OFF, RUNS, addonProblems, addonState } from '#core/addons/gate.mjs';
import { checkAddons } from '#core/doctor/checks-addons.mjs';
import { CHECKS } from '#core/doctor/run.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { LANGUAGES, t, translator } from '#core/i18n/index.mjs';

const BASE = { schemaVersion: 1, project: { repo: 'acme/demo' } };
const BUILT = [{ id: 'x', tier: 'team', state: 'hotovo' }, { id: 'y', tier: 'team', state: 'zkouska' }];

test('catalog: unique IDs, known tier and state, all planned today, no own servers', () => {
  assert.equal(new Set(ADDONS.map((a) => a.id)).size, ADDONS.length);
  for (const a of ADDONS) {
    assert.ok(ADDON_TIERS.includes(a.tier) && ADDON_STATES.includes(a.state), a.id);
    assert.equal(a.state, PLANNED, a.id);
    assert.doesNotMatch(a.id, /server(?!s)|hosting/);
  }
});

test('catalog: every add-on has its own texts in every language', () => {
  for (const lang of LANGUAGES) for (const a of ADDONS) for (const key of [a.titleKey, a.offKey]) {
    assert.notEqual(t(key, {}, lang), key, `${lang} ${key}`);
    if (lang !== 'en' && key === a.offKey) assert.notEqual(t(key, {}, lang), t(key, {}, 'en'), `${lang} ${key} is not translated`);
  }
});

test('gate: a planned add-on cannot be switched on', () => {
  for (const a of ADDONS) assert.equal(addonState({ addons: { [a.id]: true } }, a.id), OFF, a.id);
});

test('gate: a built add-on runs only when switched on with true', () => {
  assert.equal(addonState({ addons: { x: true } }, 'x', BUILT), RUNS);
  assert.equal(addonState({ addons: { y: true } }, 'y', BUILT), RUNS);
  for (const config of [undefined, {}, { addons: {} }, { addons: null }, { addons: 'x' }, { addons: ['x'] }, { addons: { x: false } }, { addons: { x: 'true' } }, { addons: { x: 1 } }]) {
    assert.equal(addonState(config, 'x', BUILT), OFF, JSON.stringify(config));
  }
  assert.equal(addonState({ addons: { z: true } }, 'z', BUILT), OFF);
});

test('config: without `addons` nothing changes; a bad section never stops the project', () => {
  const plain = parseProjectConfig(structuredClone(BASE));
  assert.ok(!('addons' in plain));
  assert.deepEqual(addonProblems(plain), []);
  assert.deepEqual(checkAddons({ config: plain }), []);
  for (const addons of [{ nonsense: true }, { 'app-links': 'yes' }, 'all', [], null, 5]) {
    const config = parseProjectConfig({ ...structuredClone(BASE), addons });
    assert.deepEqual({ ...config, addons: undefined }, { ...plain, addons: undefined });
    assert.ok(checkAddons({ config }).length > 0, JSON.stringify(addons));
  }
});

test('doctor: warnings only, registered, translated', () => {
  assert.ok(CHECKS.some(([id, fn]) => id === 'addons' && fn === checkAddons));
  const config = { addons: { nonsense: true, 'app-links': 'yes', 'answer-quality': true, 'other-git': false } };
  for (const lang of LANGUAGES) {
    const found = checkAddons({ config, tr: translator(lang) });
    assert.deepEqual(found.map((f) => f.level), ['warn', 'warn', 'warn']);
    for (const f of found) assert.doesNotMatch(f.message, /(doctor\.)?addons\.[a-z]|\{[a-z]+\}/);
  }
  assert.equal(checkAddons({ config: { addons: 'all' } }).length, 1);
});
