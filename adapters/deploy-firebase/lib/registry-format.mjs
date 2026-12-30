// Ported from <upstream> scripts/deploy/lib/registry-format.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Deterministic writer for the function registry, 1 record = 1 line. Functions are sorted by name, fields have a fixed order,
// so two PRs adding different functions change different lines (no whole-file conflict). Pure functions, no files.
// Generalised: formatters are keyed by a kind ('registry' | 'build-sa'), not by a project-specific file path.

export const REGISTRY_FIELD_ORDER = ['name', 'module', 'codebase', 'targetCodebase', 'class', 'classReason',
  'trigger', 'jobControl', 'jobControlReason', 'secrets', 'secretsReachable', 'secretsOvergrantReason', 'extraInputs'];

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Record fields in a fixed order; unknown fields are NOT dropped, they follow the known ones alphabetically. */
function orderFields(f) {
  const known = REGISTRY_FIELD_ORDER.filter((k) => f[k] !== undefined);
  const extra = Object.keys(f).filter((k) => !REGISTRY_FIELD_ORDER.includes(k)).sort(byName);
  return Object.fromEntries([...known, ...extra].map((k) => [k, f[k]]));
}

/** Object with an array `key` whose items are one per line; other keys keep their order, `key` goes last. */
function serializeOneLinePerItem(obj, key, items) {
  const head = Object.keys(obj).filter((k) => k !== key).map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(obj[k])}`);
  const body = items.length === 0 ? '[]' : `[\n${items.map((it) => `    ${JSON.stringify(it)}`).join(',\n')}\n  ]`;
  return `{\n${[...head, `  ${JSON.stringify(key)}: ${body}`].join(',\n')}\n}\n`;
}

/** Registry -> text. A duplicate name is an error (the formatter must never silently merge two records). */
export function formatRegistry(reg) {
  if (!reg || !Array.isArray(reg.functions)) throw new Error('functions registry: the functions array is missing');
  const names = reg.functions.map((f) => f?.name);
  if (names.some((n) => typeof n !== 'string' || !n)) throw new Error('functions registry: record without a name');
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new Error(`functions registry: function ${dup} is in the registry twice`);
  const functions = [...reg.functions].sort((a, b) => byName(a.name, b.name)).map(orderFields);
  return serializeOneLinePerItem(reg, 'functions', functions);
}

/** A list of function names (e.g. the build-account migration list) -> text: names alphabetically, one per line. */
export function formatBuildSa(doc) {
  if (!doc || !Array.isArray(doc.functions)) throw new Error('name list: the functions array is missing');
  const dup = doc.functions.find((n, i) => doc.functions.indexOf(n) !== i);
  if (dup) throw new Error(`name list: function ${dup} is in the list twice`);
  return serializeOneLinePerItem(doc, 'functions', [...doc.functions].sort(byName));
}

export const FORMATTERS = { registry: formatRegistry, 'build-sa': formatBuildSa };

/** File text -> { ok, formatted, reason }. Invalid JSON is ok:false with a reason. */
export function checkFormatted(kind, text) {
  const fmt = FORMATTERS[kind];
  if (!fmt) return { ok: false, formatted: null, reason: `${kind}: unknown kind` };
  let json;
  try { json = JSON.parse(text); } catch (e) { return { ok: false, formatted: null, reason: `${kind}: invalid JSON (${e.message})` }; }
  let formatted;
  try { formatted = fmt(json); } catch (e) { return { ok: false, formatted: null, reason: e.message }; }
  return formatted === text ? { ok: true, formatted, reason: '' } : { ok: false, formatted, reason: `${kind}: not in the 1 record = 1 line format - rewrite it with the formatter` };
}

/**
 * Three-way merge of the registries per record (key = function name for the registry, the name itself for a list).
 * For PRs that get a whole-file conflict after a reformat: result = base branch + the PR's changes against the merge base.
 * The same record changed DIFFERENTLY on both sides is a conflict (returned in `conflicts`, nothing is guessed).
 * @returns {{ merged: object, conflicts: string[] }}
 */
export function mergeRecords(base, ours, theirs, { kind = 'registry' } = {}) {
  const keyed = (doc) => new Map((doc?.functions ?? []).map((f) => (kind === 'registry' ? [f.name, JSON.stringify(orderFields(f))] : [f, f])));
  const [b, o, t] = [keyed(base), keyed(ours), keyed(theirs)];
  const names = [...new Set([...b.keys(), ...o.keys(), ...t.keys()])].sort(byName);
  const out = [];
  const conflicts = [];
  for (const n of names) {
    const [vb, vo, vt] = [b.get(n), o.get(n), t.get(n)];
    let v;
    if (vo === vt) v = vo;
    else if (vo === vb) v = vt;
    else if (vt === vb) v = vo;
    else { conflicts.push(n); v = vt; }
    if (v !== undefined) out.push(kind === 'registry' ? JSON.parse(v) : v);
  }
  for (const k of Object.keys({ ...ours, ...theirs })) {
    if (k === 'functions') continue;
    const [hb, ho, ht] = [base?.[k], ours?.[k], theirs?.[k]].map((x) => JSON.stringify(x));
    if (ho !== ht && ho !== hb && ht !== hb) conflicts.push(`(header) ${k}`);
  }
  const head = Object.fromEntries(Object.keys({ ...ours, ...theirs }).filter((k) => k !== 'functions').map((k) => {
    const [hb, ho] = [JSON.stringify(base?.[k]), JSON.stringify(ours?.[k])];
    return [k, ho !== hb && ours?.[k] !== undefined ? ours[k] : (theirs?.[k] ?? ours[k])];
  }));
  return { merged: { ...head, functions: out }, conflicts };
}
