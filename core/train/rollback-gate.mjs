// Ported from <upstream> scripts/release/lib/rollback-gate.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// scripts/release/lib/rollback-gate.mjs — rozhodnutí „poběží v tomhle běhu rollback?“ pro job `rollback-gate` deploy workflow
// (#355, review 11. 10.). ČISTÁ funkce, bez sítě a disku (node --test v __tests__/rollback-gate.test.mjs).
//
// Proč ne vstup workflow: deploy workflow má jen 7 vstupů a další nepřibývají (limit workflow_dispatch je 10).
// Rollback a zkouška se proto přenáší v JSON `context` (pole `rollback`, `rollbackDrill`, validuje lib/after.mjs validateContext).
// Proč i proměnná: rozhoduje SAMO deploy workflow, ne jen volající — `context.rollback=true` bez `vars.ROLLBACK_ENABLED == 'true'`
// (ruční běh, starý dispatcher, překlep) = žádný snímek, žádný rollback. Výchozí stav = proměnná nenastavená = vypnuto.

import { validateContext } from '#core/train/deploy-context.mjs';

export const ROLLBACK_ORIGINS = ['window', 'hotfix'];

/**
 * @param enabledVar  hodnota `vars.ROLLBACK_ENABLED` (zapnuto jen přesně 'true')
 * @param origin      vstup origin (manual | window | hotfix)
 * @param dryRun      vstup dry_run ('true' | 'false' | boolean)
 * @param only        vstup only (zkouška = přesně jedna funkce)
 * @param context     vstup context (JSON řetězec)
 * @param config      release-train data (wHHMM okna v contextu; bez něj neplatí)
 * @returns {{ rollback: boolean, drill: boolean, errors: string[], notes: string[] }}
 *   errors = běh se NESMÍ spustit (job gate červený → deploy neběží); notes = vysvětlení do logu.
 */
export function rollbackGate({ enabledVar, origin = 'manual', dryRun = 'true', only = '', context = '{}', config = null }) {
  const notes = [];
  const errors = [];
  const v = validateContext(context, { origin, config });
  // Neplatný context: rollback se nezapíná (souhrn stejně odmítne job after, fail closed). Deploy tím neblokujeme —
  // dnešní chování ručních běhů a okna se nemění.
  const ctx = v.ok ? v.value : {};
  if (!v.ok) notes.push(`context neplatný (${v.errors.join('; ')}) — rollback vypnutý`);
  const wantRollback = ctx.rollback === true;
  const wantDrill = ctx.rollbackDrill === true;
  const enabled = enabledVar === 'true';
  const live = String(dryRun) === 'false';

  let rollback = wantRollback && enabled && live && ROLLBACK_ORIGINS.includes(origin);
  if (wantRollback && !rollback) {
    const why = [!enabled && 'ROLLBACK_ENABLED není true', !live && 'dry-run', !ROLLBACK_ORIGINS.includes(origin) && `origin=${origin}`].filter(Boolean);
    notes.push(`context.rollback=true ignorováno (${why.join(', ')}) — žádný snímek, žádný rollback`);
  }

  // Zkouška: jen v bezpečném tvaru, jinak se běh vůbec nespustí (úmyslně shozený smoke bez rollbacku = jen červený běh).
  if (wantDrill) {
    if (!rollback) errors.push('rollbackDrill=true vyžaduje funkční rollback (context.rollback=true, ROLLBACK_ENABLED=true, dry_run=false, origin=window|hotfix)');
    if (origin !== 'hotfix') errors.push('rollbackDrill=true jen s origin=hotfix (okno posílá prázdné only)');
    if (!/^[A-Za-z0-9_]+$/.test(only)) errors.push('rollbackDrill=true vyžaduje přesně jednu funkci v only');
  }
  if (errors.length) rollback = false;
  const drill = wantDrill && errors.length === 0;
  if (drill) notes.push(`ZKOUŠKA ROLLBACKU: ${only} se nasadí, smoke se úmyslně shodí a job Rollback vrátí provoz na revizi ze snímku`);
  return { rollback, drill, errors, notes };
}
