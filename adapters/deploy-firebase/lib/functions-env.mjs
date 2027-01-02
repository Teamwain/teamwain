// Ported from <upstream> scripts/deploy/check-functions-env.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Guard against dotenv files in deployed codebases (library part; the CLI is bin/check-functions-env.mjs). Prints variable NAMES only.
//
// The Firebase CLI uploads every variable of `<source>/.env` and `.env.<project|alias>` as an unencrypted env variable of ALL functions of
// the codebase and (without `functions.ignore`) packs the files into the source archive. A secret belongs to the secret store, not dotenv.
// The check fails when (1) a dotenv file other than the generated one exists in a codebase (names that are also defineSecret() of that
// codebase or in `rotatedKeys` are reported separately), (2) the generated file has any line other than the configured one,
// (3) `functions.ignore` does not exclude .env, .env.*, deploy-debug*, firebase-debug* (or has a `!negation`, which the CLI does not honour).
// Generalisation: the generated file name derives from `projectId`, the allowed line and the rotated key list come from the caller
// (PM defaults removed); the generated line is a required input (fail closed).
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkedLine, dotenvName, readFunctionsConfig } from './dotenv.mjs';
import { realInside } from './options.mjs';

/** Patterns that MUST be in `functions.ignore` literally (minimatch, matchBase). */
export const REQUIRED_IGNORES = Object.freeze(['.env', '.env.*', 'deploy-debug*', 'firebase-debug*']);

/** Variable names in a dotenv text; skips values spanning more lines in quotes. */
export function parseDotenvNames(text) {
  const names = [];
  let openQuote = null;
  for (const line of text.split(/\r?\n/)) {
    if (openQuote) {
      if (line.includes(openQuote)) openQuote = null;
      continue;
    }
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    names.push(m[1]);
    const q = m[2][0];
    if ((q === '"' || q === "'" || q === '`') && !m[2].slice(1).includes(q)) openQuote = q;
  }
  return names;
}

function walkSource(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'vendor') continue;
    const p = join(dir, e.name);
    if (e.isSymbolicLink()) continue; // never follow links out of the tree
    if (e.isDirectory()) walkSource(p, out);
    else if (/\.(ts|js|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Names from `defineSecret('X')` in the source of a codebase (`<dir>/src`). */
export function scanSecrets(srcDir) {
  const secrets = new Set();
  for (const file of walkSource(srcDir)) {
    for (const m of readFileSync(file, 'utf8').matchAll(/defineSecret\(\s*['"`]([A-Za-z0-9_]+)['"`]/g)) secrets.add(m[1]);
  }
  return secrets;
}

/** Check one codebase. `cfg` is an item of `functions[]` of firebase.json; `generated` = `{ name, line }` of the generated dotenv. */
export function checkCodebase({ dir, cfg, generated, rotatedKeys = [] }) {
  const errors = [];
  const label = cfg.codebase ?? 'default';
  const secrets = scanSecrets(join(dir, 'src'));
  const rotated = new Set(rotatedKeys);
  const envFiles = existsSync(dir) ? readdirSync(dir).filter((n) => /^\.env(\..+)?$/.test(n)) : [];
  for (const file of envFiles) {
    const abs = join(dir, file);
    if (lstatSync(abs).isSymbolicLink()) { errors.push(`[${label}] ${file}: a symlink in place of a dotenv file (refused)`); continue; }
    const text = readFileSync(abs, 'utf8');
    const names = parseDotenvNames(text);
    if (file === generated.name) {
      // The generated file: exactly one line `<generated.line>` (line endings and blank lines ignored).
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length !== 1 || lines[0] !== generated.line) {
        errors.push(`[${label}] ${file}: the generated dotenv may contain only the line ${generated.line} (names found: ${names.join(', ') || '(none)'})`);
      }
      continue;
    }
    const flagged = names.filter((n) => secrets.has(n) || rotated.has(n));
    errors.push(`[${label}] ${file}: no dotenv file may be in the project (ENV-1) - config is in code, keys in the secret store`
      + (flagged.length ? `; ${flagged.join(', ')} is a defineSecret()/rotated key - it belongs to the secret store` : ''));
  }
  const ignore = cfg.ignore || [];
  for (const p of ignore) {
    if (typeof p === 'string' && p.startsWith('!')) errors.push(`[${label}] firebase.json functions.ignore: negation "${p}" does not work in the Firebase CLI (it drops everything else)`);
  }
  for (const req of REQUIRED_IGNORES) {
    if (!ignore.includes(req)) errors.push(`[${label}] firebase.json functions.ignore: "${req}" is missing - the file would be uploaded into the source archive and the image`);
  }
  return { errors, envFiles, secrets: [...secrets].sort() };
}

/** All (or one) codebases of firebase.json in `root`. Missing `projectId` / `line` = error (fail closed). */
export function checkRepo({ root, codebase, projectId, line, rotatedKeys = [] }) {
  const generated = { name: dotenvName(projectId), line: checkedLine(line) };
  if (!Array.isArray(rotatedKeys) || !rotatedKeys.every((k) => typeof k === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(k))) throw new Error('rotatedKeys: a list of variable names');
  const errors = [];
  const files = [];
  let matched = 0;
  for (const cfg of readFunctionsConfig(root)) {
    if (codebase && (cfg.codebase ?? 'default') !== codebase) continue;
    matched++;
    const rel = cfg.source || 'functions';
    const r = checkCodebase({ dir: realInside(root, rel, `firebase.json functions source "${rel}"`), cfg, generated, rotatedKeys });
    errors.push(...r.errors);
    files.push(...r.envFiles.map((f) => `${cfg.codebase ?? 'default'}/${f}`));
  }
  if (codebase && !matched) errors.push(`codebase "${codebase}" is not in firebase.json`);
  return { errors, files, checked: matched };
}
