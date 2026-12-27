// Ported from <upstream> scripts/deploy/lib/secrets-used.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Which secret keys a function ACTUALLY READS - static analysis over the closure of imports. It differs from the DECLARATION
// (`secrets: [...]` of the built endpoint): the declaration must be a subset of what the function reads (checkRegistry).
//
// A file "reads key K" when (comments stripped) it contains `K.value()` / `K.name` (a `defineSecret` object), `process.env.K` /
// `process.env['K']`, or the string `'K'` (covers dynamic reads such as `process.env[account.tokenEnv]` where key names live in config).
// The analysis errs on the side of "reads more": underestimating would leave a function without a key it needs (a production failure),
// overestimating only binds an extra key. `secrets.ts` is not read - it only defines the keys.
// Blind spot: a key name that lives in a database (not in source) is invisible; whoever wires such a reader to a new function binds
// the key by hand and verifies it is in reach.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { insideRoot } from './safe-path.mjs';
import { transitiveFiles, walkSources } from './graph.mjs';

/**
 * Key names: `defineSecret('...')` in `secrets.ts` AND strings in `secrets: ['...']` anywhere in the source (the second form exists:
 * a function may bind a key `secrets.ts` does not know). A codebase need not have `secrets.ts`.
 */
export function secretNames(srcDir) {
  const names = new Set();
  const secretsFile = join(srcDir, 'secrets.ts');
  // POUCENI(#1259) upstream: a symlink / a target outside the source would bring a foreign file into the analysis - fail closed.
  // lstat (not existsSync): a dangling symlink would otherwise silently look "missing".
  let st = null;
  try { st = lstatSync(secretsFile); } catch { /* missing */ }
  if (st && (st.isSymbolicLink() || !insideRoot(realpathSync(srcDir), secretsFile))) throw new Error('secrets.ts is a symlink / outside the source - refused');
  const src = st ? readFileSync(secretsFile, 'utf8') : '';
  for (const m of src.matchAll(/defineSecret\(\s*['"]([A-Z0-9_]+)['"]\s*\)/g)) names.add(m[1]);
  for (const file of walkSources(srcDir)) {
    const text = stripComments(readFileSync(file, 'utf8'));
    for (const m of text.matchAll(/secrets\s*:\s*\[([^\]]*)\]/g)) {
      for (const s of m[1].matchAll(/['"]([A-Z0-9_]+)['"]/g)) names.add(s[1]);
    }
  }
  return [...names].sort();
}

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');

/** Keys read by one source text. Pure - testable on synthetic data. */
export function secretsReadBy(text, names) {
  const src = stripComments(text);
  const out = [];
  for (const k of names) {
    const re = new RegExp(
      `\\b${k}\\.(?:value\\(\\)|name\\b)|process\\.env\\.${k}\\b|process\\.env\\[\\s*['"\`]${k}['"\`]\\s*\\]|['"\`]${k}['"\`]`,
    );
    if (re.test(src)) out.push(k);
  }
  return out;
}

/**
 * Files that only DEFINE keys (`defineSecret`) - they are not read. A frozen copy of functions has its own `frozen/secrets.ts`;
 * if it were read, every frozen function would "read" all keys (the names in `defineSecret('...')` are strings).
 */
export const SECRETS_DEFINITION_FILES = ['secrets.ts', 'frozen/secrets.ts'];

/** `{ function: [keys] }` over the closure of imports of the file that exports it, plus the index.ts "core" (see fingerprint.mjs). */
export function secretsUsedByFunction({ srcDir, exports, forward, extraFiles = [] }) {
  const names = secretNames(srcDir);
  const definitionFiles = new Set(SECRETS_DEFINITION_FILES.map((f) => join(srcDir, f)));
  const perFile = new Map();
  const readBy = (file) => {
    if (!perFile.has(file)) {
      perFile.set(file, definitionFiles.has(file)
        ? []
        : secretsReadBy(readFileSync(file, 'utf8'), names));
    }
    return perFile.get(file);
  };
  const out = {};
  for (const [fn, file] of exports) {
    const used = new Set();
    for (const f of [...transitiveFiles(file, forward), ...extraFiles]) for (const k of readBy(f)) used.add(k);
    out[fn] = [...used].sort();
  }
  return out;
}
