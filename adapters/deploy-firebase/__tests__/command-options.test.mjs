// `adapterOptions.deploy-firebase.prepareCommand` / `checkCommand` (T2g4b0): an optional argv array - no shell, no `..`, no absolute path. Validated by the
// config schema AND by resolveOptions (defence in depth: a ctx built without the schema is checked too). Nothing is executed here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { COMMAND_MAX_ITEMS, resolveOptions, validateCommand } from '../lib/options.mjs';
import { CONFIG } from './fixture.mjs';

const withOpts = (extra) => ({ ...CONFIG, adapterOptions: { 'deploy-firebase': { ...CONFIG.adapterOptions['deploy-firebase'], ...extra } } });
const ctxOf = (extra) => ({ root: process.cwd(), config: withOpts(extra) });
const GOOD = ['node', 'deploy/vendor-core.mjs', '--prepare'];

test('both keys are optional: the default is null (nothing to run)', () => {
  const o = resolveOptions(ctxOf({}));
  assert.equal(o.prepareCommand, null);
  assert.equal(o.checkCommand, null);
  assert.equal(parseProjectConfig(withOpts({})).adapterOptions['deploy-firebase'].prepareCommand, null);
});

test('an argv array is accepted by the schema and by resolveOptions (copied, not shared)', () => {
  const cfg = parseProjectConfig(withOpts({ prepareCommand: GOOD, checkCommand: ['node', 'deploy/vendor-core.mjs', '--check'] }));
  const o = resolveOptions({ root: process.cwd(), config: cfg });
  assert.deepEqual(o.prepareCommand, GOOD);
  assert.deepEqual(o.checkCommand, ['node', 'deploy/vendor-core.mjs', '--check']);
  assert.notEqual(o.prepareCommand, cfg.adapterOptions['deploy-firebase'].prepareCommand);
});

test('a shell string, spaces, shell characters, `..`, absolute paths, wrong types and empty arrays are refused by BOTH layers', () => {
  const bad = ['node deploy/x.mjs', ['node', 'a b'], ['node', 'a;rm'], ['node', '$(id)'], ['node', '`id`'], ['node', 'a|b'], ['node', 'a&b'], ['node', '>x'], ['node', '..'], ['node', '../x'],
    ['node', '--a=../x'], ['node', 'a/../b'], ['/usr/bin/node', 'x'], ['node', '/etc/passwd'], ['node', 1], ['node', ''], ['node', null], [], {}, 5, true];
  for (const b of bad) {
    assert.throws(() => resolveOptions(ctxOf({ prepareCommand: b })), /prepareCommand/, JSON.stringify(b));
    assert.throws(() => resolveOptions(ctxOf({ checkCommand: b })), /checkCommand/, JSON.stringify(b));
    // The schema validator has no minItems: an EMPTY array passes the schema and is stopped by resolveOptions (above).
    if (!(Array.isArray(b) && b.length === 0)) assert.throws(() => parseProjectConfig(withOpts({ prepareCommand: b })), /prepareCommand|expected/, JSON.stringify(b));
  }
});

test('the program may not be a flag, a shell or a shell launcher (no `sh -c "..."` in disguise); the length is capped', () => {
  for (const p of ['sh', 'bash', 'zsh', 'dash', 'cmd', 'cmd.exe', 'powershell', 'pwsh.exe', 'env', 'xargs', 'SH']) assert.throws(() => validateCommand([p, 'x'], 'prepareCommand'), /shell/, p);
  assert.throws(() => validateCommand(['--node', 'x'], 'prepareCommand'), /must not start with "-"/);
  assert.throws(() => validateCommand(['node', ...Array(COMMAND_MAX_ITEMS).fill('x')], 'checkCommand'), /1-16 strings/);
  assert.deepEqual(validateCommand(['node', ...Array(COMMAND_MAX_ITEMS - 1).fill('x')], 'checkCommand').length, COMMAND_MAX_ITEMS);
  assert.equal(validateCommand(undefined, 'prepareCommand'), null);
  assert.equal(validateCommand(null, 'prepareCommand'), null);
});

test('the schema file documents both keys and no other file needs them (schema and options agree on the item pattern)', () => {
  const schema = JSON.parse(readFileSync(new URL('../../../schemas/teamwain.config.schema.json', import.meta.url), 'utf8'));
  const props = schema.properties.adapterOptions.properties['deploy-firebase'].properties;
  for (const k of ['prepareCommand', 'checkCommand']) {
    assert.deepEqual(props[k].type, ['array', 'null']);
    assert.equal(props[k].default, null);
    const re = new RegExp(props[k].items.pattern);
    for (const ok of ['node', 'deploy/vendor-core.mjs', '--prepare', '--a=b,c:d@e+f%g']) assert.ok(re.test(ok), ok);
    for (const no of ['a b', '../x', '/abs', 'a;b', '', '$x', 'a..b']) assert.ok(!re.test(no), no);
  }
});
