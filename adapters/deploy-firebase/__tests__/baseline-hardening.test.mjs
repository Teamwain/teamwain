// Review of PR #44 (Opus attacker): dangling symlinks as write targets, the registry checked against the code, rebaseline into a new
// fingerprints dir, sha-only git parameters, the project's own typescript only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as baselineMain } from '../bin/fingerprint-baseline.mjs';
import { main as rebaselineMain } from '../bin/rebaseline.mjs';
import { requireFrom } from '../host/require-from.mjs';
import { loadTypeScript } from '../lib/symbols.mjs';
import { REGISTRY } from './fixture.mjs';
import { base, run, scenario } from './baseline-fixture.mjs';

const deps = (p) => { mkdirSync(join(p.root, 'backend/node_modules'), { recursive: true }); return { build: () => {}, now: () => '2026-10-28T00:00:00.000Z' }; };
const outside = () => join(mkdtempSync(join(tmpdir(), 'teamwain-out-')), 'pwned.json');

test('--apply: log jako symlink na neexistující cíl mimo projekt se odmítne a nic se nezapíše', async () => {
  const target = outside();
  const p = scenario(({ root }) => { writeFileSync(join(root, 'backend/package.json'), '{"name":"f","dependencies":{"left-pad":"1"}}'); symlinkSync(target, join(root, 'deploy/fingerprint-log.json')); });
  const r = await run(baselineMain, base(p, '--apply'));
  assert.notEqual(r.code, 0);
  assert.match(r.err, /symlink to a missing target/);
  assert.equal(existsSync(target), false);
});

test('rebaseline --write: soubor otisků jako visící symlink ven se odmítne; nový adresář otisků se vytvoří', async () => {
  const target = outside();
  const p = scenario(({ root }) => { rmSync(join(root, 'deploy/fingerprints/default.json')); symlinkSync(target, join(root, 'deploy/fingerprints/default.json')); });
  const r = await run(rebaselineMain, ['--config', join(p.root, 'teamwain.config.json'), '--ref', p.a, '--write'], deps(p));
  assert.notEqual(r.code, 0);
  assert.equal(existsSync(target), false);
  const q = scenario(({ root }) => rmSync(join(root, 'deploy/fingerprints'), { recursive: true }));
  const w = await run(rebaselineMain, ['--config', join(q.root, 'teamwain.config.json'), '--ref', q.a, '--write'], deps(q));
  assert.equal(w.code, 0, w.err);
  assert.equal(JSON.parse(readFileSync(join(q.root, 'deploy/fingerprints/default.json'), 'utf8')).commit, q.a);
});

test('evidence ≠ kód (chybějící export, fiktivní funkce) = exit 1 a nic se nezapíše (upstream checkRegistry)', async () => {
  const ghost = { ...REGISTRY, functions: [...REGISTRY.functions, { ...REGISTRY.functions[1], name: 'ghostFn' }] };
  const p = scenario(({ root }) => writeFileSync(join(root, 'deploy/registry.json'), JSON.stringify(ghost)));
  const r = await run(baselineMain, base(p, '--apply'));
  assert.equal(r.code, 1, r.err);
  assert.match(r.err, /ghostFn/);
  assert.equal(existsSync(join(p.root, 'deploy/fingerprint-log.json')), false);
});

test('typescript mimo kořen projektu (nadřazený adresář, NODE_PATH) se nepoužije', () => {
  const parent = mkdtempSync(join(tmpdir(), 'teamwain-ts-'));
  mkdirSync(join(parent, 'node_modules/typescript'), { recursive: true });
  writeFileSync(join(parent, 'node_modules/typescript/package.json'), '{"name":"typescript","main":"index.js"}');
  writeFileSync(join(parent, 'node_modules/typescript/index.js'), 'globalThis.__tsPwned = true; module.exports = {};');
  const root = join(parent, 'project'); mkdirSync(join(root, 'backend'), { recursive: true });
  assert.throws(() => loadTypeScript({ root, roots: ['backend'], requireFrom }), /refused outside the project/);
  assert.equal(globalThis.__tsPwned, undefined, 'the planted module was not executed');
});

// Verifier of PR #44: regressions of the fixes.
test('záznam s krátkým nebo velkým sha (stará data) neshodí srovnání; výsledek je stejný jako s plným sha', async () => {
  const { gitProject, hashes, rec } = await import('./baseline-fixture.mjs');
  for (const form of [(a) => a.slice(0, 7), (a) => a.toUpperCase()]) {
    const p = gitProject();
    const a = p.commit('code');
    rec(p.root, form(a), hashes(p.root));
    p.commit('record');
    writeFileSync(join(p.root, 'backend/package.json'), '{"name":"f","dependencies":{"left-pad":"1"}}');
    p.commit('change');
    const r = await run(baselineMain, base(p));
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(r.out).summary['baseline-safe'], 3);
  }
});

test('typescript: první kořen s cizím typescriptem se přeskočí, druhý s vlastním se použije', () => {
  const parent = mkdtempSync(join(tmpdir(), 'teamwain-ts2-'));
  mkdirSync(join(parent, 'node_modules/typescript'), { recursive: true });
  writeFileSync(join(parent, 'node_modules/typescript/package.json'), '{"name":"typescript","main":"index.js"}');
  writeFileSync(join(parent, 'node_modules/typescript/index.js'), 'module.exports = { who: "outside" };');
  const root = join(parent, 'project');
  mkdirSync(join(root, 'functions'), { recursive: true });
  mkdirSync(join(root, 'backend/node_modules/typescript'), { recursive: true });
  writeFileSync(join(root, 'backend/node_modules/typescript/package.json'), '{"name":"typescript","main":"index.js"}');
  writeFileSync(join(root, 'backend/node_modules/typescript/index.js'), 'module.exports = { who: "project" };');
  assert.equal(loadTypeScript({ root, roots: ['functions', 'backend'], requireFrom }).who, 'project');
});

test('safeTarget: visící symlink na mezilehlém adresáři se odmítne', async () => {
  const { safeTarget } = await import('../lib/baseline-apply.mjs');
  const { CONFIG, makeProject } = await import('./fixture.mjs');
  const root = makeProject();
  symlinkSync(join(mkdtempSync(join(tmpdir(), 'teamwain-out-')), 'nope'), join(root, 'deploy/fingerprints'));
  assert.throws(() => safeTarget({ root, config: CONFIG }, join(root, 'deploy/fingerprints/default.json')), /symlink to a missing target/);
});
