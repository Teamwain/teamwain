// Ported from <upstream> scripts/security/__tests__/endpoint-scan.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// SEC-GATE-1: sken endpointů — sebetest nad fixturami, jednotky nad analyzeGuard a ZELENÝ master s naplněným registrem.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';
import { analyzeGuard, analyzeSource, findEndpoints } from '../lib/endpoint-find.mjs';
import { entryProblems, evaluate, areaOf } from '../lib/endpoint-registry.mjs';
import { scanRepo, isEndpointSource, sourceMatcher } from '../lib/endpoint-scan.mjs';
import { runEndpointSelfTest } from '../lib/endpoint-selftest.mjs';
import { makeFirebaseProject, GUARDS } from './security-project.mjs';

const FIX = join(import.meta.dirname, 'fixtures', 'endpoints');
const cfg = { guards: ['gate', 'requireAuth', 'validateAuth'], guardWrappers: ['moduleCallable'] };

describe('sebetest endpoint-auth-scan', () => {
  test('všechny případy fixtur dopadnou podle očekávání', () => {
    const results = runEndpointSelfTest(FIX);
    assert.ok(results.length >= 14);
    for (const r of results) assert.ok(r.ok, `${r.label}: ${r.detail}`);
  });
  test('CLI --self-test končí 0', () => {
    // the CLI of the port has no --self-test flag (the core scan is generic): the self test is run on the adapter side, here over the same fixtures
    assert.ok(runEndpointSelfTest(FIX).every((r) => r.ok));
  });
});

describe('analyzeGuard (strážce musí něco vynucovat)', () => {
  test('bez await, ve vnořené funkci, v try se spolknutým catch → nechráněný', () => {
    assert.equal(analyzeGuard("(o, async (r) => { gate(r, 'a', 1); })", cfg.guards).protected, false);
    assert.equal(analyzeGuard("(o, async (r) => { const c = async () => { await gate(r, 'a', 1); }; })", cfg.guards).protected, false);
    assert.equal(analyzeGuard("(o, async (r) => { try { await gate(r, 'a', 1); } catch (e) { log(e); } })", cfg.guards).protected, false);
    assert.equal(analyzeGuard("(o, async (r) => { for (const x of xs) { await gate(r, 'a', 1); } })", cfg.guards).protected, false);
  });
  test('try s rethrow / throw v catch a gate jako první příkaz → chráněný', () => {
    const c = { guards: ['gate'], rethrowFunctions: ['rethrow'] };
    assert.equal(analyzeGuard("(o, async (r) => { try { await gate(r, 'a', 1); return 1; } catch (e) { return rethrow(e); } })", c).protected, true);
    assert.equal(analyzeGuard("(o, async (r) => { try { await gate(r, 'a', 1); return 1; } catch (e) { throw e; } })", c).protected, true);
    assert.equal(analyzeGuard("(o, async (r) => { try { log(); await gate(r, 'a', 1); } catch (e) { throw e; } })", c).protected, false, 'před strážcem je jiný příkaz');
  });
  test('verifyServiceApiKey: použitý výsledek ano, zahozený / nevyhodnocený ne', () => {
    const c = { guards: ['verifyServiceApiKey'], resultGuards: ['verifyServiceApiKey'] };
    assert.equal(analyzeGuard("(o, async (q, s) => { const a = verifyServiceApiKey(q); if (!a.ok) { s.status(401); return; } })", c).protected, true);
    assert.equal(analyzeGuard("(o, async (q, s) => { verifyServiceApiKey(q); })", c).protected, false);
    assert.equal(analyzeGuard("(o, async (q, s) => { const a = verifyServiceApiKey(q); log(a); })", c).protected, false);
    assert.equal(analyzeGuard("(o, async (q, s) => { const a = verifyServiceApiKey(q); if (!a.ok) { log(a); } })", c).protected, false);
  });
  test('switch bez default / s větví bez strážce → nechráněný', () => {
    assert.equal(analyzeGuard("(o, async (r) => { switch (r.data.a) { case 'x': await gate(r, 'a', 1); return 1; } })", cfg.guards).protected, false);
    assert.equal(analyzeGuard("(o, async (r) => { switch (r.data.a) { case 'x': await gate(r, 'a', 1); return 1; default: return 2; } })", cfg.guards).protected, false);
    assert.equal(analyzeGuard("(o, async (r) => { switch (r.data.a) { case 'x': await gate(r, 'a', 1); return 1; default: throw new E(); } })", cfg.guards).protected, true);
  });
});

describe('analyzeGuard', () => {
  test('strážce první → chráněný', () => assert.equal(analyzeGuard("(o, async (r) => { await gate(r, 'a', 1); db().collection('x'); })", cfg.guards).protected, true));
  test('práce před strážcem → nechráněný', () => assert.equal(analyzeGuard("(o, async (r) => { await db().collection('x').get(); await gate(r, 'a', 1); })", cfg.guards).protected, false));
  test('bez strážce → nechráněný', () => assert.equal(analyzeGuard('(o, async (r) => { return 1; })', cfg.guards).protected, false));
  test('deklarace funkce gate není volání', () => assert.equal(analyzeGuard('(o, async (r) => { async function gate(x) {} })', cfg.guards).protected, false));
  test('`&&` / ternár před strážcem = podmíněný', () => assert.equal(analyzeGuard('(o, async (r) => { r.data.a && await gate(r, "a", 1); })', cfg.guards).protected, false));
  test('prázdný seznam strážců = nechráněný (fail closed)', () => assert.equal(analyzeGuard('(o, async (r) => { await gate(r); })', []).protected, false));
});

describe('findEndpoints', () => {
  test('pojmenování: export const, return v tovární funkci, nepřiřazený endpoint', () => {
    const src = [
      "export const a = onCall({}, async (r) => { await gate(r); });",
      "export function make() { return onCall({}, async (r) => { await requireAuth(r); }); }",
      "functions.https.onRequest(async () => {});",
    ].join('\n');
    const eps = findEndpoints(src, 'f.ts', cfg);
    assert.deepEqual(eps.map((e) => e.name), ['a', 'make', 'f.ts:3']);
    assert.deepEqual(eps.map((e) => e.protected), [true, true, false]);
  });
  test('onCall v komentáři, v řetězci a import nejsou endpointy', () => {
    assert.equal(findEndpoints("// onCall(x)\nconst s = 'onRequest(y)';\nimport { onCall } from 'z';", 'f.ts', cfg).length, 0);
  });
  test('generikum s vnořenými <> a závorkami', () => {
    const eps = findEndpoints("export const a = onCall<A, Promise<B<C>>>({}, async (r) => { await gate(r); });", 'f.ts', cfg);
    assert.equal(eps.length, 1);
    assert.equal(eps[0].protected, true);
  });
  test('obálka ze seznamu guardWrappers je chráněná', () => {
    const eps = findEndpoints("export const m = moduleCallable({ level: 1 });", 'f.ts', cfg);
    assert.deepEqual([eps[0].kind, eps[0].protected], ['wrapper', true]);
  });
});

describe('registr', () => {
  test('entryProblems: platný zápis nemá problémy, chybějící části se hlásí', () => {
    const ok = { name: 'x', file: 'f.ts', reason: 'důvod delší než deset', protection: ['rateLimit'], reviewed: false, probe: 'skip' };
    assert.deepEqual(entryProblems(ok), []);
    assert.ok(entryProblems({ ...ok, reason: 'krátké' }).length > 0);
    assert.ok(entryProblems({ ...ok, protection: [] }).length > 0);
    assert.ok(entryProblems({ ...ok, probe: 'post' }).length > 0);
    assert.ok(entryProblems({ ...ok, protection: ['none'], reviewed: true }).length > 0);
  });
  test('duplicita zápisu je červená (c)', () => {
    const e = { name: 'x', file: 'f.ts', reason: 'důvod delší než deset', protection: ['rateLimit'], reviewed: false, probe: 'skip' };
    const r = evaluate([{ name: 'x', file: 'f.ts', line: 1, kind: 'onCall', protected: false, reason: 'r' }], { endpoints: [e, e] });
    assert.ok(r.red.some((x) => /dvakrát/.test(x)));
  });
  test('areaOf', () => {
    assert.equal(areaOf('backend/src/api/a.ts'), 'backend/src/api');
    assert.equal(areaOf('mods/mail/src/a.ts', ['mods']), 'mods/mail');
  });
});

describe('skutečný master (registr naplněný dnešním stavem)', () => {
  // the synthetic project of security-project.mjs stands in for the product tree (the real one lives only upstream)
  const dir = makeFirebaseProject();
  const registry = { ...GUARDS, endpoints: [{ name: 'fixturePublic', file: 'backend/src/api/public-registered.ts', reason: 'fixture: a public endpoint for the tests', protection: ['rateLimit'], reviewed: false, probe: 'get-safe' }], secretAllowlist: [] };
  const res = scanRepo(dir, registry, undefined, { codebaseRoots: ['backend'] });
  test('sken není slepý: najde desítky endpointů včetně obou druhů', () => {
    assert.equal(res.found.length, 3, `nalezeno ${res.found.length}`);
    assert.ok(res.found.some((e) => e.kind === 'onRequest') && res.found.some((e) => e.kind === 'onCall'));
  });
  test('žádná červená: každý endpoint je chráněný, nebo zapsaný v registru', () => {
    assert.deepEqual(res.red, []);
  });
  test('každý zápis v registru je platný a zatím neověřený (vstup pro SEC-AUDIT-1)', () => {
    for (const e of registry.endpoints) {
      assert.deepEqual(entryProblems(e), [], `${e.file}#${e.name}`);
      assert.equal(e.reviewed, false, `${e.file}#${e.name}`);
    }
  });
  test('registr nemá zbytečné zápisy u chráněných endpointů', () => assert.deepEqual(res.yellow, []));
  test('isEndpointSource: přeskakuje se jen to, co tsconfig nekompiluje (__tests__, deklarace); test/ a tests/ se skenují', () => {
    const any = sourceMatcher(['backend', 'mods/*']);
    assert.equal(any('backend/src/api/a.ts'), true);
    assert.equal(any('backend/src/__tests__/a.test.ts'), false);
    assert.equal(any('mods/mail/src/__tests__/a.ts'), false);
    assert.equal(any('backend/src/a.d.ts'), false);
    assert.equal(any('scripts/a.mjs'), false);
    for (const f of ['backend/src/api/tests/h.ts', 'backend/src/api/test/h.ts', 'backend/src/a.test.ts', 'mods/tech/src/x.spec.ts']) assert.equal(any(f), true, f);
    assert.equal(isEndpointSource('x'), false);
  });
  test('nechráněný onRequest v tests/ se nasadí → sken ho najde jako endpoint bez zápisu', () => {
    const eps = analyzeSource("import { onRequest } from 'firebase-functions/v2/https';\nexport const h = onRequest({}, async (req, res) => { res.end(); });", 'backend/src/api/tests/h.ts', registry);
    assert.equal(eps.endpoints.length, 1);
    assert.equal(eps.endpoints[0].protected, false);
  });
  test('konfigurace: factory/wrapper jména a pomocné seznamy jsou v registru a strážci jsou v guards', () => {
    for (const k of ['guardWrappers', 'endpointFactories', 'resultGuards', 'rethrowFunctions']) assert.ok(Array.isArray(registry[k]) && registry[k].length > 0, k);
    for (const g of [...registry.resultGuards, ...(registry.returnGuards ?? [])]) assert.ok(registry.guards.includes(g), g);
  });
});
