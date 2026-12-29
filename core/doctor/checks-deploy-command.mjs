// core/doctor/checks-deploy-command.mjs - the `command` deploy adapter (T5d): offline checks of the RAW adapterOptions (every problem is reported, not only the first one the adapter would throw).
// Messages carry option keys only, never a value of a secret. Pure: `(facts) => Finding[]`. Only the constants of the adapter are imported (like checks-sessions.mjs).
import { COMMAND_ITEM_RE, COMMAND_MAX_ITEMS, ENV_NAME_RE, ENVIRONMENT_RE, FORBIDDEN_ENV_RE, OPTIONS_KEY, SECRET_NAME_RE, SHELL_PROGRAMS } from '#adapters/deploy-command/lib/options.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const active = ({ config }) => config?.adapters?.deploy === 'command';
const optionsOf = (config) => { const o = config.adapterOptions?.[OPTIONS_KEY]; return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; };
const at = (k) => `adapterOptions.${OPTIONS_KEY}.${k}`;
const isPlaceholder = (v) => typeof v === 'string' && /^SET[-_]/.test(v);

/** Problems of one argv (`null` = not configured, no problem). */
function argvProblems(t, key, v) {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v) || v.length < 1 || v.length > COMMAND_MAX_ITEMS || !v.every((x) => typeof x === 'string')) return [t('doctor.dcmd.argvShape', { at: at(key), max: COMMAND_MAX_ITEMS })];
  const out = [];
  if (v.some((x) => !COMMAND_ITEM_RE.test(x))) out.push(t('doctor.dcmd.argvItem', { at: at(key) }));
  if (SHELL_PROGRAMS.has(v[0].split('/').pop().replace(/\.(exe|cmd|bat)$/i, '').toLowerCase())) out.push(t('doctor.dcmd.argvShell', { at: at(key) }));
  if (v.some(isPlaceholder)) out.push(t('doctor.dcmd.argvPlaceholder', { at: at(key) }));
  return out;
}

export function checkDeployCommand(facts) {
  if (!active(facts)) return [];
  const t = trOf(facts);
  const o = optionsOf(facts.config);
  const out = [];
  if (!Array.isArray(o.deployCommand) || o.deployCommand.length === 0) out.push(error('deploy-command-missing', t('doctor.dcmd.missing', { at: at('deployCommand') })));
  for (const k of ['deployCommand', 'buildCommand', 'rollbackCommand']) for (const m of argvProblems(t, k, o[k])) out.push(error('deploy-command-argv', m));
  if (typeof o.environment !== 'string' || o.environment === '') out.push(error('deploy-command-environment', t('doctor.dcmd.environmentEmpty', { at: at('environment') })));
  else if (!ENVIRONMENT_RE.test(o.environment)) out.push(error('deploy-command-environment', t('doctor.dcmd.environmentInvalid', { at: at('environment') })));
  const hasEnvVar = o.tokenEnv !== undefined && o.tokenEnv !== null;
  const hasSecret = o.tokenSecret !== undefined && o.tokenSecret !== null;
  if (hasEnvVar !== hasSecret) out.push(error('deploy-command-token', t('doctor.dcmd.tokenPair', { env: at('tokenEnv'), secret: at('tokenSecret') })));
  if (hasEnvVar && (typeof o.tokenEnv !== 'string' || !ENV_NAME_RE.test(o.tokenEnv) || FORBIDDEN_ENV_RE.test(o.tokenEnv) || isPlaceholder(o.tokenEnv))) out.push(error('deploy-command-token', t('doctor.dcmd.tokenEnvInvalid', { at: at('tokenEnv') })));
  if (hasSecret && (typeof o.tokenSecret !== 'string' || !SECRET_NAME_RE.test(o.tokenSecret) || /^(GITHUB_|GH_)/i.test(o.tokenSecret))) out.push(error('deploy-command-token', t('doctor.dcmd.tokenSecretInvalid', { at: at('tokenSecret') })));
  if (!hasEnvVar && !hasSecret) out.push(warn('deploy-command-token', t('doctor.dcmd.noToken')));
  if (o.smokeUrl !== undefined && o.smokeUrl !== null && o.smokeUrl !== '') {
    let ok = false;
    try { const u = new URL(String(o.smokeUrl)); ok = u.protocol === 'https:' && !u.username && !u.password && !u.hash; } catch { /* not a URL */ }
    if (!ok) out.push(error('deploy-command-smoke', t('doctor.dcmd.smokeInvalid', { at: at('smokeUrl') })));
  } else out.push(warn('deploy-command-smoke', t('doctor.dcmd.smokeUnset', { at: at('smokeUrl') })));
  if (!Array.isArray(o.rollbackCommand) || o.rollbackCommand.length === 0) out.push(warn('deploy-command-rollback', t('doctor.dcmd.rollbackUnset', { at: at('rollbackCommand') })));
  return out;
}
