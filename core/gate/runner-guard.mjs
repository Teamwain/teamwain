// Runner guard: a job that uses a secret must not hard-code a GitHub-hosted runner
// unless it is listed (with a reason) in runner-allow.json.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

export const WORKFLOW_DIRS = ['.github/workflows', 'templates/workflows'];
export const HOSTED_LABEL = /^(ubuntu|windows|macos)-/i;
export const ALLOW_FILE = join(dirname(fileURLToPath(import.meta.url)), 'runner-allow.json');
const EXPRESSION = /\$\{\{([\s\S]*?)\}\}/g;
const GITHUB_TOKEN_REF = /\bsecrets\s*\.\s*GITHUB_TOKEN\b/gi;
const SECRETS_CONTEXT = /\bsecrets\b/i;

function isLiteralHosted(label) {
  return typeof label === 'string' && !label.includes('${{') && HOSTED_LABEL.test(label.trim());
}

function isHosted(runsOn) {
  if (Array.isArray(runsOn)) {
    if (runsOn.some((l) => String(l).toLowerCase() === 'self-hosted')) return false;
    return runsOn.some(isLiteralHosted);
  }
  if (runsOn && typeof runsOn === 'object') {
    return isLiteralHosted(runsOn.labels) || (Array.isArray(runsOn.labels) && isHosted(runsOn.labels));
  }
  return isLiteralHosted(runsOn);
}

// True when a `${{ ... }}` expression in any string value reads the secrets context
// (case-insensitive; also `toJSON(secrets)` and `secrets['X']`), except secrets.GITHUB_TOKEN.
// Plain text outside `${{ }}` (comments, shell) is ignored.
function stringsUseSecrets(node) {
  if (typeof node === 'string') {
    for (const m of node.matchAll(EXPRESSION)) {
      if (SECRETS_CONTEXT.test(m[1].replace(GITHUB_TOKEN_REF, ''))) return true;
    }
    return false;
  }
  if (Array.isArray(node)) return node.some(stringsUseSecrets);
  if (node && typeof node === 'object') return Object.values(node).some(stringsUseSecrets);
  return false;
}

function hasSecrets(def, doc) {
  if (def && typeof def === 'object' && !Array.isArray(def) && def.secrets === 'inherit') return true;
  // Workflow-level env/defaults are inherited by every job.
  return [def, doc.env, doc.defaults].some(stringsUseSecrets);
}

/**
 * Pure: workflow text -> [{ file, job, hosted, usesSecrets }].
 * Known gap: a dynamic `runs-on` (e.g. `${{ matrix.os }}`) counts as not hosted and is skipped;
 * those are governed by configuration (doctor / T69a), not by this guard.
 */
export function scanWorkflow(text, file) {
  const doc = parse(text, { merge: true });
  const jobs = doc && typeof doc === 'object' ? doc.jobs : null;
  if (!jobs || typeof jobs !== 'object') return [];
  return Object.entries(jobs).map(([job, def]) => ({
    file,
    job,
    hosted: !!def && isHosted(def['runs-on']),
    usesSecrets: !!def && hasSecrets(def, doc),
  }));
}

export function loadAllow(path = ALLOW_FILE) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function listWorkflows(root) {
  const out = [];
  for (const dir of WORKFLOW_DIRS) {
    const abs = join(root, dir);
    if (!existsSync(abs)) continue;
    for (const f of readdirSync(abs).sort()) if (/\.ya?ml$/.test(f)) out.push(join(dir, f));
  }
  return out;
}

/** Scan the repo; returns { jobs, violations }. */
export function checkRunners(root, allow = loadAllow()) {
  const jobs = listWorkflows(root).flatMap((f) => scanWorkflow(readFileSync(join(root, f), 'utf8'), f));
  const risky = jobs.filter((j) => j.hosted && j.usesSecrets);
  const allowed = new Set(allow.map((a) => a.job));
  const riskyIds = new Set(risky.map((j) => `${j.file}#${j.job}`));
  const violations = [];
  for (const j of risky) {
    const id = `${j.file}#${j.job}`;
    if (!allowed.has(id)) violations.push({ kind: 'unlisted', job: id });
  }
  for (const id of allowed) {
    if (!riskyIds.has(id)) violations.push({ kind: 'stale', job: id });
  }
  return { jobs, violations };
}

export function formatViolation(v) {
  if (v.kind === 'stale') {
    return `${v.job}: stale entry in core/gate/runner-allow.json (the job is gone or no longer a hosted job with secrets); remove it.`;
  }
  return `${v.job}: job uses secrets on a hard-coded GitHub-hosted runner; use \`\${{ fromJSON(vars.CI_RUNS_ON) }}\` / the runners.* input, or add the job to core/gate/runner-allow.json with a reason.`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const { violations } = checkRunners(root);
  for (const v of violations) console.error(formatViolation(v));
  if (violations.length) process.exit(1);
  console.log(`runner-guard: ok (${relative(root, ALLOW_FILE)})`);
}
