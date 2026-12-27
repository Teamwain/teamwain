// T94m (#968): what the Dispatcher would silently ignore in its data (`files.dispatch`): an unknown / misspelled field, an App key written another way, a role map or a registry that cannot be read.
// One source for the start of the Dispatcher (core/config/dispatch.mjs: an exception) and for `teamwain doctor` (an error per problem). A message carries NAMES and an example, never a value of the file.
// Notes are allowed: a key that starts with `$` or `_` is never judged.
import { ROLE_KEYS, rolesProblem } from '#core/dispatch/accounts.mjs';
import { validateFactoryRepos } from '#core/dispatch/factory-repos.mjs';
import { redactSecrets } from '#core/redact/index.mjs';
import { isAbsPath, isPlain, sameData, upgradeDispatch } from './dispatch-legacy.mjs';

const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const IDENTITY_KEYS = ['mode', 'appId', 'installationId', 'keyFileEnv', 'keyFile', 'patFallback'];
const REGISTRY_EXAMPLE = '{"schemaVersion": 1, "defaultRepo": "o/r", "repos": {"o/r": {…}}}';
/** Correct notations shown in the messages (the same in every language). */
export const EXAMPLES = Object.freeze({
  identity: '"identity": {"mode": "app", "appId": 1, "installationId": 2, "keyFileEnv": "APP_KEY_FILE"}',
  roles: '"roles": {"reviewerB": {"account": "my-account"}}',
  roleMap: '"adapterOptions": {"sessions-claude-routines": {"routines": {"recenzent-a": "ROUTINE_ID_A"}}}',
  registry: `"factoryRepos": ${REGISTRY_EXAMPLE}`,
  registryFile: REGISTRY_EXAMPLE, // the older file holds the registry itself
});

const leaf = (...keys) => Object.fromEntries(keys.map((k) => [k, null]));
/** Fields without a default. `null` = the content is free or judged by its own validator; an object = exactly these keys. */
const OWN_FIELDS = {
  ...leaf('schemaVersion', 'repo', 'models', 'accounts', 'roles', 'factoryRepos'),
  model: leaf('reviewOpusPaths', 'reviewOpusContentPaths', 'reviewOpusPatterns'), // reviewRules (core/approval/review-model.mjs) gets the whole Dispatcher config
  captain: leaf('workflow', 'staleHours'),
  chat: leaf('waitMin', 'minIntervalMin', 'stopApp'),
  revize: leaf('enabled', 'target', 'minIntervalMin', 'maxPerDay', 'hoursFrom', 'hoursTo', 'timezone'),
  label: leaf('humanPatterns', 'modelOnlyPatterns', 'ruleFiles', 'canary'),
  touchesRules: leaf('newModulePattern', 'trainFiles'),
  recenzentB: leaf('codeTtlMin'),
  paths: null, // serverPaths (dispatcher-context.mjs) refuses an unknown key itself
  identity: leaf(...IDENTITY_KEYS),
};
/** Optional fields of the sections that do have defaults (the defaults name only what has a value). */
const EXTRA_FIELDS = {
  adaptive: leaf('underPlanGapPct', 'forecastMarginPct', 'underPlanMinImpl'),
  sign: leaf('notifyEnv'),
  tokenWatch: { ...leaf('usageFile', 'routinesStall'), weekReset: leaf('timezone'), workWeek: leaf('timezone') },
};
/** Maps with names chosen by the project. */
const OPEN = new Set(['models', 'adaptive.tempo', 'stallWatch.limits', 'mergeWatch.allowed', 'flowWatch.limits', 'tokenWatch.unitsPerRun']);
const ROUTINE_FIELDS = leaf('druh', 'model', 'modelReason', 'enabled', 'riziko', 'sharesWith');

const specOf = (value, path) => (isPlain(value) && !OPEN.has(path) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, specOf(v, path ? `${path}.${k}` : k)])) : null);
function mergeSpec(a, b) {
  if (!isPlain(a) || !isPlain(b)) return a ?? b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? mergeSpec(out[k], v) : v;
  return out;
}

/** Every field the data may carry, as a tree (`null` = free content); `routine` = the fields of one entry of `routines`. The test dispatch-fields.test.mjs compares it with what the code reads and the docs name. */
export const knownFields = (defaults) => ({ fields: mergeSpec(mergeSpec(specOf(defaults, ''), EXTRA_FIELDS), { ...OWN_FIELDS, routines: null }), routine: ROUTINE_FIELDS });

/** A pasted secret can be a KEY too: only a short plain name that does not look like a credential is ever shown. */
const shown = (k) => (/^[A-Za-z][A-Za-z0-9_-]{0,29}$/.test(k) && redactSecrets(k) === k ? k : '?');
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) row = b.split('').reduce((next, ch, j) => [...next, Math.min(next[j] + 1, row[j + 1] + 1, row[j] + (a[i - 1] === ch ? 0 : 1))], [i]);
  return row[b.length];
}
const plainName = (s) => s.toLowerCase().replace(/[-_]/g, '');
const similar = (key, known) => known.map((k) => [distance(plainName(key), plainName(k)), k]).filter(([d, k]) => d <= 2 && d < k.length / 2).sort((x, y) => x[0] - y[0])[0]?.[1];

function unknownFields(value, spec, path, out) {
  if (!isPlain(value) || !isPlain(spec)) return;
  for (const [k, v] of Object.entries(value)) {
    if (/^[$_]/.test(k)) continue;
    const field = path ? `${path}.${shown(k)}` : shown(k);
    if (Object.hasOwn(spec, k)) { unknownFields(v, spec[k], field, out); continue; }
    const near = similar(k, Object.keys(spec));
    if (path === 'identity') out.push({ code: 'identityField', vars: { field, example: EXAMPLES.identity } });
    else out.push(near ? { code: 'similar', vars: { field, near } } : { code: 'unknown', vars: { field } });
  }
}

function identityProblems(id) {
  if (id === undefined) return [];
  const bad = (field) => ({ code: 'identity', vars: { field, example: EXAMPLES.identity } });
  if (!isPlain(id)) return [bad('identity')];
  const out = [];
  const isId = (v) => Number.isSafeInteger(v) && v > 0;
  if (id.patFallback !== undefined && typeof id.patFallback !== 'boolean') out.push(bad('identity.patFallback'));
  if (id.mode === 'pat') return out;
  if (id.mode === undefined && !['appId', 'installationId', 'keyFileEnv', 'keyFile'].some((k) => id[k] !== undefined)) return out;
  if (id.mode !== 'app') return [...out, bad('identity.mode')];
  for (const k of ['appId', 'installationId']) if (!isId(id[k])) out.push(bad(`identity.${k}`));
  if (id.keyFileEnv !== undefined && id.keyFile !== undefined) out.push({ code: 'twoKeys', vars: { example: EXAMPLES.identity } });
  else if (id.keyFile !== undefined ? !isAbsPath(id.keyFile) : !(typeof id.keyFileEnv === 'string' && ENV_NAME_RE.test(id.keyFileEnv))) out.push(bad(id.keyFile !== undefined ? 'identity.keyFile' : 'identity.keyFileEnv'));
  return out;
}

function roleProblems(data) {
  if (rolesProblem(data.roles, data.accounts) === null) return [];
  // role -> NAME of a variable (or a key of `routines`) is the map of the sessions adapter; it lives in teamwain.config.json
  const isMap = isPlain(data.roles) && Object.keys(data.roles).some((k) => !ROLE_KEYS.includes(k) && Object.hasOwn(data.routines ?? {}, k));
  return [isMap ? { code: 'roleMap', vars: { example: EXAMPLES.roleMap } } : { code: 'roles', vars: { example: EXAMPLES.roles } }];
}

function registryProblems(raw, data, registry) {
  const file = raw.factoryRepos === undefined ? registry?.path : undefined; // the registry comes from the older file: the message names that file
  const bad = (field, unknownKey) => [{ code: unknownKey === undefined ? 'registry' : 'registryField', vars: { field: redactSecrets(unknownKey === undefined ? field : `${field}.${shown(unknownKey)}`).slice(0, 120), example: file ? EXAMPLES.registryFile : EXAMPLES.registry }, file }];
  if (registry?.notJson) return [{ code: 'registryJson', vars: { file: registry.path }, file: registry.path }];
  if (registry?.error) return bad(registry.error);
  if (raw.factoryRepos !== undefined && registry && !sameData(raw.factoryRepos, registry.data)) return [{ code: 'twoRegistries', vars: { file: registry.path } }];
  if (registry && !isPlain(registry.data)) return bad(registry.path);
  if (data.factoryRepos === undefined) return [];
  try { validateFactoryRepos(data.factoryRepos); return []; } catch (e) { return bad(e?.field ?? 'factoryRepos', e?.unknownKey); }
}

/** GitHub does not tell `OWNER/NAME` from `owner/name`. */
const sameRepo = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/**
 * Every problem of the Dispatcher data (empty = nothing is ignored). Pure.
 * @param {{ raw: any, registry?: object|null }} source `readDispatchSource` of core/config/index.mjs
 * @param {{ defaults: object, repo?: string }} o `defaults` = DISPATCH_DEFAULTS (their keys are the known fields), `repo` = project.repo
 * @returns {{ code: string, vars: object, file?: string }[]} the text = the catalog key `dispatch.data.<code>`; `file` = where the problem is, when it is not the Dispatcher data itself
 */
export function dispatchProblems({ raw, registry = null }, { defaults, repo }) {
  if (!isPlain(raw)) return [{ code: 'notObject', vars: {} }];
  const { data } = upgradeDispatch(raw, registry);
  const { fields: spec, routine } = knownFields(defaults);
  const out = [...identityProblems(data.identity)];
  unknownFields(raw, spec, '', out);
  if (isPlain(raw.routines)) for (const [k, r] of Object.entries(raw.routines)) unknownFields(r, routine, `routines.${shown(k)}`, out);
  if (raw.repo !== undefined && !sameRepo(raw.repo, repo)) out.push({ code: 'repo', vars: {} });
  return [...out, ...roleProblems(data), ...registryProblems(raw, data, registry)];
}

/** The text of a problem. `tr` = a translator of core/i18n. */
export const problemText = (p, tr) => tr(`dispatch.data.${p.code}`, p.vars);
