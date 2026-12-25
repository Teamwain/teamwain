// core/addons/gate.mjs — the ONE place that answers whether an add-on runs (T87a, issue #810). Pure, never throws on a bad `addons` section.
// Config: `"addons": { "<id>": true }`. Anything else (no section, unknown ID, other value, add-on not built yet) = switched off.
// This "a fault only switches the extra off" rule is for add-ons ONLY, never for a safety check (those stay fail closed).
import { ADDONS, PLANNED, findAddon } from './catalog.mjs';

export const RUNS = 'bezi';
export const OFF = 'vypnuto';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `bezi` only for a known, built add-on that the config switches on with `true`. @param {object[]} [addons] the catalog (tests) */
// NOT-WIRED(#782): no add-on is built yet; the first one (T87d / #460) asks here. Doctor already uses addonProblems.
export function addonState(config, id, addons = ADDONS) {
  const addon = findAddon(id, addons);
  if (!addon || addon.state === PLANNED) return OFF;
  const section = config?.addons;
  return isObject(section) && Object.hasOwn(section, id) && section[id] === true ? RUNS : OFF;
}

/**
 * What is wrong with the `addons` section (for doctor): `section` = not an object, `unknown` = no such add-on,
 * `value` = not true/false, `planned` = switched on but not built yet. No section = no problems.
 * @returns {{ kind: 'section'|'unknown'|'value'|'planned', id?: string }[]}
 */
export function addonProblems(config, addons = ADDONS) {
  const section = config?.addons;
  if (section === undefined) return [];
  if (!isObject(section)) return [{ kind: 'section' }];
  const out = [];
  for (const [id, value] of Object.entries(section)) {
    const addon = findAddon(id, addons);
    if (!addon) out.push({ kind: 'unknown', id });
    else if (typeof value !== 'boolean') out.push({ kind: 'value', id });
    else if (value && addon.state === PLANNED) out.push({ kind: 'planned', id });
  }
  return out;
}
