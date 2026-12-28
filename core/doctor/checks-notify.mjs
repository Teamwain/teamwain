// core/doctor/checks-notify.mjs — the `webhook` notify adapter (T5c): offline settings checks. The checks read the RAW adapterOptions, so every problem is reported, not only the first one the adapter would throw.
// Messages carry option keys and variable NAMES only, never a value (a webhook URL is a secret).
import { DEFAULT_FORMAT, DEFAULT_MENTION, DEFAULT_MIN_LEVEL, DEFAULT_URL_ENV, ENV_NAME_RE, FORMATS, MAX_TARGETS, MENTIONS, OPTIONS_KEY } from '#adapters/notify-webhook/lib/constants.mjs';
import { NOTIFY_LEVELS } from '#core/adapters/contract.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** (a) unknown / missing format, level or mention, a urlEnv that is not a variable NAME (a pasted URL), too many targets; (b) the variable is unset here (warn); (c) its value is not an https URL (error, value never printed). */
export function checkNotifyWebhook(facts) {
  const { config, env = {} } = facts;
  const t = trOf(facts);
  if (config?.adapters?.notify !== 'webhook') return [];
  const raw = isObj(config.adapterOptions?.[OPTIONS_KEY]) ? config.adapterOptions[OPTIONS_KEY] : {};
  const k = `adapterOptions.${OPTIONS_KEY}`;
  const out = [];
  let targets = [[k, raw]];
  if (raw.targets !== undefined) {
    if (!Array.isArray(raw.targets) || raw.targets.length < 1 || raw.targets.length > MAX_TARGETS) {
      out.push(error('notify-webhook-targets', t('doctor.notify.targets', { k, max: MAX_TARGETS })));
      targets = [];
    } else targets = raw.targets.map((x, i) => [`${k}.targets[${i}]`, x]);
  }
  for (const [where, t0] of targets) {
    const tg = isObj(t0) ? t0 : {};
    const format = tg.format ?? DEFAULT_FORMAT;
    const urlEnv = tg.urlEnv ?? DEFAULT_URL_ENV;
    if (!FORMATS.includes(format)) out.push(error('notify-webhook-format', t('doctor.notify.format', { where, list: FORMATS.join(' | ') })));
    if (!NOTIFY_LEVELS.includes(tg.minLevel ?? DEFAULT_MIN_LEVEL)) out.push(error('notify-webhook-level', t('doctor.notify.level', { where, list: NOTIFY_LEVELS.join(' | ') })));
    if (!MENTIONS.includes(tg.mention ?? DEFAULT_MENTION)) out.push(error('notify-webhook-mention', t('doctor.notify.mention', { where, list: MENTIONS.join(' | ') })));
    if (typeof urlEnv !== 'string' || !ENV_NAME_RE.test(urlEnv)) {
      out.push(error('notify-webhook-url-env', t('doctor.notify.urlEnv', { where })));
      continue;
    }
    const value = env?.[urlEnv];
    if (!value) { out.push(warn('notify-webhook-env', t('doctor.notify.envUnset', { where, name: urlEnv }))); continue; }
    let u = null;
    try { u = new URL(String(value)); } catch { /* reported below */ }
    if (!u) out.push(error('notify-webhook-url', t('doctor.notify.urlInvalid', { where, name: urlEnv })));
    else if (u.protocol !== 'https:') out.push(error('notify-webhook-https', t('doctor.notify.https', { where, name: urlEnv })));
  }
  return out;
}
