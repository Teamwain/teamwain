// core/takeover/approvals.mjs — T94q (#1008): may a taken-over project let through more than it does today? The steps of the project with their levels against the ones of Teamwain. PURE.
// Doubt is never "the same": a damaged file, an unknown level, a step written twice, a step only one side knows = `unknown`, and `unknown` blocks. The levels of the project come only from the list a person
// wrote (docs/workflows.md has its shape); nothing is guessed from the code of the project.
import { MAX_FILE_BYTES } from '#core/security/secrets.mjs';

/** The weakest first: nobody is asked · a person approves · never by the automation. */
export const LEVELS = Object.freeze(['auto', 'approve', 'never']);
/** The only results that let a part be switched on. Everything else blocks, also a word this file does not know. */
const FINE = Object.freeze(['same', 'stricter']);
const STEP = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FUNCTION = /^[A-Za-z0-9_-]{1,100}$/;
const FILE_KEYS = Object.freeze(['schemaVersion', 'steps', 'frozen', 'note']);
const STEP_KEYS = Object.freeze(['step', 'level', 'note']);

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (o, known) => Object.keys(o).every((k) => known.includes(k));

/** Is a key written twice in one object? `JSON.parse` silently keeps the last one, so `"level": "never", "level": "auto"` would read as `auto`. `text` is valid JSON. */
export function hasRepeatedKey(text) {
  const open = [];
  for (const [, string, colon, mark] of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|([{}[\]])/g)) {
    if (mark === '{' || mark === '[') open.push(new Set());
    else if (mark) open.pop();
    else if (colon) {
      const key = JSON.parse(string);
      if (open.at(-1).has(key)) return true;
      open.at(-1).add(key);
    }
  }
  return false;
}

/** The list a person wrote, from its text: the data, `null` = there is no list, `{ broken: true }` = there is one and it cannot be trusted. */
export function readApprovals(text) {
  if (text === null || text === undefined) return null;
  try {
    if (typeof text !== 'string' || text.length > MAX_FILE_BYTES) return { broken: true };
    const data = JSON.parse(text);
    return !isMap(data) || data.schemaVersion !== 1 || !onlyKeys(data, FILE_KEYS) || hasRepeatedKey(text) ? { broken: true } : data;
  } catch { return { broken: true }; }
}

/** Step -> level, or `null` for a level that cannot be told (an unknown word, a key we do not know, the step written twice). Undefined = the list as a whole cannot be read. */
function levelsOf(side) {
  if (!isMap(side) || side.broken || !Array.isArray(side.steps) || !side.steps.every((s) => isMap(s) && typeof s.step === 'string' && STEP.test(s.step))) return undefined;
  const levels = new Map();
  for (const s of side.steps) levels.set(s.step, !levels.has(s.step) && onlyKeys(s, STEP_KEYS) && LEVELS.includes(s.level) ? s.level : null);
  return levels;
}
const namesOf = (side) => (isMap(side) && !side.broken && Array.isArray(side.frozen) && side.frozen.every((n) => typeof n === 'string' && FUNCTION.test(n)) ? new Set(side.frozen) : undefined);

function resultOf(project, teamwain) {
  if (!project || !teamwain) return 'unknown';
  const diff = LEVELS.indexOf(teamwain) - LEVELS.indexOf(project);
  return diff === 0 ? 'same' : diff > 0 ? 'stricter' : 'looser';
}

/**
 * @param {{ project: object | null, teamwain: object | null }} o both `{ steps: { step, level }[], frozen: string[] }`: `project` of `readApprovals`, `teamwain` of `teamwainApprovals`
 * @returns {{ list: 'ok'|'missing'|'broken', teamwain: 'ok'|'broken', steps: { step: string, project: string|null, teamwain: string|null, result: string, why?: string }[], frozenList: boolean, frozen: { name: string, result: string }[] }}
 *   `result` = `same` | `stricter` (than today) | `looser` | `unknown`; `why` of an unknown one = `notListed` (the project does not say) | `notHere` (Teamwain does not do this step here) | `level` | `teamwainLevel`
 *   `frozenList` = does the project say which functions are locked (an empty list = none)
 */
export function compareApprovals({ project, teamwain }) {
  const today = levelsOf(project);
  const ours = levelsOf(teamwain);
  const why = (step) => (!today?.has(step) ? 'notListed' : ours && !ours.has(step) ? 'notHere' : !today.get(step) ? 'level' : 'teamwainLevel');
  const steps = [...new Set([...(today?.keys() ?? []), ...(ours?.keys() ?? [])])].sort().map((step) => {
    const levels = { project: today?.get(step) ?? null, teamwain: ours?.get(step) ?? null };
    const result = resultOf(levels.project, levels.teamwain);
    return { step, ...levels, result, ...(result === 'unknown' ? { why: why(step) } : {}) };
  });
  const locked = namesOf(project);
  const lockedByUs = namesOf(teamwain);
  return {
    list: project === null || project === undefined ? 'missing' : today ? 'ok' : 'broken', teamwain: ours ? 'ok' : 'broken', steps, frozenList: locked !== undefined,
    frozen: [...(locked ?? [])].sort().map((name) => ({ name, result: !lockedByUs ? 'unknown' : lockedByUs.has(name) ? 'same' : 'looser' })),
  };
}

/**
 * Why merging and deploying must not be switched on (`takeover.parts`: `merge`, `deploy`). Empty = nothing stands in the way. Any single reason blocks both parts.
 * @param {ReturnType<typeof compareApprovals> | null | undefined} comparison
 * @returns {{ code: 'noList'|'brokenList'|'noTeamwain'|'looser'|'unknown'|'noFrozenList'|'frozen'|'frozenUnknown', items: string[] }[]}
 */
export function approvalBlockers(comparison) {
  if (!comparison || comparison.list === 'missing') return [{ code: 'noList', items: [] }];
  const bad = (rows, key) => (looser) => (rows ?? []).filter((r) => !FINE.includes(r.result) && (r.result === 'looser') === looser).map((r) => r[key]);
  const steps = bad(comparison.steps, 'step');
  const frozen = bad(comparison.frozen, 'name');
  const broken = comparison.list !== 'ok';
  const found = [
    ['brokenList', broken], ['noTeamwain', comparison.teamwain !== 'ok' || (!broken && !comparison.steps?.length)],
    ['looser', steps(true)], ['unknown', broken ? [] : steps(false)],
    ['noFrozenList', !broken && comparison.frozenList !== true], ['frozen', frozen(true)], ['frozenUnknown', frozen(false)],
  ];
  return found.filter(([, on]) => (Array.isArray(on) ? on.length : on)).map(([code, on]) => ({ code, items: Array.isArray(on) ? on : [] }));
}
