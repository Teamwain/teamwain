// core/models/eol.mjs - T40 (#495): which AI models of the project end soon. PURE except `loadModelEol` (reads the one data file of the package, never the network, never a paid call).
// Data = `models-eol.json` (model name -> endsOn, replacement, source), refreshed by the weekly sync / a release. A model that is not listed is simply not reported (unknown = nothing, not an error).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPTIONS_KEY as CODEX_KEY } from '#adapters/sessions-codex/lib/constants.mjs';
import { OPTIONS_KEY as AGENT_KEY } from '#adapters/sessions-agent-cli/lib/constants.mjs';

export const EOL_FILE = join(import.meta.dirname, 'models-eol.json');
/** A model that ends within this many days is a warning; an ended one is an error. */
export const WARN_DAYS = 30;
export const LEVEL = Object.freeze({ expired: 'expired', soon: 'soon' });
const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isPlain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const httpsUrl = (u) => (typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u) ? u : null);

/** Validated table `{ [lowercase model]: { model, endsOn, replacement|null, source|null } }`; a broken file throws (the callers turn it into one finding / warning). */
export function parseModelEol(raw) {
  if (!isPlain(raw) || raw.schemaVersion !== 1 || !isPlain(raw.models)) throw new Error('models-eol.json: expected { schemaVersion: 1, models: {...} }');
  const out = {};
  for (const [name, e] of Object.entries(raw.models)) {
    if (!isPlain(e) || !DATE_RE.test(String(e.endsOn)) || Number.isNaN(Date.parse(`${e.endsOn}T00:00:00Z`))) throw new Error(`models-eol.json: "${name}" needs endsOn as YYYY-MM-DD`);
    out[name.toLowerCase()] = { model: name, endsOn: e.endsOn, replacement: typeof e.replacement === 'string' && e.replacement !== '' ? e.replacement : null, source: httpsUrl(e.source) };
  }
  return out;
}

export function loadModelEol(file = EOL_FILE) { return parseModelEol(JSON.parse(readFileSync(file, 'utf8'))); }

const tierMap = (v, where) => (isPlain(v) ? Object.entries(v).filter(([, m]) => typeof m === 'string' && m !== '').map(([tier, model]) => ({ model, where: `${where}.${tier}` })) : []);

/**
 * Every model name the project configures: the tiers of the Dispatcher data (`files.dispatch` › models) and the tiers of the Codex / agent-cli session adapters.
 * @param {object} config parsed teamwain.config.json  @param {object|null} [dispatch] raw dispatch data (files.dispatch)
 * @returns {{ model: string, where: string }[]}
 */
export function modelsInUse(config, dispatch = null) {
  const out = [];
  if (config?.files?.dispatch) out.push(...tierMap(dispatch?.models, `${config.files.dispatch} › models`));
  for (const key of [CODEX_KEY, AGENT_KEY]) out.push(...tierMap(config?.adapterOptions?.[key]?.models, `teamwain.config.json › adapterOptions.${key}.models`));
  return out;
}

/** Whole UTC calendar days from `now` to `endsOn` (0 = today, negative = in the past). */
export function daysUntil(endsOn, now = new Date()) {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((Date.parse(`${endsOn}T00:00:00Z`) - today) / DAY_MS);
}

/**
 * @param {{ model: string, where: string }[]} used  @param {object} table result of parseModelEol
 * @returns {{ level: 'expired'|'soon', model: string, where: string, endsOn: string, days: number, replacement: string|null, source: string|null }[]} worst first; an unknown or far-away model gives nothing
 */
export function evaluateModelEol(used, table, { now = new Date(), warnDays = WARN_DAYS } = {}) {
  const out = [];
  for (const u of used) {
    const e = table?.[String(u.model).toLowerCase()];
    if (!e) continue;
    const days = daysUntil(e.endsOn, now);
    if (days > warnDays) continue;
    out.push({ level: days <= 0 ? LEVEL.expired : LEVEL.soon, model: u.model, where: u.where, endsOn: e.endsOn, days, replacement: e.replacement, source: e.source });
  }
  return out.sort((a, b) => a.days - b.days);
}
