// core/doctor/yaml-lite.mjs — just enough of a reader for the workflow files teamwain itself writes (2-space indentation, one job per `  <id>:` line).
// NOT a YAML parser: no anchors, no flow mappings for jobs. A workflow that does not look like that yields no jobs, and the checks then say so instead of passing.

/** `[{ id, text }]` — the blocks of the top-level `jobs:` mapping (text without the `<id>:` line). */
export function jobsOf(text) {
  const lines = String(text).split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*(#.*)?$/.test(l));
  if (start < 0) return [];
  const jobs = [];
  let cur = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line) && !/^#/.test(line)) break; // next top-level key
    const m = /^ {2}([A-Za-z_][A-Za-z0-9_-]*):\s*(#.*)?$/.exec(line);
    if (m) { cur = { id: m[1], lines: [] }; jobs.push(cur); continue; }
    if (cur) cur.lines.push(line);
  }
  return jobs.map((j) => ({ id: j.id, text: j.lines.join('\n') }));
}

/** Code part of a job: comment-only lines removed (a comment that says "NO secret here" must not count as a use of one). */
export const withoutComments = (text) => String(text).split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

/** `needs:` of a job as a list (`needs: x` or `needs: [x, y]`; the block form is read too). */
export function needsOf(jobText) {
  const m = /^ {4}needs:\s*(.*)$/m.exec(jobText);
  if (!m) return [];
  const inline = m[1].replace(/#.*$/, '').trim();
  if (inline) return inline.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter(Boolean);
  const out = [];
  const after = jobText.slice(m.index + m[0].length).split('\n').slice(1);
  for (const l of after) { const it = /^ {6}-\s*(\S+)/.exec(l); if (it) out.push(it[1]); else break; }
  return out;
}

/** `uses:` references of a workflow: `[{ uses, owner, repo, path, ref }]` (local `./` actions have no ref and are skipped). */
export function usesRefs(text) {
  const out = [];
  for (const m of withoutComments(text).matchAll(/^\s*(?:-\s*)?uses:\s*['"]?([^\s'"#]+)/gm)) {
    const r = /^([\w.-]+)\/([\w.-]+)(\/[^@\s]*)?@(\S+)$/.exec(m[1]);
    if (r) out.push({ uses: m[1], owner: r[1], repo: r[2], path: (r[3] ?? '').replace(/^\//, ''), ref: r[4] });
  }
  return out;
}

/** Names of `${{ secrets.X }}` used in a text (comments excluded). */
export const secretNames = (text) => [...new Set([...withoutComments(text).matchAll(/\$\{\{\s*secrets\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)].map((m) => m[1]))];
