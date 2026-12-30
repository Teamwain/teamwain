// Ported from <upstream> scripts/release/lib/manual-actions.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — "by hand" items of the window plan (`name (reason)` from `windowPlan().manual`) → 🟡 lines.
// Same GROUPING and one-action-per-line rule as upstream (admin / new function / first move / other), but the classification follows the reasons THIS adapter produces
// (`serverDeployBlocker`, `buildAccountReason`, lib/server-blocker.mjs): upstream matched Czech texts and account names of one project, which the generalised adapter never emits
// (port fix: with the upstream regexes every item would have fallen into "other"). The approval commands of one project's chat bot (`/schvaluji …`) are not part of teamwain:
// the lines name the action in words; the channel that carries the approval is the approve adapter's business.
import { NEW_FUNCTION_REASON } from './server-blocker.mjs';

const FN_NAME = /^[\w.-]{1,80}$/;
const nameOf = (item) => { const n = String(item ?? '').split(' (')[0].trim(); return FN_NAME.test(n) ? n : '?'; };
const nameList = (ns) => (ns.length > 3 ? `${ns.slice(0, 3).join(', ')} a ${ns.length - 3} dalších` : ns.join(', '));

/** Group of a "by hand" item by the reason text of `serverDeployBlocker` (anything unknown = `other`: never silently dropped, never guessed). */
export function manualGroup(item) {
  const t = String(item ?? '');
  if (t.includes('first move of the runtime account')) return 'shell';
  if (t.includes(NEW_FUNCTION_REASON)) return 'newFn';
  if (t.includes('(wide rights)') || t.includes('dedicated admin path')) return 'admin';
  return 'other';
}

/**
 * "By hand" items → 🟡 lines, one action each. Never "from a laptop" (the deployer has no laptop): the action is the dedicated path or by hand.
 *  - wide-rights account → the dedicated admin path (an approval, not the window),
 *  - a new function (build account outside the list) → the new-function path (one approval for the batch),
 *  - the first move of a runtime account → a one-off step of the owner,
 *  - anything else → "cannot be deployed from the server → by hand".
 */
export function manualActions(items) {
  const groups = { admin: [], newFn: [], shell: [], other: [] };
  for (const item of items ?? []) groups[manualGroup(item)].push(nameOf(item));
  const out = [];
  if (groups.admin.length) out.push(`🟡 Funkce s širokými právy (${groups.admin.length}): ${nameList(groups.admin)} — nasazují se jen vyhrazenou admin cestou po schválení → schvalte`);
  if (groups.newFn.length) out.push(`🟡 ${groups.newFn.length === 1 ? 'Nová funkce' : `Nové funkce (${groups.newFn.length})`} ${nameList(groups.newFn)}: první nasazení jde cestou nových funkcí po schválení → schvalte`);
  if (groups.shell.length) out.push(`🟡 ${nameList(groups.shell)}: první přesun účtu je jednorázový krok vlastníka → napište své AI, ať vás jím provede`);
  if (groups.other.length) out.push(`🟡 ${nameList(groups.other)} nejde nasadit ze serveru → nasaďte to ručně`);
  return out;
}
