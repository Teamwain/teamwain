// Names of the train's GitHub objects (workflows, environment, secrets) as data of the project, not constants of the core.
// Source: `names` section of the release-train data file (`files.releaseTrain`); a missing section = the defaults of the teamwain templates.
// A present but invalid value (empty, not a string, odd characters) makes `trainNames` return `{ ok: false }`: callers fail closed (never fall back to a guess).

/**
 * T94n (#969): template file of a deploy workflow -> key of `names` with the file name it is installed under. The access to the cloud is often bound to the file name of the workflow,
 * so a project that is taken over keeps the name its access knows. `deploy-pages.yml` is not here: it has no cloud access and other workflows start it by its name.
 */
export const DEPLOY_FILE_KEYS = Object.freeze({
  'deploy-functions.yml': 'deployFunctionsWorkflow',
  'deploy-hosting.yml': 'deployHostingWorkflow',
  'deploy-hosting-rollback.yml': 'deployHostingRollbackWorkflow',
  'deploy-rules.yml': 'deployRulesWorkflow',
  'deploy-admin-fn.yml': 'deployAdminFnWorkflow',
  'deploy-prod-read.yml': 'deployProdReadWorkflow',
  'deploy-manual-gate.yml': 'deployManualGateWorkflow',
  'deploy-command.yml': 'deployCommandWorkflow',
  'deploy-new-fn.yml': 'newFnWorkflow', // T2g4b3: older than the others, `.yaml` stays allowed
});
const NEW_DEPLOY_KEYS = Object.values(DEPLOY_FILE_KEYS).filter((k) => k !== 'newFnWorkflow');

export const DEFAULT_TRAIN_NAMES = Object.freeze({
  ...Object.fromEntries(Object.entries(DEPLOY_FILE_KEYS).map(([file, key]) => [key, file])),
  shipWorkflows: 'teamwain-ship-workflows.yml',
  unblockOnPush: 'teamwain-unblock-on-push.yml',
  captainWorkflow: 'teamwain-captain.yml',
  windowWorkflow: 'teamwain-window.yml',
  tapWorkflow: 'teamwain-b-tap.yml',
  // T2g4b3: the new-function deploy (the tap workflow after a tap on the list of new functions; the caller that deploys them is `newFnWorkflow` above).
  newFnTapWorkflow: 'teamwain-newfn-tap.yml',
  environment: 'teamwain-workflows',
  // T2g2a: environment of the notification secrets (captain guard / report; upstream `factory-secrets`); NOT the workflows-token environment above.
  notifyEnvironment: 'factory-secrets',
  secret: 'TEAMWAIN_WORKFLOWS_TOKEN',
  hmacSecret: 'TEAMWAIN_APPROVAL_HMAC_KEY',
  docs: 'docs/release-train.md',
});

// Port fix (review PR #69): environment names go into API paths — no `/` or `..` (defence in depth on top of encodeURIComponent); spaces are valid on GitHub.
const NAME_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._ -]{0,99}$/;
export const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/;
const DEPLOY_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\.yml$/;
const SECRET_RE = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const DOCS_RE = /^(?!\/)(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9._/-]{1,200}$/;
const CHECKS = { ...Object.fromEntries(NEW_DEPLOY_KEYS.map((k) => [k, DEPLOY_FILE_RE])), shipWorkflows: FILE_NAME_RE, unblockOnPush: FILE_NAME_RE, captainWorkflow: FILE_NAME_RE, windowWorkflow: FILE_NAME_RE, tapWorkflow: FILE_NAME_RE, newFnTapWorkflow: FILE_NAME_RE, newFnWorkflow: FILE_NAME_RE, environment: NAME_RE, notifyEnvironment: NAME_RE, secret: SECRET_RE, hmacSecret: SECRET_RE, docs: DOCS_RE };

/**
 * Names for the train, from the release-train data (`cfg.names`). Missing key = default; a present invalid key = `{ ok: false, reason }`.
 * @returns { ok: true, names } | { ok: false, reason }
 */
export function trainNames(cfg) {
  const given = cfg?.names;
  if (given !== undefined && (given === null || typeof given !== 'object' || Array.isArray(given))) return { ok: false, reason: 'names must be an object' };
  const names = { ...DEFAULT_TRAIN_NAMES };
  for (const [key, re] of Object.entries(CHECKS)) {
    if (given && key in given) {
      if (typeof given[key] !== 'string' || !re.test(given[key])) return { ok: false, reason: `names.${key} is invalid` };
      names[key] = given[key];
    }
  }
  const clash = given && NEW_DEPLOY_KEYS.some((k) => k in given) ? deployNameClash(names) : null;
  return clash ? { ok: false, reason: clash } : { ok: true, names };
}

/** Two workflows under one name, or a deploy workflow under the default name of another one (a reference by that name would be ambiguous). Letter case does not make a name different. */
function deployNameClash(names) {
  const low = (k) => names[k].toLowerCase();
  const files = Object.keys(CHECKS).filter((k) => CHECKS[k] === FILE_NAME_RE || CHECKS[k] === DEPLOY_FILE_RE);
  for (const key of Object.values(DEPLOY_FILE_KEYS)) {
    const other = files.find((k) => k !== key && (low(k) === low(key) || DEFAULT_TRAIN_NAMES[k].toLowerCase() === low(key)));
    if (other) return `names.${key} is the name of another workflow (names.${other})`;
  }
  return null;
}

/** The installed name of a workflow named in project data: the default name of a deploy workflow means that workflow wherever it is installed; any other name stays. */
export const installedName = (names, file) => (Object.hasOwn(DEPLOY_FILE_KEYS, file ?? '') ? names?.[DEPLOY_FILE_KEYS[file]] ?? file : file);

/** The deploy workflows installed under another than the default name: `[default, installed]`. */
export const renamedDeployFiles = (names) => Object.keys(DEPLOY_FILE_KEYS).map((f) => [f, installedName(names, f)]).filter(([f, name]) => f !== name);

/** Release-train data whose references (`deploy.workflow`, `hosting[].workflow`) carry the installed names. The shape is not checked here. */
export function withInstalledNames(cfg, names) {
  const at = (x) => (typeof x?.workflow === 'string' ? { ...x, workflow: installedName(names, x.workflow) } : x);
  return { ...cfg, ...(cfg.deploy ? { deploy: at(cfg.deploy) } : {}), ...(Array.isArray(cfg.hosting) ? { hosting: cfg.hosting.map(at) } : {}) };
}

/** Same as `trainNames` but returns the defaults when `cfg` has no `names` and throws on an invalid one (for code that must not run with a guess). */
export function requireTrainNames(cfg) {
  const r = trainNames(cfg);
  if (!r.ok) throw new Error(`release-train: ${r.reason}`);
  return r.names;
}

/** A valid default-branch name (the config schema pattern); anything else = null (callers fail closed). */
export const validBranch = (b) => (typeof b === 'string' && /^(?!-)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._/-]+(?<![./])$/.test(b) ? b : null);

/** Optional names of the `after` step (T2c3b), separate from the required `names` above so a project without them keeps working:
 *  `names.probeWorkflow` (endpoint probe workflow; missing = no probe), `names.afterMergeWorkflows` (workflows dispatched after a merge; missing = the default list).
 *  A present invalid value = `{ ok: false }` (fail closed, never a guess). */
export const DEFAULT_AFTER_MERGE_WORKFLOWS = Object.freeze(['teamwain-master-health.yml']);
export function afterNames(cfg) {
  const given = cfg?.names;
  const tn = trainNames(cfg); // T94n: a deploy workflow listed under its default name is started under the installed one
  if (!tn.ok) return tn;
  const out = { probeWorkflow: null, afterMergeWorkflows: [...DEFAULT_AFTER_MERGE_WORKFLOWS] };
  if (given && 'probeWorkflow' in given) {
    if (typeof given.probeWorkflow !== 'string' || !FILE_NAME_RE.test(given.probeWorkflow)) return { ok: false, reason: 'names.probeWorkflow is invalid' };
    out.probeWorkflow = installedName(tn.names, given.probeWorkflow);
  }
  if (given && 'afterMergeWorkflows' in given) {
    const l = given.afterMergeWorkflows;
    if (!Array.isArray(l) || l.length > 10 || !l.every((w) => typeof w === 'string' && FILE_NAME_RE.test(w))) return { ok: false, reason: 'names.afterMergeWorkflows is invalid' };
    out.afterMergeWorkflows = l.map((w) => installedName(tn.names, w));
  }
  return { ok: true, names: out };
}

/** T2g3b: optional name of the daily summary (`names.evalWorkflow`: a workflow whose runs are counted as "eval runs"; missing = no eval line). A present invalid value = `{ ok: false }` (fail closed). */
export function dayNames(cfg) {
  const given = cfg?.names;
  if (given !== undefined && (given === null || typeof given !== 'object' || Array.isArray(given))) return { ok: false, reason: 'names must be an object' };
  if (given && 'evalWorkflow' in given && (typeof given.evalWorkflow !== 'string' || !FILE_NAME_RE.test(given.evalWorkflow))) return { ok: false, reason: 'names.evalWorkflow is invalid' };
  return { ok: true, names: { evalWorkflow: given?.evalWorkflow ?? null } };
}
