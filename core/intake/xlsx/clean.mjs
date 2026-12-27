// core/intake/xlsx/clean.mjs — every string that comes from the workbook goes through here before it leaves the reader (T73a).
// The text is DATA: no line breaks, no control / invisible / direction characters, no markup, no quote that could close the quoting of the description.
import { LIMITS } from './limits.mjs';

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]+/gu;
const MARKUP = /[`<>|[\]{}*#"„“”«»]/g;

/** A formula or a reference keeps its operators; only what could leave a code block goes. */
const CODE_MARKUP = /[`„“«»]/g;

/** @param {(s: string) => string} [redact] the secret redaction of the caller (core/redact in Node) - applied BEFORE the cut
 * @param {() => void} [tick] the deadline of the read */
export function cleaner(redact = (s) => s, tick = () => {}) {
  return (value, max = LIMITS.textChars, code = false) => {
    tick(); // the redaction of the caller costs time on every value
    const s = redact(String(value ?? '').slice(0, 4000)).replace(INVISIBLE, ' ').replace(code ? CODE_MARKUP : MARKUP, '').replace(/\s+/g, ' ').trim();
    return s.length > max ? `${s.slice(0, max)}…` : s;
  };
}
