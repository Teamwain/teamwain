// T2c2b2: shared context of the captain CLI — configuration ALWAYS from the default branch, never from the checkout of a PR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTrainContext, makeRefReader, normalizeAllowlistData, canonJson } from '#core/train/cli/context.mjs';
import { project } from './cli-helpers.mjs';
import { scripted } from './cli-helpers.mjs';
import { protectedPathsOf } from '#core/config/index.mjs';
import { classifyRisk } from '#core/risk/risk.mjs';

test('kontext: čte konfiguraci z výchozí větve (readRef), jména, riskB, allowlist a stavPaths z dat projektu', async () => {
  const p = project({ edit: {
    'deploy/release-train.json': (t) => { t.names = { environment: 'ship env' }; t.riskB = { requireTap: true, mode: 'tap' }; },
    'teamwain.config.json': (c) => { c.files = { ...(c.files ?? {}), conflictAllowlist: 'deploy/conflict-allowlist.json' }; },
  } });
  try {
    p.remote['deploy/conflict-allowlist.json'] = { rules: [{ pattern: 'deploy/fp/**', strategy: 'master' }], stavPaths: ['docs/z/*.md'] };
    const ctx = await loadTrainContext({ root: p.dir, env: {}, readRef: p.readRef });
    assert.equal(ctx.defaultBranch, 'main');
    assert.equal(ctx.names.environment, 'ship env');
    assert.equal(ctx.cfg.riskB.requireTap, true);
    assert.deepEqual(ctx.allowlist, [{ pattern: 'deploy/fp/**', strategy: 'master' }]);
    assert.deepEqual(ctx.stavPaths, ['docs/z/*.md']);
    assert.ok(ctx.riskConfig?.b?.paths.includes('teamwain.config.json'), 'řídicí soubory jsou vždy riziko B');
  } finally { p.cleanup(); }
});

test('kontext: checkout (PR) s jinou konfigurací než výchozí větev → mismatch a mergeBlocked; použije se verze z větve', async () => {
  const p = project();
  try {
    // The checkout of a PR carries its own trust.actors / riskB; the default branch has the original.
    const train = JSON.parse((await import('node:fs')).readFileSync(`${p.dir}/deploy/release-train.json`, 'utf8'));
    train.trust.actors = ['attacker'];
    train.riskB = { requireTap: false };
    (await import('node:fs')).writeFileSync(`${p.dir}/deploy/release-train.json`, JSON.stringify(train));
    const ctx = await loadTrainContext({ root: p.dir, env: {}, readRef: p.readRef });
    assert.deepEqual(ctx.mismatch, ['deploy/release-train.json']);
    assert.match(ctx.mergeBlocked, /liší od větve main/);
    assert.deepEqual(ctx.cfg.trust.actors, ['acme-owner'], 'důvěra se bere z výchozí větve');
    assert.notEqual(ctx.cfg.riskB.requireTap, false);
  } finally { p.cleanup(); }
});

test('kontext: nečitelná data výchozí větve (config, release-train, risk, neplatná jména, tvar allowlistu) = výjimka (fail closed)', async () => {
  const p = project();
  try {
    await assert.rejects(loadTrainContext({ root: p.dir, env: {}, readRef: async () => { throw new Error('404'); } }), /404/);
    await assert.rejects(loadTrainContext({ root: p.dir, env: {}, readRef: async (f) => (f === 'deploy/release-train.json' ? '{nope' : p.readRef(f)) }), /není platný JSON/);
    const bad = project({ edit: { 'deploy/release-train.json': (t) => { t.names = { environment: '../x' }; } } });
    await assert.rejects(loadTrainContext({ root: bad.dir, env: {}, readRef: bad.readRef }), /names\.environment/);
    bad.cleanup();
    assert.throws(() => normalizeAllowlistData({ rules: [{ pattern: 1 }] }), /očekává/);
    assert.throws(() => normalizeAllowlistData({ rules: [], stavPaths: [''] }), /očekává/);
  } finally { p.cleanup(); }
});

test('kontext: bez souboru allowlistu je allowlist undefined (same-patch bez úlevy), s prázdným souborem prázdné pole', () => {
  assert.deepEqual(normalizeAllowlistData(null), { allowlist: undefined, stavPaths: [] });
  assert.deepEqual(normalizeAllowlistData({ rules: [] }), { allowlist: [], stavPaths: [] });
});

test('kontext: makeRefReader čte přes contents API s ref=<výchozí větev>; chybná odpověď = chyba; canonJson ignoruje pořadí klíčů', async () => {
  const s = scripted([['GET', /^\/contents\/deploy\/release-train\.json$/, () => ({ type: 'file', encoding: 'base64', content: Buffer.from('{"a":1}').toString('base64') })], ['GET', /^\/contents\/bad$/, { type: 'dir' }]]);
  const read = makeRefReader(s.makeGh(), 'main');
  assert.equal(await read('deploy/release-train.json'), '{"a":1}');
  assert.match(s.calls[0].query, /ref=main/);
  await assert.rejects(read('bad'), /nečitelné/);
  assert.equal(canonJson({ b: 1, a: { d: 1, c: 2 } }), canonJson({ a: { c: 2, d: 1 }, b: 1 }));
});

// Port fixes (review PR #71): defaultBranch must equal the repo's real default branch; a data file without `rules` gives no same-patch relief.
test('port: defaultBranch z checkoutu ≠ default_branch repa → výjimka; repo klienta ≠ project.repo → výjimka; bez rules = žádná úleva', async () => {
  const p = project();
  try {
    await assert.rejects(loadTrainContext({ root: p.dir, env: {}, readRef: p.readRef, repoInfo: { default_branch: 'evil' } }), /výchozí větev repa/);
    await assert.rejects(loadTrainContext({ root: p.dir, env: {}, gh: { repo: 'other/repo', call: async () => ({ default_branch: 'main' }) } }), /repo klienta/);
    const asked = [];
    const gh = { repo: undefined, call: async (m, path) => { asked.push(path); return { default_branch: 'evil' }; } };
    await assert.rejects(loadTrainContext({ root: p.dir, env: {}, gh }), /výchozí větev repa/);
    assert.deepEqual(asked, [''], 'bez vloženého čtení se vždy ptá API na výchozí větev, dřív než čte data');
    const ok = await loadTrainContext({ root: p.dir, env: {}, readRef: p.readRef, repoInfo: { default_branch: 'main' } });
    assert.equal(ok.defaultBranch, 'main');
  } finally { p.cleanup(); }
  assert.deepEqual(normalizeAllowlistData({ stavPaths: ['a/*.md'] }), { allowlist: undefined, stavPaths: ['a/*.md'] });
  assert.deepEqual(normalizeAllowlistData({}), { allowlist: undefined, stavPaths: [] });
});

// T94m (#968): the captain and the rest of the core share ONE list of protected files (protectedPathsOf); the older registry next to the Dispatcher data is on it.
test('kontext: chráněné cesty jsou týž seznam jako protectedPathsOf; PR se starším registrem rep nebo pravidly Semgrepu je riziko B', async () => {
  const p = project({ edit: { 'teamwain.config.json': (c) => { c.files = { ...c.files, semgrep: 'deploy/semgrep.json' }; } } });
  try {
    p.remote['deploy/semgrep.json'] = { configDir: 'sec/rules' };
    const ctx = await loadTrainContext({ root: p.dir, env: {}, readRef: p.readRef });
    for (const path of protectedPathsOf(ctx.project, { semgrepDir: 'sec/rules' })) assert.ok(ctx.riskConfig.b.paths.includes(path), path);
    for (const file of ['deploy/factory-repos.json', 'sec/rules/own.yml']) assert.equal(classifyRisk([file], ctx.riskConfig, {}).level, 'B', file);
    assert.equal(classifyRisk(['docs/factory-repos.json'], ctx.riskConfig, {}).level, 'A', 'jen soubor vedle dat Dispečera');
    const gone = (status) => async (f) => { if (f === 'deploy/semgrep.json') throw Object.assign(new Error('x'), { status }); return p.readRef(f); };
    assert.ok((await loadTrainContext({ root: p.dir, env: {}, readRef: gone(404) })).riskConfig.b.paths.includes('.semgrep/**'), 'chybějící soubor = výchozí složka');
    await assert.rejects(loadTrainContext({ root: p.dir, env: {}, readRef: gone(500) }), 'jiná chyba = fail closed');
  } finally { p.cleanup(); }
});
