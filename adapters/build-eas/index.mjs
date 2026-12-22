// build-eas: starts and watches an EAS Build through the EAS CLI (T14h3, #349). NEW behaviour (decision docs/rozhodnuti/2026-12-13-mobilni-appky.md § 4),
// NOT-WIRED(#488): not started by the train / window yet.
// Contract (core/adapters/contract.mjs, BUILD_*): `start({ ref, workflow?, labels?, probe? }) → { started, id?, outcome, error? }`, `status({ id, probe? }) → { state, url?, error? }`. Never throws.
// `workflow` = the NAME of an eas.json profile mapped in adapterOptions['build-eas'].profiles. The token comes ONLY from the environment (name in tokenEnv), goes only into the CLI's environment, never into an argument or a result.
// `probe: true` reads no environment and runs no process. JSON output of the CLI is UNVERIFIED (spike T14h2): read tolerantly, an unknown status is `unknown`.
import { t, isLanguage, DEFAULT_LANGUAGE } from '#core/i18n/index.mjs';
import { runEas } from './lib/cli.mjs';
import { DEFAULT_TOKEN_ENV, ENV_NAME_RE, ID_RE, MAX_ERROR_CHARS, OPTIONS_KEY, PLACEHOLDER_RE, PLATFORMS, PROFILE_RE, START_TIMEOUT_MS, STATE_BY_STATUS, STATUS_FIELDS, STATUS_TIMEOUT_MS, URL_FIELDS, WEB_URL_RE, WORKFLOW_NAME_RE } from './lib/constants.mjs';
import { parseLabels, parseRef, pickProfile, readOptions } from './lib/options.mjs';
import { buildIdOf, extractJson, firstBuild, pickField } from './lib/parse.mjs';
import { redactEas } from './lib/redact.mjs';

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Offline checks of the raw options for `teamwain doctor`: every problem is reported (not only the first one `readOptions` would throw); names only, never a value. Texts: locales/<lang>/build-eas.json. */
export function diagnose({ config, env = {} } = {}) {
  const lang = isLanguage(config?.project?.language) ? config.project.language : DEFAULT_LANGUAGE;
  const k = `adapterOptions.${OPTIONS_KEY}`;
  const o = config?.adapterOptions?.[OPTIONS_KEY];
  const out = [];
  const e = (id, key, vars = {}) => out.push({ level: 'error', id, message: t(key, { k, ...vars }, lang) });
  if (!isObj(o)) return [{ level: 'error', id: 'build-options', message: t('build-eas.diagnose.options', { k }, lang) }];
  const bad = (v, re) => typeof v !== 'string' || v === '' || PLACEHOLDER_RE.test(v) || !re.test(v);
  if (bad(o.projectId, ID_RE)) e('build-project-id', 'build-eas.diagnose.projectId');
  const named = isObj(o.profiles) ? Object.entries(o.profiles) : [];
  if (o.profile === undefined && named.length === 0) e('build-profile', 'build-eas.diagnose.profileMissing');
  if (o.profile !== undefined && bad(o.profile, PROFILE_RE)) e('build-profile', 'build-eas.diagnose.profile');
  for (const [name, p] of named) if (!WORKFLOW_NAME_RE.test(name) || bad(p, PROFILE_RE)) e('build-profile', 'build-eas.diagnose.profilesEntry', { name: String(name).slice(0, 40) });
  if (o.platform !== undefined && !PLATFORMS.includes(o.platform)) e('build-platform', 'build-eas.diagnose.platform', { platforms: PLATFORMS.join(', ') });
  const tokenEnv = o.tokenEnv ?? DEFAULT_TOKEN_ENV;
  if (typeof tokenEnv !== 'string' || !ENV_NAME_RE.test(tokenEnv)) e('build-token-env', 'build-eas.diagnose.tokenEnv');
  else if (!env?.[tokenEnv]) out.push({ level: 'warn', id: 'build-token-missing', message: t('build-eas.diagnose.tokenMissing', { name: tokenEnv }, lang) });
  return out;
}

const shortError = (text, token) => redactEas(String(text ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? '', [token]).slice(0, MAX_ERROR_CHARS);
const failure = (res, token) => [res.reason, shortError(res.stderr || res.stdout, token)].filter(Boolean).join(': ');

export function createBuildEas({ config, env, bin } = {}) {
  const tokenOf = (callCtx) => {
    const ctx = { config: callCtx.config ?? config, env: callCtx.env ?? env ?? process.env };
    let options;
    try { options = readOptions(ctx); } catch (e) { return { error: redactEas(e.message) }; }
    const token = ctx.env?.[options.tokenEnv];
    if (!token) return { error: `missing environment variable: ${options.tokenEnv}` };
    return { options, token: String(token), parentEnv: ctx.env };
  };
  return {
    kind: 'build',
    name: 'eas',
    // The contract's redact has no per-call context: it removes the configured token (when the config and the variable are available) plus every generic credential shape.
    redact: (s) => redactEas(s, [tokenOf({}).token]),
    diagnose,
    async start({ ref, workflow, labels, probe = false } = {}, callCtx = {}) {
      if (probe) return { started: false, outcome: 'vypnuto', reason: 'probe' };
      const target = parseRef(ref);
      const tags = parseLabels(labels); // validated, not forwarded: `eas build` has no labels (UNVERIFIED), the contract field stays accepted
      if (target.error || tags.error) return { started: false, outcome: 'chyba', error: target.error ?? tags.error };
      const cfg = tokenOf(callCtx);
      if (cfg.error) return { started: false, outcome: 'chyba', error: cfg.error };
      const prof = pickProfile(cfg.options, workflow);
      if (prof.error) return { started: false, outcome: 'chyba', error: prof.error };
      // One argument per value, a fixed subcommand; the ref only labels the build (the CLI builds the checked-out tree - the caller checks out the ref). `--message` is UNVERIFIED.
      const args = ['build', '--non-interactive', '--no-wait', '--json', '--platform', cfg.options.platform, '--profile', prof.id, '--message', `teamwain: ${target.name}`];
      const res = await runEas({ args, token: cfg.token, tokenEnv: cfg.options.tokenEnv, cwd: callCtx.cwd, timeoutMs: START_TIMEOUT_MS, bin, parentEnv: cfg.parentEnv });
      if (!res.ok) return { started: false, outcome: 'chyba', error: failure(res, cfg.token) };
      const id = buildIdOf(firstBuild(extractJson(res.stdout)));
      return { started: true, outcome: 'spusteno', ...(id && ID_RE.test(id) ? { id } : { error: 'build accepted, but the CLI output carries no build id (UNVERIFIED output shape)' }) };
    },
    async status({ id, probe = false } = {}, callCtx = {}) {
      if (probe) return { state: 'unknown' };
      if (typeof id !== 'string' || !ID_RE.test(id)) return { state: 'unknown', error: 'id must be a build id (letters, digits, - _)' };
      const cfg = tokenOf(callCtx);
      if (cfg.error) return { state: 'unknown', error: cfg.error };
      const res = await runEas({ args: ['build:view', id, '--json'], token: cfg.token, tokenEnv: cfg.options.tokenEnv, cwd: callCtx.cwd, timeoutMs: STATUS_TIMEOUT_MS, bin, parentEnv: cfg.parentEnv });
      if (!res.ok) return { state: 'unknown', error: failure(res, cfg.token) };
      const build = firstBuild(extractJson(res.stdout));
      const url = pickField(build, URL_FIELDS);
      const state = STATE_BY_STATUS[String(pickField(build, STATUS_FIELDS) ?? '').toLowerCase()] ?? 'unknown';
      return { state, ...(url && WEB_URL_RE.test(url) ? { url } : {}) };
    },
  };
}

export default createBuildEas();
/** Loader hook (core/adapters/load.mjs): the adapter bound to the project config (adapterOptions['build-eas']). */
export const create = (config) => createBuildEas({ config });
