// Ported from <upstream> scripts/security/lib/endpoint-scan.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// adapters/deploy-firebase/lib/endpoint-selftest.mjs - self test of the endpoint scan over SYNTHETIC fixtures, not over the real code (it must not go blind).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeSource } from './endpoint-find.mjs';
import { evaluate } from './endpoint-registry.mjs';
import { collectEndpoints, sourceMatcher } from './endpoint-scan.mjs';

const isSource = sourceMatcher(['backend']); // the fixture codebase root

const base = {
  guards: ['gate', 'requireAuth', 'validateAuth', 'requireAdmin', 'verifyServiceApiKey', 'runEnvelope'],
  resultGuards: ['verifyServiceApiKey'], returnGuards: ['runEnvelope'], rethrowFunctions: ['rethrow'],
  guardWrappers: ['moduleCallable'], endpointFactories: ['toolsHttp'], secretAllowlist: [], auditAllowlist: [],
};
const entry = (file, name, extra = {}) => ({ name, file, reason: 'fixtura: veřejný endpoint pro sebetest', protection: ['rateLimit'], reviewed: false, probe: 'skip', ...extra });

/** @returns {Array<{label:string, ok:boolean, detail?:string}>} */
export function runEndpointSelfTest(fixturesDir) {
  const results = [];
  const at = (f) => `fixtures/${f}`;
  const scan = (files, endpoints = []) => {
    // soubory fixtur se čtou z disku, cesta v registru je `fixtures/<soubor>`
    const found = [];
    const problems = [];
    for (const f of files) {
      const r = analyzeSource(readFileSync(join(fixturesDir, f), 'utf8'), at(f), base);
      found.push(...r.endpoints);
      problems.push(...r.problems);
    }
    return { found, ...evaluate(found, { ...base, endpoints }, problems) };
  };
  const check = (label, cond, detail) => results.push({ label, ok: Boolean(cond), detail: cond ? undefined : detail });
  const codes = (r) => r.red.map((x) => /^\((\w)\)/.exec(x)?.[1]).sort().join('');

  let r = scan(['guarded.ts', 'guarded-request.ts', 'wrapper.ts']);
  check('chráněný callable, onRequest s klíčem služby a obálka → zelená', r.red.length === 0 && r.stats.protected === 3, JSON.stringify(r.red));

  r = scan(['removed-guard.ts']);
  check('odebraný strážce → červená (a)', codes(r) === 'a', JSON.stringify(r.red));

  r = scan(['guarded.ts', 'removed-guard.ts', 'public-registered.ts']);
  check('nový endpoint bez zápisu → červená (a), i když vedle jsou jiné v pořádku', codes(r) === 'aa', JSON.stringify(r.red));

  r = scan(['public-registered.ts'], [entry(at('public-registered.ts'), 'fixturePublic')]);
  check('veřejný endpoint se zápisem v registru → zelená', r.red.length === 0 && r.stats.publicInRegistry === 1 && r.stats.reviewedFalse === 1, JSON.stringify(r.red));

  r = scan(['public-registered.ts'], [entry(at('public-registered.ts'), 'fixturePublic'), entry(at('smazano.ts'), 'fixtureGone')]);
  check('zastaralý zápis (endpoint už neexistuje) → červená (b)', codes(r) === 'b', JSON.stringify(r.red));

  r = scan(['public-registered.ts'], [entry(at('public-registered.ts'), 'fixturePublic', { reason: '' })]);
  check('zápis bez reason → červená (c)', codes(r) === 'c', JSON.stringify(r.red));
  r = scan(['public-registered.ts'], [entry(at('public-registered.ts'), 'fixturePublic', { protection: undefined })]);
  check('zápis bez protection → červená (c)', codes(r) === 'c', JSON.stringify(r.red));
  r = scan(['public-registered.ts'], [entry(at('public-registered.ts'), 'fixturePublic', { protection: ['vymysleno'] })]);
  check('zápis s neznámou protection → červená (c)', codes(r) === 'c', JSON.stringify(r.red));
  r = scan(['public-registered.ts'], [entry(at('public-registered.ts'), 'fixturePublic', { protection: ['none'], reviewed: true })]);
  check('protection „none“ s reviewed: true → červená (c)', codes(r) === 'c', JSON.stringify(r.red));

  r = scan(['guarded.ts'], [entry(at('guarded.ts'), 'fixtureGuarded')]);
  check('zápis u endpointu, který už strážce má → jen žlutá', r.red.length === 0 && r.yellow.length === 1, JSON.stringify(r));

  r = scan(['guard-in-comment.ts']);
  check('strážce jen v komentáři / řetězci se nepočítá → červená (a)', codes(r) === 'a', JSON.stringify(r.red));

  r = scan(['guard-after-work.ts']);
  check('práce před strážcem → červená (a)', codes(r) === 'a' && /už práce/.test(r.red[0] ?? ''), JSON.stringify(r.red));

  r = scan(['conditional-guard.ts']);
  check('strážce v jedné větvi → červená, v obou větvích → chráněný', codes(r) === 'a' && r.stats.protected === 1 && /fixtureOneBranch/.test(r.red[0] ?? ''), JSON.stringify(r));

  r = scan(['trigger.ts']);
  check('triggery (onSchedule, onDocumentWritten) nejsou endpointy', r.found.length === 0, JSON.stringify(r.found));

  // ── obejití skrytím endpointu (review Chatu, bod 2) ──
  r = scan(['alias-import.ts']);
  check('alias importu (`import { onRequest as r }`) → endpoint nalezen, červená (a)', codes(r) === 'a' && r.found.length === 1, JSON.stringify(r));
  r = scan(['alias-assign.ts']);
  check('alias přiřazením (`const f = https.onRequest; f(…)`) → červená (a)', codes(r) === 'a' && r.found.length === 1, JSON.stringify(r));
  r = scan(['alias-destructure.ts']);
  check('alias destrukturováním z require → červená (a)', codes(r) === 'a' && r.found.length === 1, JSON.stringify(r));
  r = scan(['alias-unresolved.ts']);
  check('onRequest předaný jako hodnota → červená (d) (nerozpoznané použití)', /d/.test(codes(r)), JSON.stringify(r));
  r = scan(['import-no-endpoint.ts']);
  check('import onCall bez nalezeného endpointu → červená (d)', codes(r) === 'd', JSON.stringify(r));
  r = scan(['factory.ts']);
  check('HTTP tovární funkce (toolsHttp) je endpoint a bez zápisu je červená (a)', codes(r) === 'a' && r.found[0]?.kind === 'factory', JSON.stringify(r));
  r = scan(['factory.ts'], [entry(at('factory.ts'), 'fixtureFactory')]);
  check('HTTP tovární funkce se zápisem v registru → zelená', r.red.length === 0, JSON.stringify(r.red));

  // ── strážce, který nic nevynucuje (bod 5) ──
  r = scan(['guard-no-await.ts']);
  check('`gate(request)` bez await → červená (a)', codes(r) === 'a' && /await/.test(r.red[0]), JSON.stringify(r.red));
  r = scan(['guard-try-swallow.ts']);
  check('`try { await gate() } catch {}` → červená, `catch` s `rethrow` → chráněný', codes(r) === 'a' && /fixtureTrySwallow/.test(r.red[0]) && r.stats.protected === 1, JSON.stringify(r));
  r = scan(['guard-nested-fn.ts']);
  check('strážce ve vnořené nevolané funkci → červená (a)', codes(r) === 'a' && /vnořené funkci/.test(r.red[0]), JSON.stringify(r.red));
  r = scan(['guard-result-unused.ts']);
  check('výsledek verifyServiceApiKey zahozený / nevyhodnocený → červená (a) u obou', codes(r) === 'aa', JSON.stringify(r.red));
  r = scan(['switch-dispatch.ts']);
  check('switch: strážce v každé větvi + default throw → chráněný; chybí-li ve větvi → červená', codes(r) === 'a' && /fixtureSwitchGap/.test(r.red[0]) && r.stats.protected === 1, JSON.stringify(r));

  // ── druhé kolo review (N1–N3) ──
  r = scan(['guard-catch.ts']);
  check('`.catch()` / `.then()` za strážcem → červená (a) u obou, `(await gate()).uid` zůstává chráněný', codes(r) === 'aa' && r.stats.protected === 1 && /řetězení/.test(r.red[0]), JSON.stringify(r));
  r = scan(['bracket-access.ts']);
  check('`https["onRequest"](…)`, `functions.https[\'onCall\']`, `https?.["onRequest"]` → 3 endpointy, červená (a)', codes(r) === 'aaa' && r.found.length === 3, JSON.stringify(r));
  r = scan(['bracket-dynamic.ts']);
  check('namespace import + dynamický přístup → červená (d)', codes(r) === 'd', JSON.stringify(r));
  {
    const prod = 'backend/src/api/reexport.ts';
    const all = [prod, 'backend/src/api/__tests__/h.ts'];
    const c = collectEndpoints(fixturesDir, [prod], base, all, isSource);
    const res = evaluate(c.found, { ...base, endpoints: [] }, c.problems);
    check('re-export z __tests__ v produkčním souboru → červená (d) a importovaný endpoint se naskenuje → (a)', codes(res) === 'ad' && c.found.length === 1, JSON.stringify(res.red));
    const none = collectEndpoints(fixturesDir, ['backend/src/api/__tests__/h.ts'], base, all, isSource);
    check('samotný soubor v __tests__ (nikdo ho neimportuje) se neskenuje jako produkce', !isSource('backend/src/api/__tests__/h.ts') && none.problems.length === 0);
  }

  // oslepnutí: sken, který nenajde nic, nesmí vypadat jako čistý výsledek
  r = scan(['guarded.ts', 'guarded-request.ts', 'removed-guard.ts', 'wrapper.ts', 'public-registered.ts']);
  check('sken fixtur najde všech 5 endpointů (ochrana proti oslepnutí)', r.found.length === 5, `nalezeno ${r.found.length}`);
  return results;
}
