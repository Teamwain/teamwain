// Ported from <upstream> scripts/release/lib/after.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — `driftAction` (sentences of the rules / index comparison → 🟡 lines). Firebase-specific wording → the adapter. Port: the workflow label is a parameter.
import { DEFAULT_RULES_LABEL } from './rules-drift.mjs';

/**
 * Věty z porovnání živých pravidel / indexů s masterem (rules-drift.mjs, oddělené „ · “) → { actions, detail }.
 *  - liší se pravidla, nebo počty indexů (jen v masteru / jen živě) → 🟡 s odkazem na workflow pravidel (příkaz ke schválení pošle jeho zpráva,
 *    cíl schválení je `<sha12>-<what>`, takže ho okno neskládá samo); rozdíl jen ve výjimkách polí (0–0) je šum → jen detail,
 *  - porovnání se nepovedlo (ℹ️ … nepovedlo se) NEBO věta, kterou nepoznáme → 🟡 s výzvou podívat se do běhu: neznámý stav produkce není šum
 *    a neznámý tvar věty nesmí tiše zmizet (fail-open).
 * Okno pravidla nikdy nenasazuje.
 */
export function driftAction(rulesDrift, driftError, autoDry = null, { workflowLabel = DEFAULT_RULES_LABEL } = {}) {
  const parts = String(rulesDrift ?? '').split(' · ').map((x) => x.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 400)).filter(Boolean);
  let differs = false;
  let unknown = false;
  for (const x of parts) {
    const rules = /Pravidla (?:Storage )?v masteru ≠ živá: (\d+) řádků/.exec(x);
    const idx = /Indexy v masteru ≠ živé: (\d+) jen v masteru, (\d+) jen živě/.exec(x);
    if (rules) { if (Number(rules[1]) > 0) differs = true; } else if (idx) { if (Number(idx[1]) + Number(idx[2]) > 0) differs = true; } else unknown = true; // věta, kterou nepoznáme (jen starší volání bez příznaku; VLAK-DROBNE-1 (7): `drift_error` z rules-drift.mjs má přednost)
  }
  const actions = [];
  if (differs) actions.push(autoDry?.dispatched ? `🟡 Pravidla/indexy se liší od masteru → spustil jsem zkoušku „${workflowLabel}“ (${autoDry.what}); schválení pošle její zpráva` : `🟡 Indexy/pravidla se liší od masteru → v Actions spusťte „${workflowLabel}“ s dry-run; schválení pošle jeho zpráva`);
  if (typeof driftError === 'boolean' ? driftError : unknown) actions.push('🟡 Porovnání pravidel/indexů se nepovedlo → podívejte se do běhu proč, a nechte to opravit');
  return { actions, detail: parts };
}
