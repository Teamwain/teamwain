// Ported from <upstream> scripts/release/__tests__/veto-paths.test.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md); generic fixture data (core/fixtures/project), default branch `main`.
// SHIP-VETO-A1a (#822): pravidla veta (vetoEligibility) — node --test, bez sítě. Nic se nevynucuje, testuje se jen čistá funkce a konfigurace.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { posix } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { RECENZENT_CONTEXT, publicKeyOf, signVerdict, signedDescription } from '#core/approval/recenzent-sign.mjs';
import { vetoReady } from '#core/approval/b-veto.mjs';
import { vetoEligibility, vetoMode, wideAccountNames, endpointReasonTexts, pathReasonText, ENDPOINT_SETTINGS } from '#core/approval/veto-paths.mjs';
import { classifyRisk, loadRisk } from '#core/risk/risk.mjs';

import { cfg as fixtureCfg, runtimeSa as fixtureSa, riskConfig as fixtureRisk } from './helpers.mjs';
const cfg = fixtureCfg;
const runtimeSa = fixtureSa;
const riskConfig = fixtureRisk;

const EP = 'api/x.ts';
const OK_PATCH = '@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;';
const epReason = (f) => endpointReasonTexts(f)[0];

/** Vstup, který projde: změna existujícího endpointového souboru, čtečky bez účtu. */
const input = (over = {}) => ({
  files: [EP], fileStatus: { [EP]: 'modified' }, patches: { [EP]: OK_PATCH }, title: 'Fix x', riskReasons: [epReason(EP)],
  readFile: () => 'export const a = 1;', readBase: () => 'export const a = 0;', stage: 'final', riskConfig, ...over,
});
const run = (over, c = cfg, sa = runtimeSa) => vetoEligibility(input(over), c, sa);
const ok = (over, c, sa) => assert.equal(run(over, c, sa).ok, true, JSON.stringify(run(over, c, sa).reasons));
const no = (over, c, sa) => assert.equal(run(over, c, sa).ok, false, 'mělo být klepnutí');
const one = (f, patch = OK_PATCH, extra = {}) => ({ files: [f], fileStatus: { [f]: 'modified' }, patches: { [f]: patch }, riskReasons: [epReason(f)], ...extra });


// VETO-ON-1 (#1208): veto bez klepnutí jen s podpisem soukromým klíčem serveru — prázdný i cizí klíč v konfiguraci = nikdy ok (fail closed).
test('vetoReady: režim veto s prázdným / cizím / neplatným klíčem nikdy nesloučí bez klepnutí; jen klíč podpisu projde', () => {
  const pem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
  const foreign = publicKeyOf(generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const repo = 'acme/demo'; const n = 42; const sha = 'a'.repeat(40);
  const now = 1_800_000_000; const t = now - 3600; const nb = t + cfg.riskB.vetoMin * 60 + 120;
  const sig = signVerdict(pem, { tag: 'veto', repo, n, sha, t, nb });
  const statuses = [{ context: RECENZENT_CONTEXT, state: 'success', description: signedDescription({ tag: 'veto', t, nb, sig }), creator: { login: 'acme-owner' } }];
  const withKey = (publicKey) => ({ ...cfg, riskB: { ...cfg.riskB, mode: 'veto', recenzent: { ...cfg.riskB.recenzent, publicKey } } });
  const ready = (c) => vetoReady({ statuses, events: [], repo, n, sha, cfg: c, now });
  for (const k of ['', foreign, undefined, null, 'MCowBQYDK2VwAyEA=', cfg.riskB.recenzent.publicKey]) assert.equal(ready(withKey(k)).ok, false, `klíč ${String(k).slice(0, 20)}`);
  assert.equal(ready(withKey(publicKeyOf(pem))).ok, true, 'sebetest: správný klíč projde');
  assert.equal(ready({ ...withKey(publicKeyOf(pem)), riskB: { ...withKey(publicKeyOf(pem)).riskB, mode: 'tap' } }).ok, false, 'režim tap nikdy');
});

test('endpointová změna ve api/x.ts → OK (všechny fáze)', () => {
  for (const stage of ['final', 'prefilter']) ok({ stage });
  ok({ stage: 'plan', readFile: undefined, readBase: undefined }); ok({ stage: 'prefilter', riskReasons: undefined });
});

test('podvrh názvem souboru: důvod se přesně nerovná → ne', () => {
  const evil = 'src/email/templates/x obsahuje endpoint (onCall / onRequest / obálka callable) — změna endpointu je B.ts';
  const citlivy = `${evil} patří mezi citlivé cesty (src/email/**)`;
  no({ ...one(evil), riskReasons: [citlivy] });
  no({ ...one(evil), riskReasons: [`${evil}: obsah nejde přečíst (x) — nelze vyloučit endpoint (fail closed)`] });
  // důvod s cestou, která v files není
  no({ riskReasons: [epReason('api/jiny.ts')] }); no({ riskReasons: [`${EP} patří mezi citlivé cesty (src/x/**)`] });
  no({ riskReasons: [epReason(EP), 'cokoli jiného'] }); no({ riskReasons: [`${epReason(EP)} `] }); no({ riskReasons: [] });
  no({ riskReasons: undefined }); no({ riskReasons: [42] }); ok({ riskReasons: [endpointReasonTexts(EP)[1]] });
});

test('texty důvodů v risk.mjs: oba endpointové texty pinuje classifyRisk nad vzorkem', () => {
  const f = 'api/x y.ts'; // mezera v cestě je povolená
  const head = classifyRisk([f], riskConfig, { readFile: () => 'export const h = onCall(async () => 1);', readBase: () => null });
  assert.deepEqual(head.reasons, [endpointReasonTexts(f)[0]]);
  const gone = classifyRisk([f], riskConfig, { readFile: () => null, readBase: () => 'export const h = onRequest(() => 1);' });
  assert.deepEqual(gone.reasons, [endpointReasonTexts(f)[1]]);
  // a vedení pravidla: vzorek bez endpointu je A, nic nepustí
  assert.equal(classifyRisk([f], riskConfig, { readFile: () => 'const a = 1;', readBase: () => 'const a = 0;' }).level, 'A');
});

test('peníze: cesty (i RevenueCat bez ohledu na velikost písmen) → ne', () => {
  for (const f of ['api/productPricingMap.ts', 'api/reminderPricing.ts', 'api/revenueCatWebhook.ts', 'api/RevenueCatSync.ts', 'site/src/pages/PREMIUM.astro']) no(one(f));
});

test('peníze v patchi: přidaný i odebraný řádek i v jinak nevinném souboru → ne', () => {
  no(one(EP, '@@ -1 +1 @@\n+const price = 1;')); no(one(EP, '@@ -1 +1 @@\n-const Subscription = 1;'));
  no(one(EP, '@@ -1 +1 @@\n+const a = 1; // PAYWALL'));
  ok(one(EP, '@@ -1 +1 @@\n context price\n+const a = 1;')); // kontextový řádek se nekontroluje
});

test('patch: hlavičky a řádky začínající ++ / -- se NEvynechávají; chybějící patch → ne', () => {
  no(one(EP, '@@ -1 +1 @@\n+++price')); no(one(EP, '@@ -1 +1 @@\n---subscription'));
  no(one(EP, '--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n+const a = 1;')); no(one(EP, 'diff --git a/x.ts b/x.ts\n@@ -1 +1 @@\n+const a = 1;'));
  no(one(EP, '@@ -1 +1 @@\n+++ b/x.ts')); no({ patches: {} }); no({ patches: undefined }); no({ patches: { [EP]: 5 } });
});

test('přejmenování firestore.rules → src/a.ts (previous_filename) → ne', () => {
  const f = 'src/a.ts';
  no({ files: [f, 'firestore.rules'], fileStatus: { [f]: 'renamed', 'firestore.rules': 'renamed' }, patches: { [f]: OK_PATCH, 'firestore.rules': OK_PATCH }, riskReasons: [epReason(f)] });
});

test('tapPaths a mimo vetoPaths → ne', () => {
  for (const f of [
    'src/index.ts', 'modules/mail/src/index.ts', '.github/workflows/x.yml', 'scripts/release/lib/veto-paths.mjs', '.claude/settings.json', 'deploy/risk.json',
    'functions/package.json', 'site/package-lock.json', 'site/.npmrc', 'site/.env.local', 'site/tsconfig.json', 'site/CLAUDE.md', 'src/secrets.ts',
    'api/releaseApproval.ts', 'api/channelWebhook.ts', 'src/auth/access/x.ts', 'src/rbacUtils.ts',
    'src/email/auth.ts', 'api/webhookSignature.ts', 'src/frozen/a.ts', 'src/agents/a.ts',
    'src/runtimeSa/web.ts', 'src/promoCode/a.ts', 'SRC/INDEX.TS', 'firestore.rules', 'infra/server/x.md', '.husky/pre-commit',
    // build, brány a konfigurace Firebase projektu pod site/ a site/ = klepnutí jako kořenové scripts/**
    'site/scripts/check-hosting-config.mjs', 'site/scripts/seed-test-article.js', 'site/scripts/x.mjs', 'site/astro.config.mjs', 'site/astro.config.mjs',
    'site/src/lib/firebase.ts', 'site/src/lib/firebaseConfig.ts',
  ]) no(one(f), cfg, runtimeSa);
  ok(one('site/src/pages/o-nas.astro', OK_PATCH, { riskReasons: [epReason('site/src/pages/o-nas.astro')] }));
});

test('[shared] titulek i soubor llmRouter → ne', () => {
  no({ title: '[shared] llmRouter fix' });
  const f = 'src/services/llmRouter.ts';
  no(one(f));
});

test('účty: ADMIN_RUNTIME_SA v základu, APPCOPY_RUNTIME_SA v hlavě → ne; chyba čtečky → ne', () => {
  no({ readBase: () => 'import { ADMIN_RUNTIME_SA } from "./x";' }); no({ readFile: () => 'const s = APPCOPY_RUNTIME_SA;' });
  no({ readFile: () => { throw new Error('boom'); } }); no({ readBase: () => { throw new Error('boom'); } }); no({ readFile: () => 5 });
  no({ readFile: undefined, stage: 'final' }); no({ readBase: undefined }); ok({ readFile: () => null, readBase: () => null });
  ok({ readFile: () => 'AGENTS_RUNTIME_SA' }, cfg, runtimeSa); // svc-agents: deployerActAs true, pole codeConst → nevadí
});

test('účty: codeConst neznámého tvaru u účtu s deployerActAs:false → ne; pole codeConst funguje', () => {
  const sa = (acct) => ({ accounts: { a: acct } });
  no({}, cfg, sa({ deployerActAs: false })); no({}, cfg, sa({ deployerActAs: false, codeConst: 'X' }));
  no({}, cfg, sa({ wideRights: true, codeConst: [{ name: 'A' }, 5] })); no({}, cfg, sa({ wideRights: true, codeConst: [] }));
  ok({}, cfg, sa({ deployerActAs: true }));
  ok({}, cfg, sa({ deployerActAs: true, codeConst: 'cokoli' })); // netýká se
  assert.deepEqual(wideAccountNames(runtimeSa.accounts).sort(), ['ADMIN_RUNTIME_SA', 'APPCOPY_RUNTIME_SA']);
  assert.deepEqual(wideAccountNames({ x: { deployerActAs: false, codeConst: [{ name: 'A' }, { name: 'B' }] } }), ['A', 'B']);
});

test('stage plan: bez čteček s endpointovým důvodem OK, bez důvodů ne; prefilter důvody nepotřebuje; neznámý stage ne', () => {
  ok({ stage: 'plan', readFile: undefined, readBase: undefined, patches: undefined, fileStatus: undefined }); no({ stage: 'plan', riskReasons: [] });
  no({ stage: 'plan', files: ['src/index.ts'], riskReasons: [epReason('src/index.ts')] });
  no({ stage: 'plan', title: '[shared] x' });
  for (const stage of ['', 'Final', undefined, null, 'plan ']) no({ stage });
});

test('nastavení endpointu v patchi (přidané i odebrané, velká písmena) → ne', () => {
  for (const line of [
    '+  secrets: [GEMINI_API_KEY],', "+  invoker: 'public',", '+  cors: true,', '+  enforceAppCheck: false,', "+  serviceAccount: 'svc-admin@acme-demo.iam.gserviceaccount.com',",
    '-  secrets: [GEMINI_API_KEY],', "-  INVOKER: 'public',", '+  CORS: true', '+const s = defineSecret("X");', '+  ingressSettings: "ALLOW_ALL",', '+  consumeAppCheckToken: true',
    '+const e = "SVC-APPCOPY@x";',
  ]) no(one(EP, `@@ -1 +1 @@\n${line}`));
  assert.ok(ENDPOINT_SETTINGS.test('+  secrets: [X]'), 'secrets: za dvojtečkou není hranice slova');
  assert.ok(!ENDPOINT_SETTINGS.test('+const incorporate = 1;'));
});

test('nový endpoint: added / renamed / copied → ne, modified OK, chybějící status → ne; web stránka prerender=false', () => {
  for (const st of ['added', 'renamed', 'copied']) no({ fileStatus: { [EP]: st } });
  no({ fileStatus: {} }); no({ fileStatus: undefined }); ok({ fileStatus: { [EP]: 'modified' } });
  const page = 'site/src/pages/x.astro';
  no(one(page, '@@ -0,0 +1 @@\n+export const prerender = false;', { fileStatus: { [page]: 'added' }, riskReasons: [epReason(page)] }));
  no({ ...one(page), fileStatus: undefined });
  // endpointový důvod vyžaduje status i u souboru mimo contentScope (site/src/…)
  const adm = 'site/src/components/A.tsx';
  no({ files: [adm], fileStatus: undefined, patches: { [adm]: OK_PATCH }, riskReasons: [epReason(adm)], stage: 'final' });
  ok({ files: [adm], fileStatus: { [adm]: 'modified' }, patches: { [adm]: OK_PATCH }, riskReasons: [epReason(adm)], stage: 'final' });
});

test('neplatná konfigurace / vstup → ne pro všechno', () => {
  const withRb = (over) => ({ ...cfg, riskB: { ...cfg.riskB, ...over } });
  no({}, withRb({ vetoPaths: ['src/[a]*.ts'] })); no({}, withRb({ tapPaths: ['**/[Rr]evenue[Cc]at*'] }));
  no({}, withRb({ moneyWords: '(' })); no({}, withRb({ moneyWords: '' })); no({}, withRb({ vetoPaths: 'src/**' }));
  no({}, withRb({ tapPaths: undefined })); no({}, withRb({ vetoPaths: [] })); no({}, withRb({ recenzent: { maxFiles: 'x' } }));
  no({}, { ...cfg, riskB: undefined }); no({}, null); no({}, cfg, {}); no({}, cfg, { accounts: [] }); no({}, cfg, null); no({ files: 'x' });
  no({ files: [] }); no({ title: undefined });
  assert.equal(vetoEligibility(undefined, cfg, runtimeSa).ok, false);
});

test('limit souborů: > maxFiles → ne, = maxFiles OK', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => `api/f${i}.ts`);
  const big = (n) => { const files = mk(n); return { files, fileStatus: Object.fromEntries(files.map((f) => [f, 'modified'])), patches: Object.fromEntries(files.map((f) => [f, OK_PATCH])), riskReasons: [epReason(files[0])] }; };
  ok(big(60)); no(big(61));
});

test('nesprávné cesty (.., absolutní, zpětné lomítko) → ne', () => {
  for (const f of ['src/../index.ts', '/src/a.ts', 'functions\\src\\a.ts', '']) no(one(f));
});

test('prázdný allowlist = nic; globy tapPaths jsou case-insensitive, vetoPaths case-sensitive', () => {
  no({}, { ...cfg, riskB: { ...cfg.riskB, vetoPaths: [] } }); no(one('Src/api/x.ts'));
  no({}, { ...cfg, riskB: { ...cfg.riskB, tapPaths: ['API/X.TS'] } });
});

test('SEC-GATE: autorizace kanálu a ověřovače tokenů jsou tapPaths (i s endpointovým souborem v PR)', () => {
  for (const f of ['api/channelAuth.ts', 'api/opsApproval.ts', 'src/platform/humanApi/secret.ts',
    'src/services/confirmToken.ts', 'src/services/emailUnsubscribeToken.ts', 'src/services/unsubscribeToken.ts']) {
    no({ files: [EP, f], fileStatus: { [EP]: 'modified', [f]: 'modified' }, patches: { [EP]: OK_PATCH, [f]: OK_PATCH }, riskReasons: [epReason(EP), epReason(f)] });
  }
});

test('e-maily širokých účtů se odvozují z runtimeSa; ruční CORS hlavička = nastavení endpointu', () => {
  const sa = { accounts: { 'svc-nový': { email: 'svc-novy@p.iam.gserviceaccount.com', wideRights: true, codeConst: { name: 'NOVY_SA' } } } };
  const patch = "@@ -1 +1,2 @@\n a\n+  serviceAccount2: 'svc-novy@p.iam.gserviceaccount.com',";
  no({ patches: { [EP]: patch } }, cfg, sa); ok({ patches: { [EP]: patch } }, cfg, { accounts: { x: { deployerActAs: true } } });
  no({ patches: { [EP]: "@@ -1 +1,2 @@\n a\n+  res.set('Access-Control-Allow-Origin', '*');" } });
  no({}, cfg, { accounts: { a: { wideRights: true, codeConst: { name: 'A' } } } }); // bez e-mailu = neplatná konfigurace
});

// ── VETO-ROZSIRENI-R1-TOVARNA (#1266, vlastník 13. 11. 2026): veto i pro kód Teamwain, klepnutí jen u citlivých cest ──────────────────────
// Cesty se skládají za běhu (Docs Verify `hardcoded-paths`); důvody rizika počítá skutečný classifyRisk nad deploy/risk.json.
const P = (...seg) => seg.join('/');
const NOEP = { readFile: () => 'export const a = 1;', readBase: () => 'export const a = 0;' };
/** Vstup pro soubor Teamwain: důvody z classifyRisk (bez endpointu), čtečky bez účtu. */
const factory = (f, patch = OK_PATCH, stage = 'final') => {
  const files = [f].flat();
  const risk = classifyRisk(files, riskConfig, NOEP);
  const each = (v) => Object.fromEntries(files.map((x) => [x, v]));
  return { files, fileStatus: each('modified'), patches: each(patch), riskReasons: risk.reasons, stage, ...NOEP };
};
const verdict = (f, patch, stage) => run(factory(f, patch, stage));


test('#1266 důvod cesty: jen přesný text z classifyRisk pro soubor z PR; cizí / upravený / jiný vzor → klepnutí', () => {
  const f = P('scripts', 'ops', 'lib', 'x.mjs');
  assert.ok(!cfg.riskB.trustClosure.includes(f));
  const real = classifyRisk([f], riskConfig, NOEP).reasons;
  assert.deepEqual(real, [pathReasonText(f, P('scripts', 'ops', '**'))], 'pin textu důvodu cesty z risk.mjs');
  const base = factory(f);
  ok(base);
  no({ ...base, riskReasons: [pathReasonText(f, P('scripts', '**'))] }); // vzor, který risk.mjs nevybere
  no({ ...base, riskReasons: [`${real[0]} `] });
  no({ ...base, riskReasons: [pathReasonText(P('scripts', 'ops', 'jiny.mjs'), P('scripts', 'ops', '**'))] });
  no({ ...base, riskReasons: [...real, 'mění funkci účtu svc-admin: x'] }); no({ ...base, riskReasons: [] });
  no({ ...base, riskConfig: { b: { paths: ['scripts/[a].mjs'], contentScope: ['src/**'] } } }, cfg); // neplatný b.paths = fail closed
});



// ── #1268 jádro důvěry: riskB.trustClosure = importní uzávěra riskB.trustRoots (relativní import / export … from / import('./…'), tranzitivně); #2016: bez komentářů — celořádkové // a pak /* */ od začátku řádku (URL i `/**` v // komentáři nesmí zkreslit uzávěru) ──
const stripComments = (s) => s.replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\/\*[\s\S]*?\*\//gm, '');
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)(['"])(\.{1,2}\/[^'"]+)\1/gm;
const repoFile = (f) => { const u = new URL(`../../../${f}`, import.meta.url); return existsSync(u) ? readFileSync(u, 'utf8') : null; };
function trustClosureOf(roots, readFile) {
  const seen = new Set(); const queue = [...roots];
  while (queue.length > 0) {
    const f = queue.pop(); if (seen.has(f)) continue;
    const text = readFile(f); assert.equal(typeof text, 'string', `${f}: soubor uzávěry chybí`); seen.add(f);
    for (const m of stripComments(text).matchAll(IMPORT_RE)) queue.push(posix.normalize(posix.join(posix.dirname(f), m[2])));
  }
  return [...seen].sort();
}
// Fixture of the reader: a new import in the core adds a file; a missing file is an error; an import in a comment does not count (#2016).
test('#2016 trustClosureOf: import v komentáři se nepočítá, chybějící soubor uzávěry = chyba', () => {
  const fake = { 'a/r.mjs': "import { x } from './b.mjs';", 'a/b.mjs': "export * from '../c/d.mjs';", 'c/d.mjs': "const m = await import('./e.mjs');", 'c/e.mjs': "// .github/**  import('./no.mjs')\n/** from './no2.mjs' */\nexport * from './f.mjs';", 'c/f.mjs': '' };
  assert.deepEqual(trustClosureOf(['a/r.mjs'], (f) => fake[f] ?? null), ['a/b.mjs', 'a/r.mjs', 'c/d.mjs', 'c/e.mjs', 'c/f.mjs']);
  assert.throws(() => trustClosureOf(['a/r.mjs'], (f) => (f === 'c/e.mjs' ? null : fake[f])));
});
const rb = cfg.riskB;
const withRb = (over) => ({ ...cfg, riskB: { ...rb, ...over } });




test('#1453 velikost písmen: povolení přesně, jádro důvěry a duplicitní cesty bez ohledu na velikost', () => {
  const core = rb.trustClosure[0]; const flip = (p) => p.replace(/([a-z])(\.[a-z]+)$/, (_, c, e) => c.toUpperCase() + e);
  const mixed = rb.trustClosure.find((p) => p !== p.toLowerCase()); assert.equal(verdict(mixed.toLowerCase(), OK_PATCH, 'final').ok, false, 'velká písmena v uzávěře: malá podoba = klepnutí');
  assert.equal(verdict(flip(core), OK_PATCH, 'final').ok, false, 'jádro jinou velikostí = klepnutí');
  assert.equal(verdict(P('docs', 'X') + '.md', OK_PATCH, 'final').ok, false, 'povolená cesta jiným písmem není ve vetoPaths');
  const up = EP.replace('x.ts', 'X.ts'); const two = { files: [EP, up], fileStatus: { [EP]: 'modified', [up]: 'modified' }, patches: { [EP]: OK_PATCH, [up]: OK_PATCH } }; ok({}); no(two);
});

// VETO-ON-1 (#1208): port variant on the fixture project (core/fixtures/project/deploy/release-train.json); the PM values live in the project data, not in core.
test('konfigurace riskB: režim veto, publicKey platný tvar, vetoHours ⊂ tapSlots', () => {
  const rb = cfg.riskB;
  assert.equal(vetoMode(cfg), 'tap', 'fixture: režim veto není zapnutý, dokud ho projekt nezapne'); assert.equal(vetoMode({ riskB: { mode: 'veto' } }), 'veto'); assert.equal(vetoMode({}), 'tap');
  for (const m of ['VETO', 'on', '', null, undefined, 1]) assert.equal(vetoMode({ riskB: { mode: m } }), 'tap');
  assert.ok(Number(rb.vetoMin) > 0); assert.equal(rb.vetoNight, true);
  for (const h of rb.vetoHours) assert.ok(rb.tapSlots.includes(h), `vetoHours ${h} není v tapSlots`);
  assert.ok(!rb.vetoPaths.some((g) => g.startsWith('.github')), '.github/** nesmí do vetoPaths');
  const pub = publicKeyOf(generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }));
  assert.match(pub, /^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/); assert.equal(pub.length, 60);
  assert.equal(rb.recenzent.maxFiles, 60); assert.match(rb.moneyWords, /revenuecat/);
});

test('#1268 jádro důvěry: soubor uzávěry = klepnutí; prázdné / neplatné trustClosure nebo trustRoots = klepnutí; veto nezhasne celé', () => {
  const core = P('scripts', 'ops', 'lib', 'dispatch-work.mjs');
  for (const stage of ['plan', 'final']) { assert.equal(verdict(core, OK_PATCH, stage).ok, false); ok({ stage }); } // src/** mimo tapPaths = veto
  for (const over of [{ trustClosure: [] }, { trustRoots: [] }, { trustClosure: undefined }, { trustRoots: 'x' }, { trustClosure: [...rb.trustClosure, 'scripts/**'] },
    { trustClosure: rb.trustClosure.filter((f) => f !== rb.trustRoots[0]) }]) no({}, withRb(over));
  // mutace: bez souboru v trustClosure by veto prošlo → strážce výše nesouhlasí
  const mutated = rb.trustClosure.filter((f) => f !== core);
  assert.equal(run(factory(core), withRb({ trustClosure: mutated })).ok, true, 'mutace musí veto pustit (jinak test nic nehlídá)');
  // #1266 mutace: bez veto-paths.mjs v tapPaths i v trustClosure by se veto schvalovalo samo
  const self = P('scripts', 'release', 'lib', 'veto-paths.mjs');
  const noSelf = withRb({ tapPaths: rb.tapPaths.filter((g) => g !== self), trustRoots: rb.trustRoots.filter((g) => g !== self), trustClosure: rb.trustClosure.filter((g) => g !== self) });
  assert.equal(run(factory(self)).ok, false);
  assert.equal(run(factory(self), noSelf).ok, true, 'mutace musí veto pustit (jinak test nic nehlídá)');
});

// #1268: dispatch-work.mjs a captain-plan.mjs jsou v importní uzávěře jádra důvěry (riskB.trustClosure) → klepnutí (rozhodnutí Chatu, 2. kolo).
test('#1266 Teamwain: kód Teamwain mimo jádro a docs → veto OK (plan i final); citlivé cesty a jádro důvěry → klepnutí', () => {
  const sw = P('scripts', 'ops', 'lib', 'x.mjs'); // synteticky soubor Teamwain mimo jádro (stall-watch.mjs je od #1270 v uzávěře)
  assert.ok(!cfg.riskB.trustClosure.includes(sw), `${sw} nesmí být v trustClosure`);
  // docs/** samo je riziko A (veto netřeba) → v PR spolu se souborem Teamwain
  const vetoOk = [sw, [sw, P('docs', 'platform', 'x.md')], P('scripts', 'release', 'lib', 'x.mjs'), P('.claude', 'rules', 'x.md')];
  const rl = (f) => P('scripts', 'release', 'lib', f);
  const tap = [
    P('scripts', 'ops', 'lib', 'dispatch-work.mjs'), P('scripts', 'release', 'captain-plan.mjs'), rl('pr-risk.mjs'), rl('b-veto.mjs'), rl('captain.mjs'),
    P('deploy', 'dispatch.json'), P('deploy', 'gate-risk.json'), P('deploy', 'endpoint-registry.json'), P('deploy', 'public-endpoints.json'),
    P('scripts', 'github', 'ruleset-main.mjs'), P('scripts', 'pr', 'x.mjs'), P('scripts', 'lib', 'gate-status.mjs'), P('.claude', 'hooks', 'x.mjs'),
    P('.claude', 'routines', 'x.md'), P('scripts', 'ops', 'lib', 'dispatch-channel.mjs'), rl('conflict-allowlist.mjs'), rl('train.mjs'), P('deploy', 'pr-repair.json'),
    P('scripts', 'release', 'lib', 'veto-paths.mjs'), P('scripts', 'ops', 'approval.mjs'), P('deploy', 'release-train.json'), P('scripts', 'iam', 'x.mjs'),
    P('deploy', 'server', 'x'), P('.github', 'workflows', 'x.yml'), P('scripts', 'release', 'lib', 'b-veto-merge.mjs'), P('scripts', 'ops', 'lib', 'risk.mjs'),
    P('scripts', 'ops', 'lib', 'recenzent-signer.mjs'), P('deploy', 'risk.json'), P('deploy', 'work-queue.json'), P('.claude', 'routines', 'recenzent.md'),
    P('.claude', 'routines', 'hlidka-chatu.md'), P('scripts', 'release', 'captain-finish.mjs'), P('scripts', 'release', 'lib', 'review-record.mjs'),
    P('scripts', 'release', 'lib', 'tap-captain.mjs'), P('scripts', 'security', 'x.mjs'), P('.claude', 'settings.json'), P('infra', 'server', 'x'),
    P('functions', 'src', 'email', 'templates', 'x.ts'), P('functions', 'src', 'services', 'appProjectClient.ts'),
  ];
  for (const stage of ['plan', 'final']) {
    for (const f of vetoOk) assert.equal(verdict(f, OK_PATCH, stage).ok, true, `${stage} ${f}: ${JSON.stringify(verdict(f, OK_PATCH, stage).reasons)}`);
    for (const f of tap) assert.equal(verdict(f, OK_PATCH, stage).ok, false, `${stage} ${f} má být klepnutí`);
  }
  // peníze v přidaném řádku kódu Teamwain → klepnutí (moneyWords); ve stage plan patch není, final ho vidí
  assert.equal(verdict(P('scripts', 'ops', 'lib', 'x.mjs'), '@@ -1 +1 @@\n+const price = 1;', 'final').ok, false);
  assert.equal(verdict(P('scripts', 'ops', 'lib', 'x.mjs'), OK_PATCH, 'final').ok, true);
});

// VETO-FALESNE-1 (#2141, upstream): a new test is not a "new endpoint". Ported from <upstream> scripts/release/__tests__/veto-false-tap.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7
// (the part about the rule of the module; the PM data of that test - firestore.indexes.json, packages/**, promoCode - are project data, not core; see docs/rozhodnuti/DOROVNANI-4.md).
test('#2141 a file added in __tests__ is not a new endpoint; the same path outside __tests__, or a `*.test.ts` outside it, still is (as isTestFile in risk.mjs)', () => {
  const scope = riskConfig.b.contentScope[0].replace(/\*\*?.*$/, '').replace(/\/?$/, '');
  const base = scope ? `${scope}/` : '';
  const verdict = (f) => run({ files: [f], fileStatus: { [f]: 'added' }, patches: { [f]: OK_PATCH }, riskReasons: [] });
  const inTests = `${base}__tests__/x.test.ts`;
  const code = `${base}x.ts`;
  const loose = `${base}x.test.ts`;
  assert.ok(!verdict(inTests).reasons.some((r) => /nový \/ přejmenovaný endpoint/.test(r)), JSON.stringify(verdict(inTests).reasons));
  assert.ok(verdict(code).reasons.includes(`${code}: nový / přejmenovaný endpoint (added)`), JSON.stringify(verdict(code).reasons));
  assert.ok(verdict(loose).reasons.includes(`${loose}: nový / přejmenovaný endpoint (added)`), JSON.stringify(verdict(loose).reasons));
});
