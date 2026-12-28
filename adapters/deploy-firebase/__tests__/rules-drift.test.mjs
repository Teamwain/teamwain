// Ported from <upstream> scripts/release/__tests__/rules-drift.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — rules / indexes drift of the adapter (node --test, no network).
// Port changes: synthetic rules + indexes instead of the project's real files; the CLI runs in-process (`main({argv,env,deps})`, injected root); the workflow label is the adapter default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeRulesText, lineDiff, indexKey, liveIndexKey, liveOverrideKey, overrideKey, compareIndexes, driftLines, driftDetails, driftHasError, parseResourceName } from '../lib/rules-drift.mjs';
import { main } from '../lib/rules-drift-cli.mjs';

const RULES = Array.from({ length: 800 }, (_, i) => `    match /c${i}/{id} { allow read: if request.auth != null; } // ${i}`).join('\n');
const STORAGE = Array.from({ length: 60 }, (_, i) => `    match /s${i}/{id} { allow read: if request.auth != null; } // ${i}`).join('\n');
const INDEXES = {
  indexes: Array.from({ length: 60 }, (_, i) => ({ collectionGroup: `col${i}`, queryScope: 'COLLECTION', fields: [{ fieldPath: 'a', order: 'ASCENDING' }, { fieldPath: 'b', order: 'DESCENDING' }] })),
  fieldOverrides: [
    { collectionGroup: 'platform_audit_log', fieldPath: 'expireAt', ttl: true, indexes: [{ order: 'DESCENDING', queryScope: 'COLLECTION' }, { arrayConfig: 'CONTAINS', queryScope: 'COLLECTION' }, { order: 'ASCENDING', queryScope: 'COLLECTION' }] },
    { collectionGroup: 'platform_rate', fieldPath: 'expireAt', ttl: true, indexes: [{ order: 'DESCENDING', queryScope: 'COLLECTION' }, { arrayConfig: 'CONTAINS', queryScope: 'COLLECTION' }, { order: 'ASCENDING', queryScope: 'COLLECTION' }] },
    { collectionGroup: 'transactional_email_log', fieldPath: 'expireAt', ttl: true, indexes: [{ order: 'DESCENDING', queryScope: 'COLLECTION' }, { arrayConfig: 'CONTAINS', queryScope: 'COLLECTION' }, { order: 'ASCENDING', queryScope: 'COLLECTION' }] },
  ],
};
const P = 'projects/demo-project/databases/(default)/collectionGroups';

/** firestore.indexes.json → tvar, jaký vrací REST API (s přidaným __name__ na konci, jak to dělá Firestore). */
function asLive(master) {
  const indexes = master.indexes.map((ix, i) => {
    const last = [...ix.fields].reverse().find((f) => f.order)?.order ?? 'ASCENDING';
    return { name: `${P}/${ix.collectionGroup}/indexes/CICAg${i}`, queryScope: ix.queryScope, state: 'READY', fields: [...ix.fields, { fieldPath: '__name__', order: last }] };
  });
  const fields = (master.fieldOverrides ?? []).map((o) => ({
    name: `${P}/${o.collectionGroup}/fields/${o.fieldPath}`,
    indexConfig: o.indexes == null ? { usesAncestorConfig: true } : { indexes: o.indexes.map((x) => ({ queryScope: x.queryScope, fields: [{ fieldPath: o.fieldPath, ...(x.order ? { order: x.order } : { arrayConfig: x.arrayConfig }) }], state: 'READY' })) },
    ...(o.ttl ? { ttlConfig: { state: 'ACTIVE' } } : {}),
  }));
  // výchozí nastavení databáze API vrací taky — nepočítá se
  fields.push({ name: `${P}/__default__/fields/*`, indexConfig: { indexes: [] } });
  return { indexes, fields };
}

// ── pravidla ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('normalizace: CRLF, mezery na konci řádků a prázdné řádky na konci se nepočítají', () => {
  assert.equal(normalizeRulesText('a  \r\nb\t\r\n\r\n\n'), 'a\nb');
  assert.equal(lineDiff(RULES, RULES.replace(/\n/g, '\r\n') + '\n\n').total, 0);
});

test('živá pravidla o 12 řádků jinde (6 změněných řádků) → 12 řádků (+6 / −6); přidané a odebrané bloky', () => {
  const lines = RULES.split('\n');
  const live = lines.map((l, i) => ([100, 101, 102, 700, 701, 702].includes(i) ? `${l} // stará verze` : l)).join('\n');
  const d = lineDiff(RULES, live);
  assert.deepEqual([d.total, d.added, d.removed], [12, 6, 6]);
  assert.match(d.lines[0], /^\+ 101: /, 'master řádek s číslem řádku ve firestore.rules');
  const extra = lineDiff(RULES, `${RULES}\nmatch /x/{y} { allow read: if false; }\n`);
  assert.deepEqual([extra.added, extra.removed], [0, 1]);
  const missing = lineDiff(`${RULES}\n// nové\n// pravidlo\n`, RULES);
  assert.deepEqual([missing.added, missing.removed], [2, 0]);
});

// ── indexy ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('indexKey: koncové __name__ (Firestore ho přidá sám) se neliší od indexu bez něj', () => {
  const a = { collectionGroup: 'c', queryScope: 'COLLECTION', fields: [{ fieldPath: 'x', order: 'ASCENDING' }] };
  assert.equal(indexKey(a), indexKey({ ...a, fields: [...a.fields, { fieldPath: '__name__', order: 'ASCENDING' }] }));
  assert.equal(indexKey({ ...a, queryScope: undefined }), indexKey(a));
  assert.notEqual(indexKey(a), indexKey({ ...a, fields: [{ fieldPath: 'x', arrayConfig: 'CONTAINS' }] }));
  assert.deepEqual(parseResourceName(`${P}/user_x/fields/%60a.b%60`), { collectionGroup: 'user_x', kind: 'fields', id: 'a.b' });
});

test('master = živé (všechny indexy a výjimky z firestore.indexes.json) → žádný rozdíl, žádná věta', () => {
  const live = asLive(INDEXES);
  const c = compareIndexes(INDEXES, live);
  assert.deepEqual(c, { onlyMaster: [], onlyLive: [], overridesOnlyMaster: [], overridesOnlyLive: [] });
  assert.deepEqual(driftLines({ rules: lineDiff(RULES, RULES), indexes: c }), []);
  assert.ok(INDEXES.indexes.length > 50 && INDEXES.fieldOverrides.length > 0, 'test pokrývá dost indexů a výjimek');
});

test('index jen v masteru / jen živě / výjimka pole jen živě → počty a věta s příkazem pro notebook', () => {
  const live = asLive(INDEXES);
  live.indexes.shift();
  live.indexes.push({ name: `${P}/stara_kolekce/indexes/X`, queryScope: 'COLLECTION', fields: [{ fieldPath: 'a', order: 'ASCENDING' }, { fieldPath: 'b', order: 'DESCENDING' }, { fieldPath: '__name__', order: 'DESCENDING' }] });
  live.fields.push({ name: `${P}/logs/fields/createdAt`, indexConfig: { indexes: [] }, ttlConfig: { state: 'ACTIVE' } });
  const c = compareIndexes(INDEXES, live);
  assert.equal(c.onlyMaster.length, 1);
  assert.deepEqual(c.onlyLive, ['stara_kolekce|COLLECTION|a:ASCENDING,b:DESCENDING']);
  assert.deepEqual(c.overridesOnlyLive, ['logs.createdAt|ttl=true|']);
  const [line] = driftLines({ indexes: c });
  assert.equal(line, '⚠️ Indexy v masteru ≠ živé: 1 jen v masteru, 1 jen živě; výjimky polí: 0 jen v masteru, 1 jen živě. Okno je NEnasazuje — po kontrole rozdílu workflow „Deploy rules“ (firestore-indexes; živé navíc bez --force nesmaže)');
  assert.ok(driftDetails({ indexes: c }).includes('Indexy jen živě (1):'));
});

test('liveOverrideKey: zděděné indexy (TTL bez vlastních) = „ancestor“ jako v masteru bez pole indexes; __default__ se přeskočí', () => {
  assert.equal(liveOverrideKey({ name: `${P}/a/fields/exp`, indexConfig: { usesAncestorConfig: true }, ttlConfig: { state: 'ACTIVE' } }), overrideKey({ collectionGroup: 'a', fieldPath: 'exp', ttl: true }));
  assert.equal(liveOverrideKey({ name: `${P}/__default__/fields/*` }), null);
});

// MK1-F (#576): živý vzorek z okna 14. 10. 2026 — TTL pole API vrací jako `usesAncestorConfig` (výchozí indexy), master je píše explicitně.
test('živý vzorek 14. 10.: explicitní výchozí indexy v masteru == zděděné živě → 0 rozdílů (i s --live-json)', async () => {
  const live = asLive(INDEXES);
  const ttlNames = ['platform_audit_log', 'platform_rate', 'transactional_email_log'];
  live.fields = live.fields.map((f) => (ttlNames.some((n) => f.name === `${P}/${n}/fields/expireAt`)
    ? { name: f.name, indexConfig: { usesAncestorConfig: true }, ttlConfig: { state: 'ACTIVE' } } : f));
  assert.equal(live.fields.filter((f) => f.indexConfig.usesAncestorConfig).length, 3, 'vzorek má 3 zděděné TTL pole');
  assert.deepEqual(compareIndexes(INDEXES, live), { onlyMaster: [], onlyLive: [], overridesOnlyMaster: [], overridesOnlyLive: [] });
  const r = await cli({ rules: RULES, ...live });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.output, 'drift=\ndrift_error=false\n');
});

test('normalizace nezakryje skutečný rozdíl: prázdné nebo neúplné indexy ≠ zděděné; TTL vypnuté ≠ zapnuté', () => {
  const base = { collectionGroup: 'a', fieldPath: 'expireAt', ttl: true };
  const dflt = [{ order: 'DESCENDING', queryScope: 'COLLECTION' }, { arrayConfig: 'CONTAINS', queryScope: 'COLLECTION' }, { order: 'ASCENDING', queryScope: 'COLLECTION' }];
  assert.equal(overrideKey({ ...base, indexes: dflt }), overrideKey(base));
  assert.notEqual(overrideKey({ ...base, indexes: [] }), overrideKey(base));
  assert.notEqual(overrideKey({ ...base, indexes: dflt.slice(0, 2) }), overrideKey(base));
  assert.notEqual(overrideKey({ ...base, ttl: false, indexes: dflt }), overrideKey(base));
});

// ── věty ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test('driftLines: pravidla ≠ živá (N řádků + příkaz), chyba API = informativní věta, shoda = nic', () => {
  assert.deepEqual(driftLines({ rules: { total: 12, added: 7, removed: 5 } }), [
    '⚠️ Pravidla v masteru ≠ živá: 12 řádků (+7 jen v masteru, −5 jen živě). Okno je NEnasazuje — po kontrole rozdílu workflow „Deploy rules“ (firestore-rules)',
  ]);
  assert.deepEqual(driftLines({ rules: { error: 'GET … → HTTP 403' }, indexes: { error: 'timeout' } }), [
    'ℹ️ Pravidla Firestore: porovnání s živými se nepovedlo (GET … → HTTP 403).',
    'ℹ️ Indexy Firestore: porovnání s živými se nepovedlo (timeout).',
  ]);
  assert.deepEqual(driftLines({ rules: { total: 0, added: 0, removed: 0, lines: [] } }), []);
  for (const l of driftLines({ rules: { total: 1, added: 1, removed: 0 }, indexes: { onlyMaster: ['x'], onlyLive: [], overridesOnlyMaster: [], overridesOnlyLive: [] } })) {
    assert.ok(!l.includes(' · '), 'oddělovač výstupu se ve větě nesmí objevit');
  }
});

// ── CLI ────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function cli(live, extra = []) {
  const dir = mkdtempSync(join(tmpdir(), 'drift-'));
  const errors = [];
  const origError = console.error;
  try {
    for (const [name, text] of [['firestore.rules', RULES], ['storage.rules', STORAGE], ['firestore.indexes.json', JSON.stringify(INDEXES)]]) writeFileSync(join(dir, name), text);
    const liveFile = join(dir, 'live.json');
    const out = join(dir, 'out.txt');
    const summary = join(dir, 'summary.md');
    writeFileSync(liveFile, JSON.stringify(live));
    writeFileSync(out, '');
    console.error = (...a) => errors.push(a.join(' '));
    const code = await main({ argv: ['--live-json', liveFile, '--github-output', ...extra], env: { GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary }, deps: { root: dir, log: () => {} } });
    return { code, stderr: errors.join('\n'), output: readFileSync(out, 'utf8'), summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '' };
  } finally {
    console.error = origError;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('CLI: shoda → prázdný výstup drift, souhrn běhu „master = živé“', async () => {
  const r = (await cli({ rules: RULES, ...asLive(INDEXES) }));
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.output, 'drift=\ndrift_error=false\n');
  assert.match(r.summary, /✅ Pravidla a indexy Firestore: master = živé\./);
});

test('CLI: živá pravidla jiná → výstup drift s počtem řádků, souhrn běhu s ukázkou rozdílu; exit 0', async () => {
  const live = RULES.split('\n');
  live.splice(200, 0, '      allow read: if true; // ručně z konzole');
  const r = (await cli({ rules: live.join('\n'), ...asLive(INDEXES) }));
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.output, /^drift=⚠️ Pravidla v masteru ≠ živá: 1 řádků \(\+0 jen v masteru, −1 jen živě\)\./);
  assert.match(r.summary, /\n- {7}allow read: if true; \/\/ ručně z konzole/);
});

test('CLI: chyba čtení (rulesError / indexesError) → věty ℹ️ ve výstupu, exit 0 (nasazení nezastaví)', async () => {
  const r = (await cli({ rulesError: 'HTTP 403 firebaserules.releases.get', indexesError: 'HTTP 503' }));
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.output, /^drift=ℹ️ Pravidla Firestore: porovnání s živými se nepovedlo \(HTTP 403 firebaserules\.releases\.get\)\. · ℹ️ Indexy Firestore/);
});

// ── MK1-C: --expect-zero (kontrola po nasazení pravidel workflowem deploy-rules.yml) ──────────────────────────────────

test('CLI --expect-zero: shoda → exit 0', async () => {
  const r = (await cli({ rules: RULES, ...asLive(INDEXES) }, ['--expect-zero']));
  assert.equal(r.code, 0, r.stderr);
});

test('CLI --expect-zero: rozdíl v pravidlech → exit 1; bez --expect-zero stejný vstup exit 0', async () => {
  const live = RULES.split('\n');
  live.splice(200, 0, '      allow read: if true; // ručně z konzole');
  const diff = { rules: live.join('\n'), ...asLive(INDEXES) };
  const r = (await cli(diff, ['--expect-zero']));
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--expect-zero/);
  assert.equal((await cli(diff)).code, 0);
});

test('CLI --expect-zero: rozdíl v indexech → exit 1', async () => {
  const live = asLive(INDEXES);
  live.indexes.shift();
  assert.equal((await cli({ rules: RULES, ...live }, ['--expect-zero'])).code, 1);
});

test('CLI --expect-zero: chyba čtení (403) = nelze doložit shodu → exit 1 (fail closed)', async () => {
  assert.equal((await cli({ rulesError: 'HTTP 403', ...asLive(INDEXES) }, ['--expect-zero'])).code, 1);
});

test('CLI --scope: rozdíl mimo nasazený rozsah exit nemění; neznámý scope = exit 2', async () => {
  const live = RULES.split('\n');
  live.splice(200, 0, '      allow read: if true;');
  const rulesDiff = { rules: live.join('\n'), ...asLive(INDEXES) };
  assert.equal((await cli(rulesDiff, ['--expect-zero', '--scope', 'indexes'])).code, 0, 'nasazovaly se jen indexy');
  assert.equal((await cli(rulesDiff, ['--expect-zero', '--scope', 'rules'])).code, 1);
  const ixDiff = asLive(INDEXES);
  ixDiff.indexes.shift();
  assert.equal((await cli({ rules: RULES, ...ixDiff }, ['--expect-zero', '--scope', 'rules'])).code, 0, 'nasazovala se jen pravidla');
  assert.equal((await cli({ rules: RULES, ...ixDiff }, ['--expect-zero', '--scope', 'indexes'])).code, 1);
  assert.equal((await cli(rulesDiff, ['--scope', 'nic'])).code, 2);
});

// ── VLAK-DROBNE-1 (6, 7): pravidla Storage a vlastní příznak chyby ─────────────────────────────────────────────────────

test('Storage: shoda → bez věty; rozdíl → věta „Pravidla Storage v masteru ≠ živá“ bez „notebooku“ a drift_error=false', async () => {
  assert.deepEqual(driftLines({ storage: lineDiff(STORAGE, STORAGE) }), []);
  const live = STORAGE.split('\n');
  live.splice(30, 0, '      allow read: if true; // ručně z konzole');
  const r = (await cli({ rules: RULES, ...asLive(INDEXES), storage: live.join('\n') }));
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.output, /^drift=⚠️ Pravidla Storage v masteru ≠ živá: 1 řádků \(\+0 jen v masteru, −1 jen živě\)\./);
  assert.match(r.output, /drift_error=false/);
  assert.doesNotMatch(r.output, /notebook/);
  assert.match(r.summary, /Pravidla Storage \(\+ master/);
});

test('Storage: shoda živých pravidel Storage s masterem → drift prázdný; --expect-zero při rozdílu exit 1, --scope rules ho přeskočí', async () => {
  const ok = { rules: RULES, ...asLive(INDEXES), storage: STORAGE };
  assert.equal((await cli(ok, ['--expect-zero'])).output, 'drift=\ndrift_error=false\n');
  const bad = { ...ok, storage: `${STORAGE}\n// jen živě\n` };
  assert.equal((await cli(bad, ['--expect-zero'])).code, 1);
  assert.equal((await cli(bad, ['--expect-zero', '--scope', 'storage'])).code, 1);
  assert.equal((await cli(bad, ['--expect-zero', '--scope', 'rules'])).code, 0);
  assert.equal((await cli({ ...ok, rules: `${RULES}\n// x\n` }, ['--expect-zero', '--scope', 'storage'])).code, 0, 'rozdíl Firestore pravidel mimo rozsah storage');
});

test('chyba porovnání má vlastní příznak: driftHasError a výstup drift_error=true (ne „beze změny“)', async () => {
  assert.equal(driftHasError({ rules: { error: 'HTTP 403' } }), true);
  assert.equal(driftHasError({ storage: { error: 'HTTP 403' } }), true);
  assert.equal(driftHasError({ rules: lineDiff(RULES, RULES), indexes: { onlyMaster: [], onlyLive: [], overridesOnlyMaster: [], overridesOnlyLive: [] } }), false);
  assert.equal(driftHasError(), false);
  const r = (await cli({ rules: RULES, ...asLive(INDEXES), storageError: 'HTTP 403 firebaserules.releases.get' }));
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.output, /ℹ️ Pravidla Storage: porovnání s živými se nepovedlo \(HTTP 403/);
  assert.match(r.output, /drift_error=true/);
  assert.equal((await cli({ rules: RULES, ...asLive(INDEXES), storageError: 'HTTP 403' }, ['--expect-zero'])).code, 1, 'chyba čtení = nelze doložit shodu');
});

// review #675: `--scope storage` bez živých pravidel Storage (v --live-json chybí klíč) není shoda, ale chyba porovnání.
test('--scope storage bez klíče storage v --live-json = chyba porovnání (drift_error=true, --expect-zero exit 1), ne shoda', async () => {
  const live = { rules: RULES, ...asLive(INDEXES) };
  const r = (await cli(live, ['--scope', 'storage']));
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.output, /ℹ️ Pravidla Storage: porovnání s živými se nepovedlo/);
  assert.match(r.output, /drift_error=true/);
  assert.equal((await cli(live, ['--scope', 'storage', '--expect-zero'])).code, 1);
  assert.equal((await cli(live, ['--scope', 'rules', '--expect-zero'])).code, 0, 'jiný rozsah klíč storage nepotřebuje');
});
