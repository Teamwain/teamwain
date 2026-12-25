// core/init/diff.mjs — a small line diff (LCS) for reports; stdlib only. Files are template-sized, so O(n*m) is fine; above the cap only the sizes are shown.
const CAP = 2000;

/** Unified-style diff text of `a` -> `b` (`-` removed, `+` added, 2 lines of context), or a note when too big. */
export function lineDiff(a, b, label = '') {
  const x = a.split('\n'); const y = b.split('\n');
  if (x.length > CAP || y.length > CAP) return `--- ${label} (${x.length} lines) -> (${y.length} lines): too big for a diff\n`;
  const lcs = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const ops = [];
  let i = 0; let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { ops.push([' ', x[i]]); i++; j++; }
    else if (j < y.length && (i === x.length || lcs[i][j + 1] >= lcs[i + 1][j])) ops.push(['+', y[j++]]);
    else ops.push(['-', x[i++]]);
  }
  const keep = new Set();
  ops.forEach(([c], k) => { if (c !== ' ') for (let d = -2; d <= 2; d++) keep.add(k + d); });
  const out = [`--- ${label} (project)`, `+++ ${label} (template)`];
  let gap = false;
  ops.forEach(([c, line], k) => {
    if (!keep.has(k)) { gap = true; return; }
    if (gap) out.push('@@'); gap = false;
    out.push(`${c}${line}`);
  });
  return `${out.join('\n')}\n`;
}
