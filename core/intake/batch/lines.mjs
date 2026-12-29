// core/intake/batch/lines.mjs — the lines of a document under one cap (T100e, #1120). A line keeps its cells parted by tabs; everything invisible goes, so a text cannot hide anything from the person who reads the preview.
import { redactSecrets } from '../../redact/index.mjs';
import { BATCH } from './limits.mjs';

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]+/gu;

/** `add(text)` takes one line of the document, `cut()` = something did not fit. Passwords and keys are covered before anything else sees the line. */
export function collector() {
  const lines = [];
  let chars = 0, over = false;
  return {
    lines,
    add(text) {
      if (over) return;
      const cells = String(text).split('\t').map((c) => c.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim());
      while (cells.length && !cells.at(-1)) cells.pop();
      if (!cells.some(Boolean)) return;
      if (lines.length >= BATCH.docLines || chars > BATCH.docChars) { over = true; return; }
      const line = redactSecrets(cells.join('\t'));
      if (line.length > BATCH.lineChars) for (const part of split(line)) lines.push(part); else lines.push(line);
      chars += line.length;
    },
    cut: () => over,
  };
}

/** A long paragraph in pieces, between two words. */
function split(line) {
  const out = [];
  let rest = line;
  while (rest.length > BATCH.lineChars) {
    const space = rest.lastIndexOf(' ', BATCH.lineChars), at = space > BATCH.lineChars / 2 ? space : BATCH.lineChars;
    out.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  return [...out, rest].filter(Boolean);
}
