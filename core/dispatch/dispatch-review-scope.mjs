// Ported from <upstream> scripts/ops/lib/dispatch-review-scope.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { extendable, pathCovered } from '#core/train/touches-scope.mjs';
import { isSafeGlob } from '#core/risk/risk.mjs';

// POUCENI(#1852): cesta v kontextové větě recenze (viz / kontext / strážce / neměň) není požadavek opravy — 27. 11. #1839
// falešné recenze-mimo-touches; test priciny-2011.test.mjs 3h–3k. `\b` neumí diakritiku → hranice přes \p{L}.
const CONTEXT_LINE = /vzor|(?<![\p{L}\d])(?:viz|kontext|strážce|neměň)(?![\p{L}\d])/iu;

/** `scopeCheck.alwaysAllowed` of the project's release-train file (generated files, fingerprints, tool logs). Read error / invalid = []. Port change: the project file `files.releaseTrain` instead of the fixed path. */
export function loadAlwaysAllowed(root = projectRoot()) {
  try {
    const a = loadProjectFile('releaseTrain', root)?.scopeCheck?.alwaysAllowed;
    return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()) : [];
  } catch { return []; }
}

/**
 * PRICINY-2011 (3): cesty z `## RECENZE — oprav` (jen `soubor` / `soubor:řádek` v backtickách, max 50), které míří mimo `touches` issue
 * a mimo `scopeCheck.autoExtend` (`ext` = extendConfig), nebo na workflow, které PR dosud neměnilo (podmínka f #1097). Text komentáře
 * je nedůvěryhodná data: jen regex, žádné vykonávání. Cesta musí existovat v PR (`files`) nebo na masteru (`exists`).
 * POUCENI(#1605): cesta na řádku se slovem „vzor“ / „viz“ / „kontext“ / „strážce“ / „neměň“ je odkaz či kontext, ne požadavek opravy — řádek se vyřadí (Opravář stál celou noc).
 * POUCENI(#1933): cesta z `scopeCheck.alwaysAllowed` (`allowed`, výchozí z repa) není mimo rozsah — 2. 12. #1948 stálo na logu `[docs-skip]`.
 * POUCENI(#1533): 20. 11. #1530 a #1509 — Opravář (Opus) se spustil, nic nezměnil a skončil needs-human. Test: priciny-2011.test.mjs.
 * @returns {string[]} cesty mimo rozsah (prázdné = Opraváře lze spustit)
 */
export function reviewOutsideTouches(reviewBody, { touches = [], files = [], ext = null, allowed = loadAlwaysAllowed(), exists = (f) => existsSync(join(projectRoot(), f)) } = {}) {
  const body = String(reviewBody ?? '').split('\n').filter((line) => !CONTEXT_LINE.test(line)).join('\n');
  const found = [...body.matchAll(/`([^`\s]+)`/g)].map((m) => m[1].replace(/:\d+(?:-\d+)?$/, ''))
    .filter((f) => /^[\w.@-]+(?:\/[\w.@-]+)*\.[\w-]+$/.test(f) && isSafeGlob(f));
  const entries = [...(Array.isArray(touches) ? touches : []).map((t) => String(t).replace(/^\+/, '')), ...(Array.isArray(allowed) ? allowed : [])];
  const out = [];
  for (const f of [...new Set(found)].slice(0, 50)) {
    if (!files.includes(f) && !exists(f)) continue;
    const workflowNew = f.startsWith('.github/workflows/') && !files.includes(f);
    if (workflowNew || (!pathCovered(f, entries) && !extendable(f, ext, new Set()))) out.push(f);
  }
  return out;
}

/** PRICINY-2011 (2): blokující PR s jedním ze štítků `labels` déle než 30 min (`blockedSince`) → `[poznámka zamek]`, jinak `[]`. */
export function lockNote(target, blocker, now, labels) {
  const blocked = (blocker?.labels ?? []).map((x) => x.name ?? x).some((x) => labels.includes(x)) && now - Date.parse(blocker.blockedSince ?? '') > 30 * 60000;
  return blocked ? [{ kind: 'zamek', target, text: `#${target} čeká na kolizi s #${blocker.number}, které je needs-human/ship-blocked — rozhodni (Chat)` }] : [];
}

/** PRICINY-2011 (3): poznámka `recenze-mimo-touches` pro PR, jehož RECENZE (`fix`) míří mimo touches; jinak null (cesty prošly regexem a ověřením existence). */
export function outsideNote(pr, fix, touches, ext, fileExists, issue) {
  const outside = reviewOutsideTouches(fix.body, { touches, files: pr.files ?? [], ext, ...(fileExists ? { exists: fileExists } : {}) });
  return outside.length ? { kind: 'recenze-mimo-touches', target: pr.number, text: `RECENZE na #${pr.number} míří mimo touches (${outside.slice(0, 3).join(', ')}) — Chat: rozšiř touches #${issue}, pak obnov recenzi` } : null;
}
