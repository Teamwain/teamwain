// T2g4b2 (#104): hosting targets (lib/hosting-config.mjs), their validation in the options (`hostingTargets`, `webPrefix`) and the bin that writes the Firebase config of the selected targets.
// Files in a temp dir only; no network, no process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostingConfigFor, normalizeTargets, onlyOf, selectTargets, sitesMapOf, validateWebPrefix } from '../lib/hosting-config.mjs';
import { resolveOptions } from '../lib/options.mjs';
import { main } from '../bin/hosting-config.mjs';
import { deployNotes } from '../lib/deploy-notes.mjs';
import { STATUS } from '../lib/plan.mjs';

const T = normalizeTargets({ one: 'apps/one', two: { dir: 'apps/two/', site: 'two-site-1a2b' } });
const BLOCKS = [{ site: 'one', public: 'apps/one/dist', predeploy: ['npm --prefix apps/one run build'], rewrites: [{ source: '**', function: 'f' }] }, { site: 'two-site-1a2b', public: 'apps/two/dist' }, { site: 'other', public: 'x' }];

test('targets: a directory (the name is the site id) or { dir, site }; trailing slash dropped; empty = no hosting', () => {
  assert.deepEqual(T, { one: { dir: 'apps/one', site: 'one' }, two: { dir: 'apps/two', site: 'two-site-1a2b' } });
  for (const empty of [undefined, null, {}]) assert.deepEqual(normalizeTargets(empty), {});
  assert.deepEqual(sitesMapOf(T), { one: 'one', two: 'two-site-1a2b' });
});

test('targets: invalid names, directories (.., absolute, backslash), site ids, unknown keys and more than 10 targets are errors', () => {
  const bad = [
    { 'Bad': 'a' }, { '1a': 'a' }, { 'a_b': 'a' }, { ['a'.repeat(32)]: 'a' },
    { a: '../x' }, { a: '/abs' }, { a: 'x/../y' }, { a: '.' }, { a: '..' }, { a: 'a b' }, { a: 'a\\b' }, { a: '' }, { a: 5 }, { a: ['x'] },
    { a: { dir: 'x', site: 'BAD' } }, { a: { dir: 'x', extra: 1 } }, { a: { site: 'x' } }, { a: null },
    'text', [], Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`t${i}`, 'd'])),
  ];
  for (const b of bad) assert.throws(() => normalizeTargets(b), /hostingTargets/, JSON.stringify(b));
});

test('selection: empty = every target in the order of the config; a name list keeps the config order; unknown / repeated names are errors; no target configured = an error', () => {
  assert.deepEqual(selectTargets(T, ''), ['one', 'two']);
  assert.deepEqual(selectTargets(T, undefined), ['one', 'two']);
  assert.deepEqual(selectTargets(T, 'two,one'), ['one', 'two']);
  assert.deepEqual(selectTargets(T, ' two '), ['two']);
  assert.throws(() => selectTargets(T, 'one,three'), /unknown hosting target "three"/);
  assert.throws(() => selectTargets(T, 'one,one'), /twice/);
  assert.throws(() => selectTargets({}, ''), /no hosting target is configured/);
  assert.throws(() => selectTargets(T, '__proto__'), /unknown hosting target/);
  assert.equal(onlyOf(T, ['one', 'two']), 'hosting:one,hosting:two-site-1a2b');
});

test('config of the selected targets: exactly one block per target site, the other blocks are dropped; no block / two blocks = an error', () => {
  assert.deepEqual(hostingConfigFor({ hosting: BLOCKS }, T, ['two']).hosting, [BLOCKS[1]]);
  assert.deepEqual(hostingConfigFor({ hosting: BLOCKS[0] }, T, ['one']).hosting, [BLOCKS[0]], 'a single object instead of an array');
  assert.throws(() => hostingConfigFor({ hosting: [BLOCKS[0]] }, T, ['two']), /found 0/);
  assert.throws(() => hostingConfigFor({ hosting: [BLOCKS[0], BLOCKS[0]] }, T, ['one']), /found 2/);
  assert.throws(() => hostingConfigFor({}, T, ['one']), /found 0/);
});

test('webPrefix: null or a relative path ending with a slash', () => {
  assert.equal(validateWebPrefix(undefined), null);
  assert.equal(validateWebPrefix('site/'), 'site/');
  assert.equal(validateWebPrefix('apps/site/'), 'apps/site/');
  for (const bad of ['site', '/site/', '../x/', 'a/../b/', 'a b/', '', 5]) assert.throws(() => validateWebPrefix(bad), /webPrefix/, String(bad));
});

test('options: hostingTargets and webPrefix are validated by resolveOptions (the same rules as the schema), defaults are none', () => {
  const base = { projectId: 'demo-project-1' };
  const o = resolveOptions({ config: { adapterOptions: { 'deploy-firebase': base } } });
  assert.deepEqual(o.hostingTargets, {});
  assert.equal(o.webPrefix, null);
  const ok = resolveOptions({ config: { adapterOptions: { 'deploy-firebase': { ...base, hostingTargets: { one: 'apps/one' }, webPrefix: 'apps/site/' } } } });
  assert.deepEqual(ok.hostingTargets, { one: { dir: 'apps/one', site: 'one' } });
  assert.equal(ok.webPrefix, 'apps/site/');
  assert.throws(() => resolveOptions({ config: { adapterOptions: { 'deploy-firebase': { ...base, hostingTargets: { one: '../x' } } } } }), /hostingTargets/);
  assert.throws(() => resolveOptions({ config: { adapterOptions: { 'deploy-firebase': { ...base, webPrefix: 'apps/web' } } } }), /webPrefix/);
});

test('webPrefix switches the SSR-bundle note of the deploy plan on (the gap of #109): a function whose extraInputs start with it is named', () => {
  const registry = { functions: [{ name: 'ssrFn', extraInputs: ['apps/site/src/x.ts'] }, { name: 'plain', extraInputs: [] }] };
  const plan = { rows: [{ name: 'ssrFn', status: STATUS.changed }, { name: 'plain', status: STATUS.changed }] };
  const off = deployNotes({ plan, registry, buildMigrated: null });
  const on = deployNotes({ plan, registry, buildMigrated: null, webPrefix: 'apps/site/' });
  assert.deepEqual(off.serverBundle, []);
  assert.deepEqual(on.serverBundle, ['ssrFn']);
});

function project(over = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hc-'));
  mkdirSync(join(dir, 'apps/one'), { recursive: true });
  mkdirSync(join(dir, 'apps/two'), { recursive: true });
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, adapterOptions: { 'deploy-firebase': { projectId: 'demo-project-1', hostingTargets: { one: 'apps/one', two: { dir: 'apps/two', site: 'two-site-1a2b' } }, ...over } } }));
  writeFileSync(join(dir, 'firebase.json'), `﻿${JSON.stringify({ hosting: BLOCKS })}`);
  return dir;
}
const run = (dir, argv, env = {}) => {
  const out = []; const err = [];
  const code = main(['--config', join(dir, 'teamwain.config.json'), ...argv], { env, log: (l) => out.push(l), stderr: (l) => err.push(l) });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

test('bin: writes firebase.hosting.json with the selected blocks and the outputs only / dirs / sites; the log omits rewrites', () => {
  const dir = project();
  try {
    const go = join(dir, 'gh-out');
    const r = run(dir, ['--github-output'], { SITES: 'two', GITHUB_OUTPUT: go });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'firebase.hosting.json'), 'utf8')), { hosting: [BLOCKS[1]] });
    assert.equal(readFileSync(go, 'utf8'), 'only=hosting:two-site-1a2b\ndirs=apps/two\nsites=two\n');
    const all = run(dir, ['--github-output'], { GITHUB_OUTPUT: go });
    assert.equal(all.code, 0, all.err);
    assert.match(readFileSync(go, 'utf8'), /only=hosting:one,hosting:two-site-1a2b\ndirs=apps\/one,apps\/two\nsites=one,two\n$/);
    assert.doesNotMatch(all.out, /rewrites|"function"/);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'firebase.hosting.json'), 'utf8')).hosting, [BLOCKS[0], BLOCKS[1]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('bin: an unknown target, a missing block, a missing directory, a broken firebase.json, no targets and bad file names end with a non-zero code and write nothing', () => {
  const dir = project();
  try {
    assert.equal(run(dir, [], { SITES: 'nope' }).code, 1);
    assert.equal(existsSync(join(dir, 'firebase.hosting.json')), false);
    writeFileSync(join(dir, 'firebase.json'), JSON.stringify({ hosting: [BLOCKS[0]] }));
    assert.match(run(dir, [], { SITES: 'two' }).err, /exactly one hosting block/);
    writeFileSync(join(dir, 'firebase.json'), '{ not json');
    assert.equal(run(dir, [], { SITES: 'one' }).code, 2);
    writeFileSync(join(dir, 'firebase.json'), JSON.stringify({ hosting: BLOCKS }));
    for (const bad of [['--out', '../x.json'], ['--out', '/tmp/x.json'], ['--firebase-json', 'a b.json']]) assert.equal(run(dir, bad, { SITES: 'one' }).code, 2, bad.join(' '));
    rmSync(join(dir, 'apps/one'), { recursive: true });
    assert.equal(run(dir, [], { SITES: 'one' }).code, 0, 'a missing directory is not checked by the config step (the install step fails on it)');
    const none = project({ hostingTargets: {} });
    assert.match(run(none, [], {}).err, /no hosting target is configured/);
    rmSync(none, { recursive: true, force: true });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
