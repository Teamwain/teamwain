// Tolerant reading of the (UNVERIFIED) JSON the EAS CLI prints. Anything unexpected -> undefined, never a throw; unknown fields are ignored.
import { ID_FIELDS, LIST_KEYS } from './constants.mjs';

/** The CLI may print noise around the JSON: try the whole text, then the span from the first `[` / `{` to the last `]` / `}`. */
export function extractJson(text) {
  const s = String(text ?? '').trim();
  if (!s) return undefined;
  try { return JSON.parse(s); } catch { /* fall through */ }
  for (const [open, close] of [['[', ']'], ['{', '}']]) {
    const a = s.indexOf(open);
    const b = s.lastIndexOf(close);
    if (a !== -1 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* try next */ } }
  }
  return undefined;
}

/** One build object out of an object, an array of builds, or an object that holds such an array. */
export function firstBuild(json) {
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (Array.isArray(json)) return json.find(isObj);
  if (!isObj(json)) return undefined;
  for (const k of LIST_KEYS) if (Array.isArray(json[k])) return json[k].find(isObj);
  return json;
}

export const pickField = (obj, keys) => { for (const k of keys) if (obj && (typeof obj[k] === 'string' || typeof obj[k] === 'number')) return String(obj[k]); return undefined; };
export const buildIdOf = (obj) => pickField(obj, ID_FIELDS);
