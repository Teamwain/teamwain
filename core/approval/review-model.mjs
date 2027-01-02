// Ported from <upstream> scripts/ops/lib/review-model.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/ops/lib/review-model.mjs — REVIEW-MODEL-1 (#1017): model Recenzenta B. ČISTÁ funkce, 0 tokenů, žádný zápis.
// Pravidlo (vlastník 6. 11.): Opus jen u PR, které mění oprávnění, podpisy / kryptografii nebo autonomii Teamwain (Dispečer, schvalování,
// IAM, secrets, veto, autorizace callbacků / endpointů); vše ostatní recenzuje Sonnet s bezpečnostním checklistem.
// 🔴 FAIL CLOSED: chybějící patch, > maxFiles souborů, chyba API, nečitelná konfigurace = Opus s důvodem `nejde-overit`.
// `duvod` skládá kód jen z konfigurace (vzor cesty / vzor obsahu), nikdy z textu PR (název souboru ani řádek patche).

import { pathCovered } from '#core/train/touches-scope.mjs';
import { opusOnlyPatterns } from '#core/queue/issue-repo-check.mjs';

export const NEJDE_OVERIT = 'nejde-overit';
export const MAX_FILES = 300;

const strList = (x) => Array.isArray(x) && x.length > 0 && x.every((s) => typeof s === 'string' && s.trim() !== '');

/**
 * Konfigurace z `cfg.model.reviewOpus*` (data projektu, žádné cesty v core) a work-queue (security.paths, opusOnlyTouches přes opusOnlyPatterns); neplatná = null.
 * Port: bez configu (`cfg` chybí) = null = Opus `nejde-overit`.
 */
export function reviewRules(cfg, wq) {
  const m = cfg?.model;
  const sec = wq?.repoCheck?.security?.paths;
  const only = opusOnlyPatterns(wq);
  if (!strList(m?.reviewOpusPaths) || !strList(m?.reviewOpusContentPaths) || !strList(m?.reviewOpusPatterns) || !strList(sec) || !strList(only)) return null;
  let patterns;
  try { patterns = m.reviewOpusPatterns.map((p) => ({ src: p, re: new RegExp(p, 'i') })); } catch { return null; }
  return { paths: [...new Set([...m.reviewOpusPaths, ...sec, ...only])], contentPaths: m.reviewOpusContentPaths, patterns };
}

/** Přidané a odebrané řádky patche (bez kontextu a hlaviček hunku). */
const changedLines = (patch) => patch.split('\n').filter((l) => (l.startsWith('+') || l.startsWith('-')) && !l.startsWith('+++') && !l.startsWith('---')).map((l) => l.slice(1));

/**
 * Potřebuje recenze PR rizika B Opus?
 * @param input `{ files: [{ filename, previous_filename?, patch? }], error? }` — položky z `GET /pulls/N/files` (patch jen v paměti).
 * @returns {{ opus: boolean, duvod: string }} `duvod` = `cesta <vzor>` | `obsah <vzor>` | `nejde-overit` | '' (sonnet).
 */
export function reviewNeedsOpus(input, cfg, wq) {
  const closed = { opus: true, duvod: NEJDE_OVERIT };
  const rules = reviewRules(cfg, wq);
  const files = input?.files;
  if (!rules || input?.error || !Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) return closed;
  for (const f of files) {
    if (typeof f?.filename !== 'string' || f.filename === '') return closed;
    // POUCENI(#1017): přejmenování se posuzuje i podle staré cesty — jinak by přesun ze `scripts/iam/**` šel na Sonnet.
    for (const name of [f.filename, f.previous_filename].filter((x) => typeof x === 'string' && x !== '')) {
      const hit = rules.paths.find((p) => pathCovered(name, [p]));
      if (hit) return { opus: true, duvod: `cesta ${hit}` };
    }
  }
  for (const f of files) {
    const names = [f.filename, f.previous_filename].filter((x) => typeof x === 'string' && x !== '');
    if (!names.some((n) => pathCovered(n, rules.contentPaths))) continue;
    // GitHub patch u velkých / binárních souborů vynechá → obsah nejde ověřit.
    if (typeof f.patch !== 'string') return closed;
    const lines = changedLines(f.patch);
    const hit = rules.patterns.find((p) => lines.some((l) => p.re.test(l)));
    if (hit) return { opus: true, duvod: `obsah ${hit.src}` };
  }
  return { opus: false, duvod: '' };
}
