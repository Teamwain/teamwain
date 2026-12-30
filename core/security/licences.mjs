// core/security/licences.mjs - T206 (#1417): licences of the libraries that go into the app. Only a notice for a person: it never fails a check.
// Pure functions over the TEXT of package-lock.json (no network, no git, no npm); deps-audit.mjs reads the files and prints the result.
// It says WHICH licence a library states, never what the licence allows or forbids.

/** Groups, from the mildest to the strictest (the order decides OR / AND). */
export const GROUPS = Object.freeze(['common', 'conditional', 'unknown']);

/** The ONE list of common licences (SPDX ids). Whatever is not here (or in CONDITIONAL) is `unknown`, never "fine". */
export const COMMON_LICENCES = Object.freeze([
  '0BSD', 'Apache-2.0', 'Artistic-2.0', 'BlueOak-1.0.0', 'BSD-2-Clause', 'BSD-3-Clause', 'BSL-1.0', 'CC-BY-3.0', 'CC-BY-4.0', 'CC0-1.0',
  'ISC', 'MIT', 'MIT-0', 'MPL-2.0', 'Python-2.0', 'Unicode-3.0', 'Unicode-DFS-2016', 'Unlicense', 'Zlib',
]);
/** Additions after `WITH` that are common; another addition makes the whole licence `unknown`. */
export const COMMON_EXCEPTIONS = Object.freeze(['Classpath-exception-2.0', 'GCC-exception-3.1', 'LLVM-exception']);
const CONDITIONAL = /^(?:AGPL|LGPL|GPL)-\d\.\d(?:-only|-or-later)?$/i;
/** A longer expression is `unknown`: the text comes from a stranger and the parser is recursive. */
export const MAX_EXPRESSION_CHARS = 500;
const MAX_SHOWN_CHARS = 100;

const COMMON = new Set(COMMON_LICENCES.map((l) => l.toLowerCase()));
const EXCEPTIONS = new Set(COMMON_EXCEPTIONS.map((l) => l.toLowerCase()));
const UNKNOWN = GROUPS.indexOf('unknown');

function rankOfId(id) {
  const plain = id.replace(/\+$/, '');
  if (COMMON.has(plain.toLowerCase())) return 0;
  return CONDITIONAL.test(plain) ? 1 : UNKNOWN;
}

/** Group of one `license` value. `OR` = the mildest option is enough, `AND` = the strictest part counts (AND binds tighter than OR); anything unreadable = `unknown`. */
export function licenceGroup(license) {
  if (typeof license !== 'string' || license.length > MAX_EXPRESSION_CHARS || /[\u0000-\u001f\u007f]/.test(license)) return 'unknown';
  const tokens = license.match(/[()]|[^\s()]+/g) ?? [];
  let i = 0;
  const atom = () => {
    const token = tokens[i++];
    if (token === '(') {
      const rank = either();
      return tokens[i++] === ')' ? rank : NaN;
    }
    if (token === undefined || token === ')' || /^(?:AND|OR|WITH)$/.test(token)) return NaN;
    const rank = rankOfId(token);
    if (tokens[i] !== 'WITH') return rank;
    i += 1;
    return EXCEPTIONS.has(String(tokens[i++]).toLowerCase()) ? rank : UNKNOWN;
  };
  const chain = (operator, next, pick) => {
    let rank = next();
    while (tokens[i] === operator) { i += 1; rank = pick(rank, next()); }
    return rank;
  };
  const both = () => chain('AND', atom, Math.max);
  const either = () => chain('OR', both, Math.min);
  const rank = either();
  return i === tokens.length ? GROUPS[rank] ?? 'unknown' : 'unknown'; // NaN (a broken expression) has no group
}

const lastName = (path) => path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
const statedLicence = (value) => {
  const text = typeof value === 'object' && value !== null ? value.type : value; // old packages: { type, url }
  return typeof text === 'string' && text.trim() ? text : null;
};

/** A broken entry (`null`) is skipped, so it cannot hide the other libraries of the folder. */
const isEntry = (p) => typeof p === 'object' && p !== null;

/** The old shape (lockfile v1) nests `dependencies` and states no licences. */
function oldShape(dependencies, found = []) {
  for (const [name, p] of Object.entries(dependencies ?? {})) {
    if (!isEntry(p)) continue;
    if (!p.dev) found.push({ name, licence: null });
    oldShape(p.dependencies, found);
  }
  return found;
}

/**
 * Libraries that go into the app (not `dev`, not the project's own linked folders). Throws when the text is not a JSON object.
 * @returns {{ statesLicences: boolean, libraries: { name: string, licence: string|null, group: string }[] }}
 */
export function appLibraries(text) {
  const lock = JSON.parse(text);
  if (!lock || typeof lock !== 'object') throw new Error('package-lock.json is not an object');
  const found = lock.packages
    ? Object.entries(lock.packages).filter(([path, p]) => path.includes('node_modules/') && isEntry(p) && !p.link && !p.dev).map(([path, p]) => ({ name: typeof p.name === 'string' ? p.name : lastName(path), licence: statedLicence(p.license) }))
    : oldShape(lock.dependencies);
  return { statesLicences: Boolean(lock.packages), libraries: found.map((l) => ({ ...l, group: licenceGroup(l.licence) })) };
}

/**
 * Libraries of `text` with a licence that is not common and that the base did not have (`baseText` null = the base has no lockfile, so everything is new).
 * When one of the two files states no licences (old shape), a change of a licence cannot be told: only new names count.
 * @returns {{ name: string, licence: string|null, group: string, change: 'added'|'changed' }[]}
 */
export function newLicences(text, baseText) {
  if (text === baseText) return [];
  const now = appLibraries(text);
  const base = baseText === null ? { statesLicences: true, libraries: [] } : appLibraries(baseText);
  const pair = (l) => JSON.stringify([l.name, l.licence]);
  const names = new Set(base.libraries.map((l) => l.name));
  const seen = new Set(base.libraries.map(pair));
  const comparable = now.statesLicences && base.statesLicences;
  const fresh = [];
  for (const l of now.libraries) {
    if (l.group === 'common' || seen.has(pair(l)) || (!comparable && names.has(l.name))) continue;
    seen.add(pair(l));
    fresh.push({ ...l, change: names.has(l.name) ? 'changed' : 'added' });
  }
  return fresh;
}

/** A name or a licence as one harmless line: it is written by a stranger and goes into a workflow command (`::warning::`, `%0A`) and into markdown. */
export function shown(value) {
  const s = String(value).replace(/\s+/g, ' ').replace(/[^\p{L}\p{N} @/.,:;+()_-]/gu, '').trim();
  return s.length > MAX_SHOWN_CHARS ? `${s.slice(0, MAX_SHOWN_CHARS)}…` : s;
}

/** Python lists of libraries (they state no licences); tool folders such as `.semgrep/` are not the app. */
export const isPythonList = (file) => /(?:^|\/)(?:requirements(?:[^/]*|\/[^/]+)\.(?:txt|in)|pyproject\.toml|poetry\.lock|uv\.lock|Pipfile(?:\.lock)?)$/.test(file) && !/(?:^|\/)\./.test(file);
