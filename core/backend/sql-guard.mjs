// T14g4 (#383): static guard over SQL migration text + the task `backend-plan` (job `plan` of templates/workflows/backend-migrate.yml).
// Pure core: no network, no database. A finding names the PLACE (file, line) and the KIND, never the SQL text, so a run summary cannot leak data.
// Destructive statements are refused unless the migration carries the explicit marker `-- teamwain:allow-destructive <reason>` on the line of the statement
// or the line right above it; the reason is shown to the approver of the environment, the marker never disables any other check.
import { lstatSync, readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setOutputs } from '#core/github/cli.mjs';
import { rlsProblems } from './rls-check.mjs';

export const ALLOW_MARKER = 'teamwain:allow-destructive';
export const DEFAULT_MIGRATIONS_DIR = 'supabase/migrations';
const MAX_FILE_BYTES = 2 * 1024 * 1024; // a bigger file is not read: fail closed instead of a slow regex over an unknown blob
const MAX_REASON = 200;

/**
 * Splits SQL into a MASKED copy (same length and line breaks; comments, string literals and quoted identifiers replaced by spaces, so text inside them can neither hide nor fake a statement)
 * and the `-- line` comments with their line number (the only place a marker is read from; a block comment or a string never counts).
 */
export function maskSql(sql) {
  const out = sql.split('');
  const comments = [];
  let line = 1;
  let i = 0;
  const blank = (from, to) => { for (let k = from; k < to; k += 1) if (out[k] !== '\n') out[k] = ' '; };
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '\n') { line += 1; i += 1; continue; }
    if (c === '-' && next === '-') {
      let j = i; while (j < sql.length && sql[j] !== '\n') j += 1;
      comments.push({ line, text: sql.slice(i + 2, j) });
      blank(i, j); i = j; continue;
    }
    if (c === '/' && next === '*') { // block comments nest in PostgreSQL
      let depth = 1; let j = i + 2;
      while (j < sql.length && depth > 0) {
        if (sql[j] === '/' && sql[j + 1] === '*') { depth += 1; j += 2; } else if (sql[j] === '*' && sql[j + 1] === '/') { depth -= 1; j += 2; } else j += 1;
      }
      for (let k = i; k < j; k += 1) if (sql[k] === '\n') line += 1;
      blank(i, j); i = j; continue;
    }
    if (c === "'" || c === '"') {
      const backslash = c === "'" && /[eE]/.test(sql[i - 1] ?? '') && !/[A-Za-z0-9_]/.test(sql[i - 2] ?? ''); // E'...' strings escape with a backslash
      let j = i + 1;
      while (j < sql.length) {
        if (backslash && sql[j] === '\\') { j += 2; continue; }
        if (sql[j] === c) { if (sql[j + 1] === c) { j += 2; continue; } break; }
        j += 1;
      }
      const end = Math.min(j + 1, sql.length);
      for (let k = i; k < end; k += 1) if (sql[k] === '\n') line += 1;
      blank(i, end); i = end; continue;
    }
    i += 1;
  }
  return { masked: out.join(''), comments };
}

const lineOf = (text, offset) => { let n = 1; for (let k = 0; k < offset; k += 1) if (text[k] === '\n') n += 1; return n; };

/** [kind, regex] of the destructive patterns; run per statement over the masked, lower-cased text. `delete from` is special (needs a real WHERE). */
const PATTERNS = Object.freeze([
  ['drop-table', /\bdrop\s+table\b/],
  ['drop-schema', /\bdrop\s+schema\b/],
  ['truncate', /\btruncate\b(?!\s*\()/],
  ['disable-rls', /\bdisable\s+row\s+level\s+security\b/],
  ['drop-column', /\balter\b[^;]*?\bdrop\s+column\b/],
  ['alter-drop', /\balter\b[^;]*?\bdrop\b/], // the COLUMN keyword is optional in PostgreSQL, and `drop constraint` / `drop default` are listed by the issue too
]);
const DELETE_FROM = /\bdelete\s+from\b/;
// a WHERE that selects everything is no WHERE: `where true`, `where 1 = 1`, optionally followed by returning
const WHERE_ALL = /\bwhere\s+(?:true|1\s*=\s*1)\s*(?:returning\b[\s\S]*)?$/;

/** The kinds a statement (masked, lower-case) matches; `alter … drop` reports `drop-column` OR `alter-drop`, never both. */
function kindsOf(stmt) {
  const kinds = [];
  for (const [kind, re] of PATTERNS) {
    if (kind === 'alter-drop' && kinds.includes('drop-column')) continue;
    if (re.test(stmt)) kinds.push(kind);
  }
  const del = DELETE_FROM.exec(stmt);
  if (del) {
    const rest = stmt.slice(del.index);
    if (!/\bwhere\b/.test(rest) || WHERE_ALL.test(rest.trim())) kinds.push('delete-without-where');
  }
  return kinds;
}

/** Splits the masked text at `;` -> `[{ text, offset }]` (empty statements dropped). */
function statements(masked) {
  const out = [];
  let start = 0;
  for (let i = 0; i <= masked.length; i += 1) {
    if (i === masked.length || masked[i] === ';') {
      const text = masked.slice(start, i);
      if (text.trim()) out.push({ text, offset: start + (text.length - text.trimStart().length) });
      start = i + 1;
    }
  }
  return out;
}

/** The reason of a valid marker on line `line` or the one above it, or `null`. A marker without a reason is no marker. */
function markerFor(comments, from, to) {
  for (const c of comments) {
    if (c.line < from || c.line > to) continue;
    const at = c.text.indexOf(ALLOW_MARKER);
    if (at < 0) continue;
    const reason = c.text.slice(at + ALLOW_MARKER.length).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (reason) return reason.slice(0, MAX_REASON);
  }
  return null;
}

/**
 * Destructive statements of one migration.
 * @param {string} sql
 * @returns {{ kind: string, line: number, allowed: boolean, reason: string }[]} `reason` = the text after the marker ('' when not allowed). Never the SQL itself.
 */
export function destructiveFindings(sql) {
  const { masked, comments } = maskSql(String(sql));
  const lower = masked.toLowerCase();
  const out = [];
  for (const st of statements(lower)) {
    const startLine = lineOf(lower, st.offset);
    for (const kind of kindsOf(st.text)) {
      const reason = markerFor(comments, startLine - 1, startLine);
      out.push({ kind, line: startLine, allowed: reason !== null, reason: reason ?? '' });
    }
  }
  return out;
}

/**
 * The plan of a migrations folder: every `*.sql` (regular files only, name order = the order the CLI applies them).
 * @returns {{ files: string[], skipped: string[], findings: {file:string,kind:string,line:number,allowed:boolean,reason:string}[], rls: string[], unreadable: string[] }}
 */
export function planMigrations(dir, { readdir = readdirSync, stat = lstatSync, read = readFileSync } = {}) {
  const names = readdir(dir).filter((n) => n.endsWith('.sql')).sort();
  const plan = { files: [], skipped: [], findings: [], rls: [], unreadable: [] };
  const texts = [];
  for (const name of names) {
    const path = join(dir, name);
    const s = stat(path);
    if (!s.isFile()) { plan.skipped.push(name); continue; } // a symlink or folder named *.sql is never followed
    if (s.size > MAX_FILE_BYTES) { plan.unreadable.push(name); continue; }
    const text = read(path, 'utf8');
    plan.files.push(name);
    texts.push(text);
    for (const f of destructiveFindings(text)) plan.findings.push({ file: name, ...f });
  }
  plan.rls = rlsProblems(texts.join('\n;\n')); // one schema over all files: a table created in one migration may get its RLS in a later one
  return plan;
}

/** True when the plan blocks the push (no files, an unread file, a destructive statement without the marker, a table without RLS / policy). */
export const planBlocks = (p) => p.files.length === 0 || p.unreadable.length > 0 || p.rls.length > 0 || p.findings.some((f) => !f.allowed);

const cell = (s) => String(s).replace(/[|\r\n`]/g, ' ');
/** Markdown for the run summary (what the approver reads); English, no SQL text. */
export function planSummary(p) {
  const blocked = planBlocks(p);
  const lines = [`## Database migration plan - ${blocked ? 'BLOCKED' : 'ready for approval'}`, '', `Migrations checked: ${p.files.length}`];
  if (p.files.length === 0) lines.push('', '- No `.sql` migration found: nothing to push.');
  for (const n of p.unreadable) lines.push('', `- BLOCKED \`${cell(n)}\`: too large to check.`);
  for (const n of p.skipped) lines.push('', `- Skipped \`${cell(n)}\`: not a regular file.`);
  const stop = p.findings.filter((f) => !f.allowed);
  const ok = p.findings.filter((f) => f.allowed);
  if (stop.length) lines.push('', '### Destructive SQL without approval marker (blocks)', ...stop.map((f) => `- \`${cell(f.file)}\` line ${f.line}: ${f.kind}`), '', `Add \`-- ${ALLOW_MARKER} <reason>\` above the statement only if the loss of data is intended.`);
  if (ok.length) lines.push('', '### Destructive SQL ALLOWED by the author - the approver decides', ...ok.map((f) => `- \`${cell(f.file)}\` line ${f.line}: ${f.kind} - reason: ${cell(f.reason)}`));
  if (p.rls.length) lines.push('', '### Row level security problems (block)', ...p.rls.map((x) => `- ${cell(x)}`));
  if (!blocked && !ok.length) lines.push('', 'No destructive statement found.');
  return `${lines.join('\n')}\n`;
}

/** The task `backend-plan --dir=<folder>`: exit 0 = nothing blocks, 1 = blocked, 2 = bad input. Output `ok=true|false`. */
export function main(argv = process.argv.slice(2), { env = process.env, plan = planMigrations, out = console.log, err = console.error, output = setOutputs, summary = (t) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, t); } } = {}) {
  let dir = DEFAULT_MIGRATIONS_DIR;
  for (const a of argv) {
    if (a.startsWith('--dir=')) dir = a.slice('--dir='.length);
    else { err(`backend-plan: unexpected argument ${JSON.stringify(String(a).slice(0, 40))}`); return 2; }
  }
  if (!/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(dir) || dir.includes('..') || dir.startsWith('/')) { err('backend-plan: --dir must be a relative folder of the project'); return 2; }
  let result;
  try { result = plan(join(env.GITHUB_WORKSPACE || env.TEAMWAIN_PROJECT_ROOT || process.cwd(), dir)); } catch (e) { err(`backend-plan: the migrations cannot be read: ${String(e?.code ?? e?.message ?? e).split('\n')[0].slice(0, 120)}`); output({ ok: 'false' }); return 1; }
  const text = planSummary(result);
  summary(text);
  out(text);
  const blocked = planBlocks(result);
  output({ ok: String(!blocked) });
  return blocked ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
