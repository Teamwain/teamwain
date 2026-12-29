// core/templates/context.mjs — builds the render context from teamwain.config.json, the project's data files and its template variables.
// Pure: nothing is read from disk here (the caller loads the files; `teamwain init` / `sync` do it, core/init). Required variables without a value are reported all at once.
import { trainNames } from '#core/train/names.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { isSafeGlob } from '#core/risk/risk.mjs';
import { FIREBASE_ONLY, LOCALIZED_DEFAULTS, STARTER_TOKENS, VARIABLES, nest } from './variables.mjs';

const STR = (v) => typeof v === 'string' && v !== '';
const pick = (obj, key) => (obj && typeof obj === 'object' ? obj[key] : undefined);

/** One JS string in single quotes. The literal stands inside `node -e "…"` of an instruction, so every character that a shell or the quotes could read is written as `\uXXXX`. */
const jsString = (s) => `'${s.replace(/[^\w./@-]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}'`;
/** Text for a script inside `node -e "…"` (see jsString). */
export const textJs = (text) => jsString(String(text));
const EVERY_FILE = '**';
/** Ordinary characters of a path plus `*` and `?`. Anything else (quotes, `{a,b}`, `[ab]`, `!x`) would be compared literally and could silently match nothing. */
const PLAIN_GLOB = /^[\p{L}\p{N}_.@+*?/-]+$/u;
/**
 * Hook paths (`.husky/** scripts/hooks/*.sh`) as a JS array literal of globs for `globToRegExp` (core/merge/conflict-allowlist.mjs). Every entry also covers the folder itself and everything
 * under it. Fail closed: an entry we cannot compare becomes `**`, so every change touches the hooks (= risk B).
 */
export const hookGlobsJs = (paths) => {
  const globs = String(paths).split(/[\s,]+/).filter(Boolean).flatMap((entry) => {
    if (!PLAIN_GLOB.test(entry) || !isSafeGlob(entry)) return [EVERY_FILE];
    const path = entry.replace(/\/(?:\*\*)?$/, '');
    return [path, `${path}/**`];
  });
  return `[${[...new Set(globs)].map(jsString).join(',')}]`;
};

/**
 * @param {object} config validated teamwain.config.json (defaults applied)
 * @param {{ vars?: object, releaseTrain?: object, prRepair?: object }} [inputs] `vars` = flat `{ 'docs.routines': '…' }` or nested object of the project's template variables
 * @returns {{ context: object, missing: string[] }} `missing` = required variables without a value (empty = complete)
 */
export function buildContext(config, { vars = {}, releaseTrain, prRepair } = {}) {
  const flatVars = flatten(vars);
  const flat = {};
  const missing = [];
  const language = pickLanguage({ config }); // T7r: language-dependent defaults + the protocol tokens below
  const files = config?.files ?? {};
  const fb = config?.adapters?.deploy === 'firebase' ? (config?.adapterOptions?.['deploy-firebase'] ?? {}) : null;
  const names = trainNames(releaseTrain);
  const prLabels = prRepair?.labels ?? {};
  const trainLabels = releaseTrain?.labels ?? {};
  const given = {
    repo: config?.project?.repo, defaultBranch: config?.project?.defaultBranch, timezone: config?.project?.timezone,
    owner: config?.trust?.actors?.[0], trustedSites: config?.trust?.sites?.map((s) => `\`${s}\``).join(', '),
    'labels.ready': trainLabels.ready, 'labels.blocked': trainLabels.blocked,
    'labels.needsRebase': prLabels.needsRebase, 'labels.needsHuman': prLabels.needsHuman, 'labels.needsChat': prLabels.needsChat,
    'labels.opravar1': prLabels.opravarAttempts?.[0], 'labels.opravar2': prLabels.opravarAttempts?.[1],
    'labels.dorovnani1': prLabels.dorovnaniAttempts?.[0], 'labels.dorovnani2': prLabels.dorovnaniAttempts?.[1],
    'names.shipWorkflows': names.ok ? names.names.shipWorkflows : undefined, 'names.environment': names.ok ? names.names.environment : undefined,
    approveChannel: config?.adapters?.approve,
    teamwainBin: STR(flatVars.teamwainDir) ? `node ${flatVars.teamwainDir}/bin/teamwain.mjs` : undefined, // one source for the CLI path (bin/teamwain.mjs)
    dataPaths: ['teamwain.config.json', ...Object.values(files).filter(STR)].join(' '),
    hooksGlobsJs: hookGlobsJs(flatVars.hooksPaths ?? '.husky/**'), hooksPathsJs: textJs(flatVars.hooksPaths ?? '.husky/**'),
    'names.gateJob': config?.names?.gateJob, prSections: config?.prSections,
    'ignore.titleTags': config?.ignore?.titleTags, 'ignore.numbers': config?.ignore?.numbers,
    'firebase.projectId': fb?.projectId, 'firebase.region': fb?.region, 'firebase.discoveryTimeout': fb?.discoveryTimeout,
  };
  for (const key of ['install', 'build', 'check', 'checkFull', 'regenerate']) given[`commands.${key}`] = pick(config?.commands, key);
  for (const key of ['routines', 'routinesBackground', 'workflow', 'security', 'codeIndex', 'gate']) given[`docs.${key}`] = pick(config?.docs, key);
  for (const key of ['workQueue', 'risk', 'releaseTrain', 'prRepair', 'approvalTiers', 'gateRisk', 'runtimeSa', 'publicEndpoints', 'conflictAllowlist', 'selfCheck']) given[`files.${key}`] = pick(files, key);
  for (const v of VARIABLES) {
    if (FIREBASE_ONLY.includes(v.name) && fb === null) continue; // not part of a project without the Firebase adapter
    const value = v.source === 'vars' || v.name in flatVars ? (flatVars[v.name] ?? given[v.name]) : given[v.name];
    const raw = value === undefined || value === null ? v.default : value;
    const final = typeof raw === 'string' ? (LOCALIZED_DEFAULTS[raw]?.[language] ?? raw) : raw; // also the schema default of the config (`commands.regenerate`) is the cs sentinel
    if (final === undefined) { missing.push(v.name); continue; }
    flat[v.name] = String(final);
  }
  // T7p: protocol tokens in the language of the project (`project.language`; an existing config without it = cs). Used by the starter data files.
  for (const [name, id] of Object.entries(STARTER_TOKENS)) flat[name] = emit(id, language);
  return { context: nest(flat), missing };
}

/** `{ a: { b: 'x' } }` or `{ 'a.b': 'x' }` -> `{ 'a.b': 'x' }`. Only scalars; anything else is ignored (the renderer would refuse it anyway). */
export function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else if (['string', 'number', 'boolean'].includes(typeof v)) out[key] = v;
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[key] = v.join(', ');
  }
  return out;
}
