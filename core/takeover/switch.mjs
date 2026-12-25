// core/takeover/switch.mjs — T94l (#967): may one part of a taken-over project be switched over to Teamwain, and what has to be switched off for it. PURE. Nothing in the files changes: the automation of the project
// is switched off on GitHub and ours by the variable of the part (without one, on GitHub too), so the way back needs no new change and no gate.
import { PART_SWITCHES, TAKEOVER_PARTS, isTakenOver, partIsOn } from '#core/config/takeover.mjs';
import { NEVER_TWICE } from './switch-find.mjs';

/** Names of the workflows `switch` switched off: `back` switches on these, never one the person had switched off before. */
export const recordOf = (part) => `TEAMWAIN_${part.toUpperCase()}_BEFORE`;
export const isOn = (value) => String(value ?? '').trim().toLowerCase() === 'true';
export const isActive = (state) => state === 'active';
const FILE = /^[^/\\\p{Cc}]+\.ya?ml$/u;
export const recordText = (files) => JSON.stringify([...new Set(files)].sort());
/** Names in the record; null = somebody wrote something else there, so nobody may act as if it was empty. */
export function recorded(value) {
  if (value === null || value === undefined || value === '') return [];
  try { const list = JSON.parse(value); return Array.isArray(list) && list.every((f) => typeof f === 'string' && FILE.test(f)) ? list : null; } catch { return null; }
}

/** Parts of the comparison (`takeover compare`) that must be ready. The other parts have none: a person has to say that they know it. */
export const COMPARED = Object.freeze({ checks: ['checks'], merge: ['checks', 'approval', 'merge'] });
/** Does Teamwain do this part now? */
export const isLive = ({ part, found, now }) => (PART_SWITCHES[part] ? isOn(now.variables[PART_SWITCHES[part]]) : true) && found.ours.some((f) => isActive(now.states.get(f)));

/** What stands in the way before anything is read from GitHub. */
export function localProblems({ part, config, manifest, found, blockers }) {
  const say = (code, items = []) => ({ code, items });
  if (!isTakenOver(config)) return [say('notTakenOver')];
  if (!partIsOn(config, part)) return [say('partOff')];
  if (!found.ours.length) return [say('notInstalled')];
  const guarded = NEVER_TWICE.includes(part);
  const open = part === 'deploy' && (config.adapters?.deploy ?? 'none') === 'none' && config.mobile?.release?.enabled !== true;
  return [
    ...(found.replaced.length ? [say('replaced', found.replaced)] : []),
    ...(found.loose.length ? [say('noOwnSwitch', found.loose)] : []),
    ...(part === 'merge' && !partIsOn(config, 'checks') ? [say('checksFirst')] : []),
    ...(open ? [say('deployOpen')] : []),
    ...(guarded && blockers.length ? [say('approvals', blockers)] : []),
    ...(manifest?.takenOver ? [] : [say('syncFirst')]),
  ];
}

/**
 * @param {{ part: string, found: ReturnType<typeof import('./switch-find.mjs').findAutomation>, now: { states: Map<string, string>, variables: Record<string, string | null>, stale: string[] }, old?: string[], keep?: string[] }} o
 *   `old` = workflows the person says do this part today, `keep` = files the person says do not (or that deploy something else)
 * @returns {{ problems: { code: string, items: string[] }[], off: string[], watch: string[] }} `off` = workflows of the project to switch off, `watch` = these and the ones switched off already (by an interrupted run, by a person): their runs have to finish too
 */
export function switchPlan({ part, found, now, old = [], keep = [] }) {
  const problems = [];
  const stop = (code, items) => { if (items.length) problems.push({ code, items }); };
  const running = found.own.filter((o) => isActive(now.states.get(o.file)));
  const doesIt = (o) => o.parts.includes(part);
  const known = [...found.own.map((o) => o.file), ...found.scripts];
  stop('noSuchFile', [...old.filter((f) => !found.own.some((o) => o.file === f)), ...keep.filter((f) => !known.includes(f))]);
  stop('both', old.filter((f) => keep.includes(f)));
  stop('stale', now.stale);
  const before = recorded(now.variables[recordOf(part)]);
  if (before === null) problems.push({ code: 'record', items: [recordOf(part)] });
  const detected = running.filter((o) => doesIt(o) && !keep.includes(o.file));
  stop('alsoDoes', detected.filter((o) => o.parts.length > 1 && !old.includes(o.file)).map((o) => o.file));
  if (NEVER_TWICE.includes(part)) {
    if (part === 'merge') stop('two', running.filter((o) => doesIt(o) && keep.includes(o.file)).map((o) => o.file)); // two may deploy two different things, but there is one main branch
    stop('unsure', [...running.filter((o) => !o.sure && !old.includes(o.file) && !keep.includes(o.file)).map((o) => o.file), ...found.scripts.filter((f) => !keep.includes(f))]);
  }
  if (part === 'merge') stop('checksOff', found.checks.filter((f) => !isActive(now.states.get(f)))); // merging relies on their result
  if (part === 'deploy' && !isOn(now.variables[PART_SWITCHES.merge])) problems.push({ code: 'mergeFirst', items: [] });
  const off = running.filter((o) => detected.includes(o) || old.includes(o.file)).map((o) => o.file);
  const idle = found.own.filter((o) => !isActive(now.states.get(o.file)) && now.states.has(o.file) && (doesIt(o) || old.includes(o.file))).map((o) => o.file);
  return { problems, off, watch: [...new Set([...off, ...idle, ...(before ?? []).filter((f) => now.states.has(f))])] };
}

/** Workflows to switch on again: the recorded ones and the ones the person names. */
export const backFiles = ({ part, now, old = [] }) => [...new Set([...recorded(now.variables[recordOf(part)]) ?? [], ...old])];
export const isPart = (part) => TAKEOVER_PARTS.includes(part);
