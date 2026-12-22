// T14g2 (#348): static "every table has RLS" check over SQL migration text. Pure function: no network, no database.
// It reports places (table names), never row contents or SQL bodies.

/** SQL without `-- line` and block comments, so a comment cannot hide or fake a statement. */
export const stripSql = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');

const ID = '"?([a-z_][a-z0-9_]*)"?';
// `public.items`, `"public"."items"` and plain `items` (default search_path = public in Supabase migrations).
const PUBLIC_TABLE = `(?:"?public"?\\.)?${ID}`;
const ANY_TABLE = `(?:"?([a-z_][a-z0-9_]*)"?\\.)?${ID}`;

/** Names of tables created in schema `public` (other schemas are ignored). */
export function publicTables(sql) {
  const s = stripSql(sql).toLowerCase();
  const tables = [];
  for (const m of s.matchAll(new RegExp(`create\\s+(?:unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?${ANY_TABLE}(?=[\\s(])`, 'g'))) {
    const schema = m[1] ?? 'public';
    if (schema === 'public' && !tables.includes(m[2])) tables.push(m[2]);
  }
  return tables;
}

/**
 * Problems of the form `<table>: <what is wrong>` for every table in `public`
 * that has no enabled row level security (the LAST enable/disable statement wins)
 * or no policy at all.
 */
export function rlsProblems(sql) {
  const s = stripSql(sql).toLowerCase();
  const problems = [];
  for (const t of publicTables(s)) {
    const toggles = [...s.matchAll(new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${PUBLIC_TABLE}\\s+(enable|disable)\\s+row\\s+level\\s+security`, 'g'))].filter((m) => m[1] === t);
    if (toggles.length === 0 || toggles[toggles.length - 1][2] !== 'enable') problems.push(`${t}: row level security is not enabled`);
    const hasPolicy = [...s.matchAll(new RegExp(`create\\s+policy\\s+(?:"[^"]+"|\\S+)\\s+on\\s+${PUBLIC_TABLE}(?=[\\s;])`, 'g'))].some((m) => m[1] === t);
    if (!hasPolicy) problems.push(`${t}: no policy`);
  }
  return problems;
}
