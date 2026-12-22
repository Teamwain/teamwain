// scripts/release/callers.mjs — T74d (#688, cut of T74 #636): caller templates are frozen inside one major part.
// Users on Dependabot pins only get a moved `@vX.Y.Z` ref, never new content of the caller files (templates/workflows/*.yml, dependabot.yml).
// The pin-normalized fingerprints of the templates are compared with a committed baseline. Pure functions, no network, no git.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprint } from '../../core/init/manifest.mjs';
import { majorPart, majorChanged } from './compat.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TEMPLATES_DIR = join('templates', 'workflows');
export const EXTRA_FILES = [join('templates', 'dependabot.yml')];
/** Files in the templates dir that are not caller workflows. */
const NOT_CALLERS = new Set(['README.md', 'minutes-audit.json']);
export const BASELINE_FILE = join('scripts', 'release', 'callers-baseline.json');

/** `{ "<repo-relative path>": "<pin-normalized fingerprint>" }` of every caller template (sorted). */
export function callerPrints(root = ROOT) {
  const files = readdirSync(join(root, TEMPLATES_DIR)).filter((f) => !NOT_CALLERS.has(f) && /\.ya?ml$/.test(f)).map((f) => join(TEMPLATES_DIR, f));
  for (const f of EXTRA_FILES) if (existsSync(join(root, f))) files.push(f);
  return Object.fromEntries(files.map((f) => f.split('\\').join('/')).sort().map((f) => [f, fingerprint(readFileSync(join(root, f), 'utf8'))]));
}

/** Differences `baseline.callers` -> `head`: `{ changed, added, removed }` (file names). */
export function diffCallers(base, head) {
  const changed = Object.keys(base).filter((k) => k in head && head[k] !== base[k]).sort();
  return { changed, added: Object.keys(head).filter((k) => !(k in base)).sort(), removed: Object.keys(base).filter((k) => !(k in head)).sort() };
}

/**
 * Full check: `{ ok, changed, added, removed, violations, warning }`.
 * (a) version == baseline.version: any difference is red, with the advice to run `--write` (only before the release of that version);
 * (b) same major part, other version: any difference is red (frozen, no `--write` advice); (c) other major part: ok + warning.
 */
export function checkCallers(baseline, head, version) {
  const d = diffCallers(baseline.callers, head);
  const names = [...d.changed.map((f) => [f, 'changed']), ...d.added.map((f) => [f, 'added']), ...d.removed.map((f) => [f, 'removed'])];
  if (majorChanged(baseline.version, version)) {
    return { ok: true, ...d, violations: [], warning: `Version ${baseline.version} -> ${version} changed its major part: regenerate the baseline with "node scripts/release/callers.mjs --write".` };
  }
  const part = majorPart(version);
  const advice = baseline.version === version ? ` Run "node scripts/release/callers.mjs --write" (only before the release of ${version}).` : '';
  const violations = names.map(([f, what]) => `callers are frozen inside ${part}: ${f} ${what} — users on Dependabot pins never get it; move it to the next major part (0.x: minor) or keep the library side compatible (#636).${advice}`);
  return { ok: violations.length === 0, ...d, violations, warning: '' };
}

/** Stable text: one line per file. */
export const formatBaseline = ({ version, callers }) => `{\n  "version": ${JSON.stringify(version)},\n  "callers": {\n${
  Object.keys(callers).sort().map((k) => `    ${JSON.stringify(k)}: ${JSON.stringify(callers[k])}`).join(',\n')}\n  }\n}\n`;

export function main(argv = process.argv.slice(2), root = ROOT) {
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const head = callerPrints(root);
  const file = join(root, BASELINE_FILE);
  if (argv.includes('--write')) {
    writeFileSync(file, formatBaseline({ version, callers: head }));
    console.log(`baseline written: ${BASELINE_FILE} (${Object.keys(head).length} callers, version ${version})`);
    return 0;
  }
  const r = checkCallers(JSON.parse(readFileSync(file, 'utf8')), head, version);
  for (const l of r.violations) console.log(`FROZEN: ${l}`);
  if (r.warning) console.log(`WARNING: ${r.warning}`);
  return r.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
