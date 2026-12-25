// core/takeover/workspaces.mjs — T94b (#903): which folders belong to a workspace (npm / yarn / bun `workspaces`, `pnpm-workspace.yaml`). PURE.
// The patterns are text of a stranger: they are read and matched without a regular expression built from them, so no input can make the matching run for minutes.

/** Bounds on the patterns. A longer one, or one with more stars, is not used. */
const MAX_PATTERNS = 200;
const MAX_LENGTH = 100;
const MAX_STARS = 4;

const objectOf = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const starGroups = (p) => (p.match(/\*+/g) ?? []).length;

/** One YAML scalar without its quotes and comment; '' when it is not a plain one. */
function scalar(raw) {
  const s = raw.trim();
  if (s.startsWith('"') || s.startsWith("'")) { const end = s.indexOf(s[0], 1); return end > 0 ? s.slice(1, end).trim() : ''; }
  const comment = s.indexOf('#');
  return (comment < 0 ? s : s.slice(0, comment)).trim();
}

/** The list under `packages:`: a block list, or `[a, b]` on one line. */
function pnpmPatterns(yaml) {
  const list = [];
  let inside = false;
  for (const line of yaml.split(/\r?\n/)) {
    if (/^packages\s*:/.test(line)) {
      const rest = line.slice(line.indexOf(':') + 1).trim();
      const end = rest.startsWith('[') ? rest.indexOf(']') : -1;
      if (end > 0) list.push(...rest.slice(1, end).split(',', MAX_PATTERNS).map(scalar));
      inside = end < 0;
      continue;
    }
    if (!inside) continue;
    const text = line.trim();
    if (text.startsWith('-') && !text.startsWith('--')) list.push(scalar(text.slice(1)));
    else if (/^[^\s#]/.test(line)) inside = false;
  }
  return list;
}

/** Workspace patterns of a folder: `workspaces` of its package.json and the text of its `pnpm-workspace.yaml`. */
export function workspacePatterns(pkg, yaml) {
  const own = Array.isArray(pkg?.workspaces) ? pkg.workspaces : objectOf(pkg?.workspaces).packages;
  return [...(Array.isArray(own) ? own : []), ...pnpmPatterns(yaml ?? '')]
    .filter((p) => typeof p === 'string' && p !== '' && p.length <= MAX_LENGTH && starGroups(p) <= MAX_STARS).slice(0, MAX_PATTERNS);
}

/** `*` = any characters, `?` = one, inside one folder name. Returns only to the last star, so the work is at most pattern x name. */
function nameMatches(glob, name) {
  let g = 0;
  let star = -1;
  let mark = 0;
  for (let n = 0; n < name.length;) {
    if (glob[g] === '*') { star = g; mark = n; g += 1; } else if (g < glob.length && (glob[g] === '?' || glob[g] === name[n])) { g += 1; n += 1; } else if (star >= 0) { g = star + 1; mark += 1; n = mark; } else return false;
  }
  while (glob[g] === '*') g += 1;
  return g === glob.length;
}

/** `**` = any number of folders; at the end at least one. */
function pathMatches(globs, names, i = 0, j = 0) {
  if (i === globs.length) return j === names.length;
  if (globs[i] !== '**') return j < names.length && nameMatches(globs[i], names[j]) && pathMatches(globs, names, i + 1, j + 1);
  if (i === globs.length - 1) return j < names.length;
  for (let k = j; k <= names.length; k += 1) if (pathMatches(globs, names, i + 1, k)) return true;
  return false;
}

/** @param {string[]} patterns @returns {(rel: string) => boolean} is the folder (relative to the workspace root) a member? */
export function workspaceMatcher(patterns) {
  const rules = patterns.map((p) => ({ not: p.startsWith('!'), globs: p.replace(/^!/, '').replace(/^\.\//, '').replace(/\/$/, '').split('/') }));
  return (rel) => {
    const names = rel.split('/');
    return rules.some((r) => !r.not && pathMatches(r.globs, names)) && !rules.some((r) => r.not && pathMatches(r.globs, names));
  };
}
