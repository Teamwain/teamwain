// core/doctor/checks-events.mjs — the signed event output for the project's own dashboard (config key `events`, T94c #904): offline settings checks. Only names and keys in the messages, never the secret or the address.
import { DEFAULT_SECRET_ENV, eventsProblem, readEvents } from '#core/events/config.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

/** Notify adapters that do not hand their messages to the output. */
const WITHOUT_EVENTS = ['console', 'webhook'];

export function checkEvents(facts) {
  const { config, env = {} } = facts;
  const events = config ? readEvents({ config }) : null;
  if (!events) return [];
  const t = trOf(facts);
  const out = [];
  const problem = eventsProblem(events);
  if (problem === 'url') out.push(error('events-url', t('doctor.events.url')));
  if (problem === 'headers') out.push(error('events-headers', t('doctor.events.headers')));
  if (events.secretEnv !== DEFAULT_SECRET_ENV) out.push(warn('events-secret-env', t('doctor.events.secretEnv', { name: events.secretEnv, expected: DEFAULT_SECRET_ENV })));
  if (!String(env?.[events.secretEnv] ?? '').trim()) out.push(warn('events-env', t('doctor.events.envUnset', { name: events.secretEnv, secret: config.workflows?.eventHmacSecret })));
  const { approve = 'none', notify = 'console' } = config.adapters ?? {};
  if (approve === 'none') out.push(warn('events-approve', t('doctor.events.noApprove', { approve })));
  if (WITHOUT_EVENTS.includes(notify)) out.push(warn('events-notify', t('doctor.events.noNotify', { notify })));
  return out;
}
