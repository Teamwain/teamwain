// Ported from <upstream> scripts/ops/lib/issue-repo-check.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/ops/lib/issue-repo-check.mjs — KONTROLA-ZADANI-1: strojová kontrola zadání proti masteru. ČISTÁ funkce (bez sítě a disku):
// seznam souborů masteru, stav závislostí, existenci commitu i obsah souborů dostane od volajícího (prompt-queue.mjs je načte).
//
// Chyba = zadání nejde spustit (exit 1); varování = jde spustit, ale Chat má zadání opravit (exit se nemění).
// Forma zadání (hlavička, sekce, MODEL:) zůstává ve validateIssue(); tady jen to, co jde ověřit proti repu a GitHubu.

import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { entriesCollide, forbiddenTouches } from '#core/risk/risk.mjs';
import { findImporterTests } from './test-importers.mjs';
import { headingVariants } from '#core/protocol/tokens.mjs';

const trimSlash = (p) => (p.endsWith('/') ? p.slice(0, -1) : p);
/** Strop pro `removes:` (DLUH-123): počet tokenů a délka jednoho tokenu. */
export const REMOVES_MAX_TOKENS = 20;
export const REMOVES_MAX_TOKEN_LENGTH = 200;
const hasWild = (p) => /[*?]/.test(p);

/** Zasahuje vzor `touches` (soubor, složka, glob) tento soubor? */
const touchMatches = (entry, file) => {
  const p = trimSlash(entry);
  return hasWild(p) ? globToRegExp(p).test(file) : file === p || file.startsWith(`${p}/`);
};

/**
 * Vzory cest „jen Opus“ (SAMOCHOD-5 #1127): `limits.day.opusOnlyTouches` (IAM, schvalování, autorizace vstupů, pravidla, server, bezpečnost,
 * CLAUDE.md, .claude/settings*). Chybí-li, platí starší širší `limits.day.forbiddenTouches` (fail closed — „chybí → vše jako dnes“);
 * chybí obojí = null (volající fail closed). Žije tady kvůli kruhu day-claim → issue-gate → issue-repo-check.
 */
export function opusOnlyPatterns(config) {
  const D = config?.limits?.day;
  // POUCENI(#1255): an empty list is not "nothing is Opus-only" — the fallback applies, and when there is none, null (the caller fails closed).
  const usable = (a) => (Array.isArray(a) && a.length > 0 && a.every((p) => typeof p === 'string' && p.trim() !== '') ? a : null);
  return usable(D?.opusOnlyTouches) ?? usable(D?.forbiddenTouches);
}

/** Existuje v seznamu souborů aspoň jeden soubor, který vzor `touches` zasahuje (soubor, složka, glob)? */
export const touchExists = (entry, repoFiles) => repoFiles.some((f) => touchMatches(entry, f));

/** Řádky těla mezi nadpisem a dalším `## ` (bez bloků ``` se nepočítá — kritéria bývají odrážky). */
function sectionText(body, heading) {
  const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n');
  const variants = headingVariants(heading); // T7q: `## Kritéria přijetí` and `## Acceptance criteria` are the same section
  const from = lines.findIndex((l) => variants.some((v) => l.startsWith(v)));
  if (from === -1) return '';
  const rest = lines.slice(from + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

/**
 * @param meta    výsledek parseMeta (touches bez značky +, newFiles = nové soubory)
 * @param opts.body           celé tělo issue (řádek „master musí obsahovat …“, Kritéria přijetí)
 * @param opts.repoFiles      cesty souborů v masteru (např. `git ls-files`)
 * @param opts.issues         { [číslo]: { state, state_reason?, labels: [jména] } | null } pro každou závislost; chybí/null = neexistuje
 * @param opts.commitInMaster (sha) => boolean — je commit v masteru?
 * @param opts.readFile       (cesta) => string | null — obsah souboru masteru (hledání onCall/onRequest, deklarace critical funkcí)
 * @param opts.grepFiles      (token) => string[] | null — soubory masteru s doslovným řetězcem (`git grep -l -F`); chybí = removes nejde ověřit; null = selhání gitu (chyba)
 * @param opts.criticalFunctions  jména funkcí s `class: critical` z registru funkcí projektu (haiku se jich nesmí dotknout, D151 bod 4)
 * @param opts.shared         { basenames, prefixes } sdílených modulů z deploy/release-train.json (haiku se jich nesmí dotknout, D151 bod 4)
 * @param config  work-queue.json
 * @returns { errors: string[], warnings: string[] }
 */
export function checkIssueAgainstRepo(meta, { body = '', repoFiles = [], issues = {}, commitInMaster = () => false, readFile = () => null, grepFiles = null, criticalFunctions = [], shared = null } = {}, config) {
  const errors = [];
  const warnings = [];
  const rc = config.repoCheck;
  const sec0 = rc.security;
  const touches = meta?.touches ?? [];
  const newFiles = new Set(meta?.newFiles ?? []);

  // (a) touches musí existovat v masteru, nebo být označené jako nový soubor.
  for (const t of touches) {
    const exists = touchExists(t, repoFiles);
    if (newFiles.has(t)) {
      if (exists) warnings.push(`touches: „${rc.newFileMarker}${t}“ je označen jako nový soubor, ale v masteru už existuje`);
    } else if (!exists) {
      errors.push(`touches: „${t}“ v masteru neexistuje — opravte cestu, nebo ji označte jako nový soubor („${rc.newFileMarker}${t}“)`);
    }
  }

  // (b) závislosti: existují a jsou splněné, nebo je fronta aspoň vidí (prompt:* štítek).
  const statePrefix = `${config.labels.prompt}:`;
  for (const d of meta?.depends ?? []) {
    const n = Number(String(d).replace('#', ''));
    const dep = issues[n];
    if (!dep) { errors.push(`depends: #${n} neexistuje`); continue; }
    // Selhání API (síť, 5xx, 403) není „issue neexistuje“ — nejde ověřit, ať Chat zkontroluje ručně.
    if (dep.unverifiable) { warnings.push(`depends: #${n} nejde ověřit (${dep.error ?? 'GitHub API selhalo'}) — ověřte její stav ručně`); continue; }
    const labels = (dep.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
    if (dep.state === 'closed') {
      if (dep.state_reason !== 'completed' && !labels.includes(config.labels.state.slouceno)) warnings.push(`závislost #${n} blokuje frontu: zavřená bez dokončení (${dep.state_reason ?? 'bez důvodu'})`);
    } else if (!labels.some((l) => l.startsWith(statePrefix))) {
      warnings.push(`závislost #${n} blokuje frontu: je otevřená a nemá žádný štítek ${statePrefix}* (fronta ji neuvidí)`);
    }
  }

  // Konkrétní soubory dotčené zadáním (existující z masteru, nové jako zapsané); glob × glob by byl příliš konzervativní.
  const touched = [...new Set([...repoFiles.filter((f) => touches.some((t) => touchMatches(t, f))), ...newFiles])];

  // (c) haiku se nesmí dotknout zakázaných cest z CLAUDE.md § Pravidlo modelů ani critical funkcí a [shared] modulů (D151 bod 4).
  if (String(meta?.model ?? '').toLowerCase() === 'haiku') {
    for (const t of touches) {
      const hit = rc.haikuForbiddenTouches.find((f) => entriesCollide(t, f));
      if (hit) errors.push(`model haiku se nesmí dotknout „${t}“ (zakázaná cesta ${hit}, CLAUDE.md § Pravidlo modelů) — použijte sonnet`);
    }
    const critRes = criticalFunctions.map((name) => ({ name, re: new RegExp(`\\b(?:export\\s+(?:async\\s+)?(?:const|let|var|function)\\s+|exports\\.)${name}\\b`) }));
    for (const f of touched) {
      if (shared && (shared.basenames?.includes(f.split('/').pop().replace(/\.[^.]+$/, '')) || shared.prefixes?.some((p) => f.startsWith(p)))) {
        errors.push(`model haiku se nesmí dotknout „${f}“ ([shared] modul, D151 bod 4) — použijte sonnet`);
        continue;
      }
      if (critRes.length === 0 || !sec0.codeFileExtensions.some((e) => f.endsWith(e))) continue;
      const text = readFile(f);
      const crit = typeof text === 'string' ? critRes.find((x) => x.re.test(text)) : null;
      if (crit) errors.push(`model haiku se nesmí dotknout „${f}“ (deklaruje critical funkci ${crit.name}, D151 bod 4) — použijte sonnet`);
    }
  }

  // (c2) cesty jen pro Opus (limits.day.opusOnlyTouches, SAMOCHOD-5 #1127; záloha forbiddenTouches): Dispečer je spustí jen jako Opus, noční směna nikdy.
  // POUCENI(#1104): #1092 a #1096 měly model sonnet a touches ve scripts/ops/** — validátor hlásil „spustitelné“ a zadání ~10 h stála.
  // Zbytek Teamwain (scripts/ops/** mimo approval, workflowy, routines …) od #1127 smí Sonnet — bezpečnost drží Recenzent B, Chat, brána a klepnutí.
  const opusOnly = opusOnlyPatterns(config);
  if (!opusOnly) {
    errors.push('work-queue.json nemá limits.day.opusOnlyTouches ani forbiddenTouches — cesty jen pro Opus nejde ověřit (fail closed)');
  } else {
    const hits = forbiddenTouches(touches, opusOnly);
    if (hits.length > 0) {
      const list = hits.slice(0, 3).join(', ');
      if (String(meta?.model ?? '').toLowerCase() !== 'opus') {
        errors.push(`touches sahá na cesty jen pro Opus (${list}) → Dispečer ho spustí jen jako Opus, nikdy v noci — dejte \`model: opus\` + \`modelReason\`, nebo touches zužte`);
      } else {
        warnings.push(`cesty jen pro Opus (${list}): poběží jen ve 🟢 / 🟡 a ne v noční směně`);
      }
    }
  }

  // (d) commit z řádku „master musí obsahovat …“ existuje v masteru.
  const commitRe = new RegExp(rc.masterCommitPattern, 'gi');
  for (const m of String(body).matchAll(commitRe)) {
    if (!commitInMaster(m[1])) errors.push(`commit ${m[1]} z řádku „master musí obsahovat …“ není v masteru`);
  }

  // (e) removes (DLUH-123 #1181): každý soubor masteru, který mazanou věc zmiňuje, musí být v touches — jinak session narazí na test/návod až za běhu.
  // Token = doslovný řetězec; strop REMOVES_MAX_TOKENS tokenů a REMOVES_MAX_TOKEN_LENGTH znaků (token jde do git grep jen jako argument, nikdy do shellu).
  const removes = meta?.removes ?? [];
  if (removes.length > REMOVES_MAX_TOKENS) {
    errors.push(`removes: nejvýš ${REMOVES_MAX_TOKENS} tokenů (zadáno ${removes.length}) — zadání rozdělte`);
  } else if (removes.length > 0 && typeof grepFiles !== 'function') {
    warnings.push('removes nejde ověřit bez klonu (API režim) — Chat ověří `prompt-queue.mjs check --repo`');
  } else {
    for (const token of removes) {
      if (token.length > REMOVES_MAX_TOKEN_LENGTH) { errors.push(`removes: token „${token.slice(0, 40)}…“ je delší než ${REMOVES_MAX_TOKEN_LENGTH} znaků`); continue; }
      const found = grepFiles(token);
      if (!Array.isArray(found)) { errors.push(`removes: „${token}“ nejde ověřit — git grep selhal (fail closed)`); continue; }
      for (const f of found.filter((x) => !touches.some((t) => touchMatches(t, x)) && !newFiles.has(x))) {
        errors.push(`removes: „${token}“ je i v ${f} — přidejte do touches (nebo do removes dejte přesnější token)`);
      }
    }
  }

  // Bezpečnostní kritérium pro zadání, které sahá na citlivý kód.
  const sec = rc.security;
  const reasons = [];
  const secRes = sec.paths.map((p) => ({ p, re: globToRegExp(p) }));
  for (const f of touched) {
    const hit = secRes.find((x) => x.re.test(f));
    if (hit) reasons.push(`${f} (${hit.p})`);
  }
  const codeFiles = touched.filter((f) => sec.codeFileExtensions.some((e) => f.endsWith(e)));
  const codeRes = sec.codePatterns.map((p) => new RegExp(p));
  // POUCENI(#643): bez zkrácení — dřívější slice(0, 500) mlčky přeskočil zbytek souborů a kontrola mohla projít falešně.
  for (const f of codeFiles) {
    const text = readFile(f);
    if (typeof text === 'string' && codeRes.some((re) => re.test(text))) reasons.push(`${f} (onCall/onRequest)`);
  }
  if (reasons.length > 0 && !new RegExp(sec.criteriaPattern, 'i').test(sectionText(body, sec.criteriaHeading))) {
    warnings.push(`touches sahá na citlivý kód (${[...new Set(reasons)].slice(0, 3).join(', ')}), ale „${sec.criteriaHeading}“ nemají bezpečnostní kritérium (ověření volajícího, hodnoty z klienta, limit volání)`);
  }

  // EFEKT-3-TOUCHES (#1147): testy, které měněné soubory importují (≤ 2 úrovně), ale nejsou v touches — #1127 se kvůli nim dvakrát zastavil.
  // Jen varování; bez readFile (GitHub API varianta) nic nenajde. Cesty z textu issue se čtou jen jako řetězce, nikdy je nedostane shell.
  const missing = Object.keys(findImporterTests(touched, { repoFiles, readFile })).filter((t) => !touches.some((x) => touchMatches(x, t)) && !newFiles.has(t));
  if (missing.length > 0) {
    const shown = missing.slice(0, 15).join(', ');
    warnings.push(`testy importující měněné soubory, které nejsou v touches: ${shown}${missing.length > 15 ? ` …a dalších ${missing.length - 15}` : ''}`);
  }
  return { errors, warnings };
}
