// core/models/current.mjs - T81c (#764): should the scheduled task move to a newer model? PURE except `loadCurrentModels` (reads the one registry of the package, never the network).
// Only a newer version of the SAME class counts; the class itself is never changed. Anything unknown = null ("do nothing"), never an error. Called by `teamwain routines --model-check`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const CURRENT_FILE = join(import.meta.dirname, 'current.json');
/** The only class the person asked to be switched to (`ai.claude.message`); a newer version of any other class is only announced. */
export const WISHED_FAMILY = 'sonnet';
/** `claude-<class>-<major>[-<minor>][-<yyyymmdd>][\[suffix\]]` (a suffix like `[1m]` is not compared); any other shape is unknown. */
const ID_RE = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[a-z0-9]+\])?$/;

export function loadCurrentModels(file = CURRENT_FILE) { return JSON.parse(readFileSync(file, 'utf8')); }

function parseId(id) {
  const m = ID_RE.exec(typeof id === 'string' ? id : '');
  return m && { family: m[1], major: Number(m[2]), minor: Number(m[3] ?? 0) };
}

const dayOf = (at) => { const ms = Date.parse(at ?? ''); return Number.isNaN(ms) ? null : new Date(ms).toISOString().slice(0, 10); };

/**
 * @param {{ current: string, registry: object, told?: { id?: string, at?: string }, now?: Date }} o `current` = model id of the task; `told` = the last notice in the project (id of the version it named, time it was written)
 * @returns {{ action: 'change' | 'tell', id: string, name: string } | null} the newer version and whether the task may switch itself (`change`) or only say so (`tell`); null = do nothing (same, older, unknown, already told about this version, already told something today)
 */
export function newerModel({ current, registry, told = {}, now = new Date() }) {
  const own = parseId(current);
  const target = own && Object.hasOwn(registry?.claude ?? {}, own.family) ? registry.claude[own.family] : null;
  const next = parseId(target?.id);
  if (!next || next.family !== own.family) return null;
  if (next.major < own.major || (next.major === own.major && next.minor <= own.minor)) return null;
  if (told.id === target.id || (told.at && dayOf(told.at) === dayOf(now.toISOString()))) return null;
  return { action: next.family === WISHED_FAMILY ? 'change' : 'tell', id: target.id, name: target.name };
}
