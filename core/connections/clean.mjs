// core/connections/clean.mjs — T100g (#1121): text of a person or of a file made harmless before it is shown in a comment or in an assignment.
import { redactSecrets } from '#core/redact/index.mjs';

/** One line of plain words: no hidden comment, mention, link, markup or new line can come out of it, and no secret. */
export function clean(value, max) {
  const flat = redactSecrets(String(value ?? '')).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/`/g, "'").replace(/</g, '‹').replace(/>/g, '›').replace(/@/g, '＠')
    .replace(/\[/g, '(').replace(/\]/g, ')').replace(/[*_~|\\]/g, ' ').replace(/:\/\//g, ': //').replace(/\bwww\./gi, 'www .').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}
