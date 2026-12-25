// build-codemagic: starts and watches a Codemagic build through its REST API (T5e, #169). NEW behaviour approved by Filip (exception to rule 6),
// NOT-WIRED(#488): not started by the train / window yet.
// Contract (core/adapters/contract.mjs, BUILD_*): `start({ ref, workflow?, labels?, probe? }) → { started, id?, outcome, error? }`, `status({ id, probe? }) → { state, url?, reason?, failedStep?, error? }` (`reason: 'timeout'`; `failedStep: { name, status }` only for failed / canceled). Never throws.
// The token comes ONLY from the environment (name in adapterOptions['build-codemagic'].tokenEnv) and never appears in a result. `probe: true` reads no environment and makes no network call.
import { callApi } from './lib/client.mjs';
import { ID_FIELDS, ID_RE, OPTIONS_KEY, PLACEHOLDER_RE, STATE_BY_STATUS, STATUS_FIELDS, ENV_NAME_RE, DEFAULT_TOKEN_ENV, START_PATH, STATUS_PATH, ACTIONS_PATH, WORKFLOW_ID_RE, TIMEOUT_STATUSES } from './lib/constants.mjs';
import { findFailedStep } from './lib/steps.mjs';
import { parseLabels, parseRef, pickWorkflow, readOptions } from './lib/options.mjs';
import { redactCodemagic } from './lib/redact.mjs';

const pick = (obj, keys) => { for (const k of keys) if (obj && (typeof obj[k] === 'string' || typeof obj[k] === 'number')) return String(obj[k]); return undefined; };
const WEB_URL_RE = /^https:\/\/codemagic\.io\/[^\s"'<>]*$/;

/** Offline checks of the raw options for `teamwain doctor`: every problem is reported (not only the first one `readOptions` would throw); names only, never a value. */
export function diagnose({ config, env = {} } = {}) {
  const o = config?.adapterOptions?.[OPTIONS_KEY];
  const k = `adapterOptions.${OPTIONS_KEY}`;
  const out = [];
  const e = (id, message) => out.push({ level: 'error', id, message });
  if (!o || typeof o !== 'object' || Array.isArray(o)) return [{ level: 'error', id: 'build-options', message: `${k} is missing - the build adapter has no app id and no workflow` }];
  const bad = (v, re) => typeof v !== 'string' || v === '' || PLACEHOLDER_RE.test(v) || !re.test(v);
  if (bad(o.appId, ID_RE)) e('build-app-id', `${k}.appId is empty, still the placeholder written by \`teamwain init\`, or not a valid application id`);
  const named = o.workflows && typeof o.workflows === 'object' && !Array.isArray(o.workflows) ? Object.entries(o.workflows) : [];
  if (o.workflowId === undefined && named.length === 0) e('build-workflow-id', `${k}.workflowId is missing (or list the workflows in ${k}.workflows)`);
  if (o.workflowId !== undefined && bad(o.workflowId, WORKFLOW_ID_RE)) e('build-workflow-id', `${k}.workflowId is empty, still the placeholder written by \`teamwain init\`, or not a valid workflow id`);
  for (const [name, id] of named) if (bad(id, WORKFLOW_ID_RE)) e('build-workflow-id', `${k}.workflows.${String(name).slice(0, 40)} is empty, a placeholder or not a valid workflow id`);
  const tokenEnv = o.tokenEnv ?? DEFAULT_TOKEN_ENV;
  if (typeof tokenEnv !== 'string' || !ENV_NAME_RE.test(tokenEnv)) e('build-token-env', `${k}.tokenEnv is not the NAME of an environment variable (A-Z, 0-9, _) - a token must never be written into the config`);
  else if (!env?.[tokenEnv]) out.push({ level: 'warn', id: 'build-token-missing', message: `the variable ${tokenEnv} is not set in this environment - \`teamwain build\` fails until it is` });
  return out;
}

export function createBuildCodemagic({ config, env, fetchImpl } = {}) {
  const tokenOf = (callCtx) => {
    const ctx = { config: callCtx.config ?? config, env: callCtx.env ?? env ?? process.env };
    let options;
    try { options = readOptions(ctx); } catch (e) { return { error: redactCodemagic(e.message) }; }
    const token = ctx.env?.[options.tokenEnv];
    if (!token) return { error: `missing environment variable: ${options.tokenEnv}` };
    return { options, token: String(token) };
  };
  return {
    kind: 'build',
    name: 'codemagic',
    redact: (s) => redactCodemagic(s),
    diagnose,
    async start({ ref, workflow, labels, probe = false } = {}, callCtx = {}) {
      if (probe) return { started: false, outcome: 'vypnuto', reason: 'probe' };
      const target = parseRef(ref);
      const tags = parseLabels(labels);
      if (target.error || tags.error) return { started: false, outcome: 'chyba', error: target.error ?? tags.error };
      const cfg = tokenOf(callCtx);
      if (cfg.error) return { started: false, outcome: 'chyba', error: cfg.error };
      const wf = pickWorkflow(cfg.options, workflow);
      if (wf.error) return { started: false, outcome: 'chyba', error: wf.error };
      const body = { workflow_id: wf.id, ...target, ...(tags.labels.length ? { labels: tags.labels } : {}) };
      const res = await callApi({ method: 'POST', path: START_PATH(cfg.options.appId), token: cfg.token, body, fetchImpl });
      if (!res.ok) return { started: false, outcome: 'chyba', error: redactCodemagic(res.reason, [cfg.token]) };
      const id = pick(res.json, ID_FIELDS) ?? pick(res.json?.build, ID_FIELDS);
      return { started: true, outcome: 'spusteno', ...(id && ID_RE.test(id) ? { id } : { error: 'build accepted, but the response carries no build id (UNVERIFIED response shape)' }) };
    },
    async status({ id, probe = false } = {}, callCtx = {}) {
      if (probe) return { state: 'unknown' };
      if (typeof id !== 'string' || !ID_RE.test(id)) return { state: 'unknown', error: 'id must be a build id (letters, digits, - _)' };
      const cfg = tokenOf(callCtx);
      if (cfg.error) return { state: 'unknown', error: cfg.error };
      const res = await callApi({ method: 'GET', path: STATUS_PATH(id), token: cfg.token, fetchImpl });
      if (!res.ok) return { state: 'unknown', error: redactCodemagic(res.reason, [cfg.token]) };
      const raw = pick(res.json, STATUS_FIELDS) ?? pick(res.json?.build, STATUS_FIELDS);
      const url = pick(res.json, ['url', 'webUrl']) ?? pick(res.json?.build, ['url', 'webUrl']);
      const status = String(raw ?? '').toLowerCase();
      const state = STATE_BY_STATUS[status] ?? 'unknown';
      const out = { state, ...(url && WEB_URL_RE.test(url) ? { url } : {}), ...(TIMEOUT_STATUSES.includes(status) ? { reason: 'timeout' } : {}) };
      // Only a build that ended badly is asked for its steps: no extra call while queued / building (read-only, one attempt, never throws).
      if (state === 'failed' || state === 'canceled') {
        const act = await callApi({ method: 'GET', path: ACTIONS_PATH(id), token: cfg.token, fetchImpl });
        const failedStep = act.ok ? findFailedStep(act.json) : undefined;
        if (failedStep) out.failedStep = { name: redactCodemagic(failedStep.name, [cfg.token]), status: failedStep.status };
      }
      return out;
    },
  };
}

export default createBuildCodemagic();
/** Loader hook (core/adapters/load.mjs): the adapter bound to the project config (adapterOptions['build-codemagic']). */
export const create = (config) => createBuildCodemagic({ config });
