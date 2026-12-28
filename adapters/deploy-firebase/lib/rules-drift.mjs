// Ported from <upstream> scripts/release/lib/rules-drift.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — comparison of the LIVE Firestore rules and indexes with the default branch (pure logic, no network). Port: the workflow label is a parameter.
// Čistá logika (bez sítě): normalizace, počet rozdílných řádků, klíče indexů, věty pro souhrn okna. Síť řeší rules-drift.mjs.
//
// PROČ: živá pravidla se lišila od masteru o 12 řádků a nikdo to nehlásil (pravidla se nasazovala jen ručně).
// Okno rozdíl NIKDY nenasazuje — jen ho nahlásí v souhrnu a v oznámení s odkazem na workflow pravidel (`workflowLabel`).

/** Text pravidel k porovnání: CRLF → LF, bez mezer na konci řádků, bez prázdných řádků na konci souboru. */
export function normalizeRulesText(text) {
  return String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');
}

/**
 * Kolik řádků se liší (řádkový diff: přidané + odebrané, jako `git diff --stat`).
 * Společný začátek a konec se odřízne předem, LCS se počítá jen nad zbytkem (u 1 400 řádků pravidel a pár změn = malá tabulka).
 * @returns {{ added: number, removed: number, total: number, lines: string[] }}  added = jen v masteru, removed = jen živě;
 *          lines = ukázka rozdílu ('+ …' master, '- …' živě) pro souhrn běhu
 */
export function lineDiff(masterText, liveText) {
  const a = normalizeRulesText(liveText).split('\n');
  const b = normalizeRulesText(masterText).split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  const n = x.length;
  const m = y.length;
  if (n * m > 25_000_000) {
    // Pojistka proti obří tabulce (úplně jiný soubor): bez LCS, horní odhad.
    return { added: m, removed: n, total: n + m, lines: [`(rozdíl příliš velký pro výpis: ${n} živých × ${m} řádků z masteru)`] };
  }
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = x[i] === y[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  const lines = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { i++; j++; continue; }
    if (j < m && (i >= n || dp[i * w + j + 1] >= dp[(i + 1) * w + j])) { lines.push(`+ ${start + j + 1}: ${y[j]}`); j++; } else { lines.push(`- ${x[i]}`); i++; }
  }
  const added = lines.filter((l) => l.startsWith('+')).length;
  const removed = lines.length - added;
  return { added, removed, total: added + removed, lines };
}

// ── indexy ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Klíč pole indexu: `fieldPath:ASCENDING` / `fieldPath:CONTAINS` / `fieldPath:vector{...}`. */
const fieldKey = (f) => `${f.fieldPath}:${f.order ?? f.arrayConfig ?? (f.vectorConfig ? `vector${JSON.stringify(f.vectorConfig)}` : '?')}`;

/**
 * Klíč složeného indexu. Firestore k indexu sám přidá `__name__` na konec (firebase-tools FirestoreApi.processIndex) — koncové
 * `__name__` se proto odřízne na obou stranách, jinak by se každý index hlásil jako rozdílný.
 */
export function indexKey({ collectionGroup, queryScope, fields = [] }) {
  const fs = [...fields];
  while (fs.length && fs[fs.length - 1].fieldPath === '__name__') fs.pop();
  return `${collectionGroup}|${queryScope ?? 'COLLECTION'}|${fs.map(fieldKey).join(',')}`;
}

/** `projects/p/databases/(default)/collectionGroups/CG/indexes/ID` → `CG`; `…/collectionGroups/CG/fields/F` → { cg, field }. */
export function parseResourceName(name) {
  const m = /\/collectionGroups\/([^/]+)\/(indexes|fields)\/([^/]+)$/.exec(String(name ?? ''));
  if (!m) return null;
  return { collectionGroup: decodeURIComponent(m[1]), kind: m[2], id: decodeURIComponent(m[3]).replace(/^`(.*)`$/, '$1') };
}

/** Živý index (REST Firestore Admin API v1) → klíč. */
export const liveIndexKey = (ix) => indexKey({ collectionGroup: parseResourceName(ix.name)?.collectionGroup ?? '?', queryScope: ix.queryScope, fields: ix.fields });

const indexTag = (i) => `${i.order ?? i.arrayConfig ?? '?'}@${i.queryScope ?? 'COLLECTION'}`;
/** Výchozí jednopolové indexy Firestore (ASC, DESC, CONTAINS na COLLECTION), seřazené jako v klíči. */
const DEFAULT_FIELD_INDEXES = ['ASCENDING@COLLECTION', 'DESCENDING@COLLECTION', 'CONTAINS@COLLECTION'].sort().join(',');

/**
 * Klíč výjimky pole (fieldOverrides): kolekce.pole | ttl | seznam indexů pole (nebo „ancestor“ = zděděné).
 * POUCENI(#576): explicitní výchozí indexy (ASC+DESC+CONTAINS na COLLECTION) == zděděné. Firestore je u pole s TTL vrací jako
 * `usesAncestorConfig`, takže master s explicitním zápisem a živý stav by se hlásily jako rozdílné (okno 14. 10.: platform_audit_log, platform_rate).
 */
export function overrideKey({ collectionGroup, fieldPath, ttl = false, indexes }) {
  const tags = indexes == null ? null : indexes.map(indexTag).sort().join(',');
  const idx = tags == null || tags === DEFAULT_FIELD_INDEXES ? 'ancestor' : tags;
  return `${collectionGroup}.${fieldPath}|ttl=${Boolean(ttl)}|${idx}`;
}

/** Živá výjimka pole (REST) → klíč. Výchozí nastavení databáze (`__default__`) se nepočítá (stejně jako firebase-tools). */
export function liveOverrideKey(f) {
  const p = parseResourceName(f.name);
  if (!p || p.collectionGroup === '__default__' || p.id === '*') return null;
  const ic = f.indexConfig ?? {};
  const indexes = ic.usesAncestorConfig ? null : (ic.indexes ?? []).map((i) => ({ ...(i.fields?.[0] ?? {}), queryScope: i.queryScope }));
  return overrideKey({ collectionGroup: p.collectionGroup, fieldPath: p.id, ttl: Boolean(f.ttlConfig), indexes });
}

const setDiff = (a, b) => [...a].filter((k) => !b.has(k));

/**
 * Porovnání indexů a výjimek polí.
 * @param master  obsah firestore.indexes.json
 * @param live    { indexes: [...] (REST), fields: [...] (REST) }
 */
export function compareIndexes(master, live) {
  const mi = new Set((master.indexes ?? []).map(indexKey));
  const li = new Set((live.indexes ?? []).map(liveIndexKey));
  const mo = new Set((master.fieldOverrides ?? []).map(overrideKey));
  const lo = new Set((live.fields ?? []).map(liveOverrideKey).filter(Boolean));
  return {
    onlyMaster: setDiff(mi, li), onlyLive: setDiff(li, mi),
    overridesOnlyMaster: setDiff(mo, lo), overridesOnlyLive: setDiff(lo, mo),
  };
}

export const DEFAULT_RULES_LABEL = 'Deploy rules';

// ── věty ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Věty pro souhrn okna a oznámení (prázdné pole = master = živé). Nikdy nenasazuje; náprava je workflow podle `workflowLabel`.
 * @param rules    výsledek lineDiff nebo { error }
 * @param storage  VLAK-DROBNE-1 (6): pravidla Storage — výsledek lineDiff nebo { error } (undefined = neporovnávalo se)
 * @param indexes  výsledek compareIndexes nebo { error }
 */
export function driftLines({ rules, indexes, storage }, { workflowLabel = DEFAULT_RULES_LABEL } = {}) {
  const out = [];
  if (rules?.error) out.push(`ℹ️ Pravidla Firestore: porovnání s živými se nepovedlo (${rules.error}).`);
  else if (rules?.total) {
    out.push(`⚠️ Pravidla v masteru ≠ živá: ${rules.total} řádků (+${rules.added} jen v masteru, −${rules.removed} jen živě). Okno je NEnasazuje — po kontrole rozdílu workflow „${workflowLabel}“ (firestore-rules)`);
  }
  if (storage?.error) out.push(`ℹ️ Pravidla Storage: porovnání s živými se nepovedlo (${storage.error}).`);
  else if (storage?.total) {
    out.push(`⚠️ Pravidla Storage v masteru ≠ živá: ${storage.total} řádků (+${storage.added} jen v masteru, −${storage.removed} jen živě). Okno je NEnasazuje — po kontrole rozdílu workflow „${workflowLabel}“ (storage-rules)`);
  }
  if (indexes?.error) out.push(`ℹ️ Indexy Firestore: porovnání s živými se nepovedlo (${indexes.error}).`);
  else if (indexes) {
    const a = indexes.onlyMaster.length;
    const b = indexes.onlyLive.length;
    const c = indexes.overridesOnlyMaster.length;
    const d = indexes.overridesOnlyLive.length;
    if (a + b + c + d) {
      const ov = c + d ? `; výjimky polí: ${c} jen v masteru, ${d} jen živě` : '';
      out.push(`⚠️ Indexy v masteru ≠ živé: ${a} jen v masteru, ${b} jen živě${ov}. Okno je NEnasazuje — po kontrole rozdílu workflow „${workflowLabel}“ (firestore-indexes; živé navíc bez --force nesmaže)`);
    }
  }
  return out;
}

/** Podrobnosti do souhrnu běhu (GITHUB_STEP_SUMMARY): ukázka řádků a klíče indexů. Oznámení dostane jen věty z driftLines. */
export function driftDetails({ rules, indexes, storage }, { maxLines = 60 } = {}) {
  const out = [];
  if (storage?.lines?.length) {
    out.push(`Pravidla Storage (+ master s číslem řádku, − živě), prvních ${Math.min(maxLines, storage.lines.length)} z ${storage.lines.length}:`, ...storage.lines.slice(0, maxLines));
  }
  if (rules?.lines?.length) {
    out.push(`Pravidla (+ master s číslem řádku, − živě), prvních ${Math.min(maxLines, rules.lines.length)} z ${rules.lines.length}:`, ...rules.lines.slice(0, maxLines));
  }
  if (indexes && !indexes.error) {
    for (const [label, list] of [['Indexy jen v masteru', indexes.onlyMaster], ['Indexy jen živě', indexes.onlyLive], ['Výjimky polí jen v masteru', indexes.overridesOnlyMaster], ['Výjimky polí jen živě', indexes.overridesOnlyLive]]) {
      if (list.length) out.push(`${label} (${list.length}):`, ...list.slice(0, maxLines).map((k) => `  ${k}`));
    }
  }
  return out;
}

/**
 * VLAK-DROBNE-1 (7): chyba porovnání (403, síť, nečitelný soubor) je jiná věc než „beze změny“ i než „liší se“. Vlastní příznak, ne hádání z textu vět:
 * `{ rules, indexes, storage }` → true, když kterékoli z porovnání skončilo `{ error }`.
 */
export const driftHasError = ({ rules, indexes, storage } = {}) => [rules, indexes, storage].some((x) => Boolean(x?.error));
