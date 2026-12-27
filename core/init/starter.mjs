// core/init/starter.mjs — T6e: the starter DATA files of a fresh project (templates/starter/*.json). `init` writes them, `files.*` of the config names them,
// the manifest fingerprints them, so a new project has the data the Dispatcher, the queue, the train, the gate and `teamwain setup` read (doctor 0 errors, shadow tick works).
// Only generalisation: the values are safe defaults (risk A only, one session, no deploy); nothing of any real project is in the templates (a test pins it).
// What the user typically changes in each file: STARTER_HINTS (also printed in docs/instalace.md).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { buildContext } from '#core/templates/context.mjs';
import { render } from '#core/templates/render.mjs';
import { readText, stateOf } from './fs-safe.mjs';
import { splitArgv } from './node-project.mjs';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { APPROVED_AI_ADDONS_PATH } from '#core/risk/risk.mjs';
import { BEGINNER_REPO_REF, PR_TESTS_CHECK } from '#core/github/ruleset.mjs';

export const STARTER_DIR = 'starter';
/** `files.<key>` of the config -> template file (in templates/starter/) -> path in the project. The single list of the starter files. */
export const STARTER_FILES = Object.freeze([
  { key: 'dispatch', template: 'dispatch.json', path: 'deploy/dispatch.json' },
  { key: 'workQueue', template: 'work-queue.json', path: 'deploy/work-queue.json' },
  { key: 'releaseTrain', template: 'release-train.json', path: 'deploy/release-train.json' },
  { key: 'risk', template: 'risk.json', path: 'deploy/risk.json' },
  { key: 'gateRisk', template: 'gate-risk.json', path: 'deploy/gate-risk.json' },
  { key: 'prRepair', template: 'pr-repair.json', path: 'deploy/pr-repair.json' },
  { key: 'approvalTiers', template: 'approval-tiers.json', path: 'deploy/approval-tiers.json' },
  { key: 'localChecks', template: 'local-checks.json', path: 'deploy/local-checks.json' },
  { key: 'ruleset', template: 'ruleset.json', path: 'deploy/ruleset.json' },
  { key: 'depsAudit', template: 'deps-audit.json', path: 'deploy/deps-audit.json' },
  // T88e: a path of its own, so a project with its own Semgrep data never gets the starter rules or the check.
  { key: 'semgrep', template: 'semgrep.json', path: 'deploy/semgrep-starter.json' },
  { key: 'approvedAiAddons', template: 'approved-ai-addons.json', path: APPROVED_AI_ADDONS_PATH },
]);

const CODE_RULES_DIR = 'code-rules';
const CODE_RULES_TARGET = '.semgrep';
const hasStarterRules = (config) => config.files?.semgrep === STARTER_FILES.find((f) => f.key === 'semgrep').path;

/** T88e: the security checks of the starter: check name -> `files.<key>` it needs. The profile is decided when they run (`--web-only`). */
const SECURITY_CHECKS = Object.freeze({ 'deps-audit': 'depsAudit', 'semgrep-run': 'semgrep', 'ai-addon-guard': 'approvedAiAddons' });

/**
 * T88e: drops the lines of the security checks a config does not get (installed before, so without the starter data file).
 * Line based on purpose: what remains is byte for byte the older template, so `sync` reports nothing new in such a project.
 */
function withoutUnusedChecks(text, config) {
  const drop = Object.entries(SECURITY_CHECKS).filter(([, key]) => config.files?.[key] !== STARTER_FILES.find((f) => f.key === key).path).map(([name]) => name);
  return text.split('\n').filter((line) => !drop.some((name) => line.includes(`"name": "${name}"`) || line.trimStart().startsWith(`"${name}":`))).join('\n');
}

/** T88e: the rules folder needs a human tap only where the starter rules are installed (own line in the templates); byte for byte the older template elsewhere, as above. */
const withoutRulesPath = (text, config) => (hasStarterRules(config) ? text : text.split('\n').filter((line) => line.trim() !== `"${CODE_RULES_TARGET}/**",`).join('\n'));

/**
 * T88e: an EXISTING project (`planAdoption` in `init`, and the adoption of `setup`) gets none of these checks, exactly like a project `sync` updates:
 * its code and lockfiles are older than the rules, so the first run would be red for something no change introduced. Mutates `config`.
 */
export function withoutSecurityStarter(config) {
  for (const key of Object.values(SECURITY_CHECKS)) delete config.files?.[key];
  delete config.slop?.budgets; // T102: the ceiling of documentation lines is for new projects only, an existing one may be over it on the first day
  return config;
}

/** T88d (#823): a beginner has no captain, so nobody would write the gate stamp and no PR could be merged: the PR tests are the required check. Every other project keeps the template. */
const rulesetText = (text, config) => (config.workflows?.repoRef === BEGINNER_REPO_REF ? text.replace(`"${GATE_CONTEXT}"`, `"${PR_TESTS_CHECK}"`) : text);

/** `files` section the new config gets. */
export const starterFilesSection = () => Object.fromEntries(STARTER_FILES.map((f) => [f.key, f.path]));

/** One sentence per file: what the project typically changes (user-facing text in ONE place, ready to be translated). */
export const STARTER_HINTS = Object.freeze({
  dispatch: 'Routines (names of your sessions) and the Dispatcher limits; usually the routine list once your sessions exist.',
  workQueue: 'Labels, the header of an issue (`prompt-meta`), limits of parallel sessions and the night shift, paths a session may never touch.',
  releaseTrain: 'Merge / deploy windows and the time zone, which paths always need a human tap (`riskB`).',
  risk: 'Paths and accounts that make a pull request risk B (needs a human review); add the security-relevant folders of your project.',
  gateRisk: 'Which folders are code and which are docs, and which checks each area needs.',
  prRepair: 'Names of the repair labels (rarely changed).',
  approvalTiers: 'Which steps need which approval level (A merge after review, B needs a human, C owner only).',
  localChecks: 'The commands of your checks (`npm run check`, `npm run check:full`); change them to what your project really runs.',
  ruleset: 'The checks the default branch requires before a merge (the gate stamp stays).',
  depsAudit: 'The folders whose libraries are checked for known holes (each needs its own `package-lock.json`).',
  semgrep: 'What the code rules of `.semgrep/rules/` scan: the whole project except `scanExclude` (built output, libraries).',
  approvedAiAddons: 'AI add-ons (skills) a person approved: folder, source, exact version and fingerprint; empty in a new project. `teamwain addon check <link>` reads an add-on first and prints its line.',
});

/**
 * The rendered starter files for `config` (the project paths come from `config.files`). Throws on a render problem.
 * @returns {{ path: string, text: string, mode: number, template: string, starter: true }[]}
 */
export function renderStarter(config, { templatesDir, vars = {} }) {
  const { context } = buildContext(config, { vars }); // `render` itself fails on a variable the starter templates use and the context lacks
  return STARTER_FILES.filter((f) => config.files?.[f.key]).map((f) => {
    const name = `${STARTER_DIR}/${f.template}`;
    const rendered = render(readFileSync(join(templatesDir, STARTER_DIR, f.template), 'utf8'), context, name);
    const text = f.key === 'localChecks' || f.key === 'gateRisk' ? withoutUnusedChecks(rendered, config) : f.key === 'risk' || f.key === 'releaseTrain' ? withoutRulesPath(rendered, config) : f.key === 'ruleset' ? rulesetText(rendered, config) : rendered;
    try { JSON.parse(text); } catch (e) { throw new Error(`${name}: the rendered file is not valid JSON (${e.message})`); }
    return { path: config.files[f.key], text: f.key === 'localChecks' ? localChecksText(text, config) : text, mode: 0o644, template: name, starter: true };
  });
}

/**
 * T88e: the starter code rules (`templates/code-rules/` -> `.semgrep/`), copied verbatim; only for a config that names the starter Semgrep data file.
 */
export function renderCodeRules(config, { templatesDir }) {
  if (!hasStarterRules(config)) return [];
  const root = join(templatesDir, CODE_RULES_DIR);
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name)).split('\\').join('/')).sort()
    .map((rel) => ({ path: `${CODE_RULES_TARGET}/${rel}`, text: readFileSync(join(root, rel), 'utf8'), mode: 0o644, template: `${CODE_RULES_DIR}/${rel}`, starter: true }));
}

/** The Dispatcher data `init` plans against: the project's own file when it exists and parses, else the starter one (decides whether the canary workflow is rendered). */
export function dispatchDataFor(root, config, templatesDir) {
  const path = config.files?.dispatch;
  if (!path) return undefined;
  try { if (stateOf(root, path) === 'file') return JSON.parse(readText(root, path)); } catch { return undefined; }
  const f = STARTER_FILES.find((x) => x.key === 'dispatch');
  return JSON.parse(readFileSync(join(templatesDir, STARTER_DIR, f.template), 'utf8'));
}

/** T9e: the checks file runs `commands.check` / `commands.checkFull` of the config (argv, no shell), so a project with its own stack gets ITS commands. The default commands leave the template text untouched. */
function localChecksText(text, config) {
  const data = JSON.parse(text);
  const byName = { check: config.commands?.check, 'check-full': config.commands?.checkFull };
  let changed = false;
  for (const c of data.checks) {
    const argv = byName[c.name] ? splitArgv(byName[c.name]) : c.argv;
    if (JSON.stringify(argv) !== JSON.stringify(c.argv)) { c.argv = argv; changed = true; }
  }
  if (!changed) return text;
  return `${JSON.stringify(data, null, 2).replace(/\[\s+("(?:[^"\\]|\\.)*"(?:,\s+"(?:[^"\\]|\\.)*")*)\s+\]/g, (_, items) => `[${items.replace(/,\s+/g, ', ')}]`)}\n`; // argv stays on one line, like the template
}
