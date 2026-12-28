// worker/src/owner-view.mjs — T98g (#1090): what the administration (admin/) learns about this Worker. Only through the entrypoint `OwnerView` of index.mjs, which a Worker of the same account reaches
// by a service binding: no address on the internet leads here, so nobody else learns what is switched on. Only fixed words, booleans, the version, one number and the public address of this Worker (every visitor of the wizard has it) go out; never another value of a setting, a name or a key.
import { REQUIRED_ENV, isStopped } from './app.mjs';
import { relayOn } from './copilot.mjs';
import { appJwt } from './crypto.mjs';
import { deskOn } from './desk.mjs';
import { GitHubError, appInfo } from './github.mjs';
import { json } from './http.mjs';
import { invitesOn } from './invites.mjs';
import { makeLog } from './log.mjs';
import { handoverOn } from './projects.mjs';
import { regOn } from './runner-reg.mjs';
import { schedModeOf } from './sched-jobs.mjs';
import { modeOf } from './tick-cron.mjs';
import { buildInfo } from './version.mjs';

/** Calls to GitHub of `countInstalls` in one run, on top of SUBREQUEST_BUDGET and STEPS_CALLS: together the 50 that Cloudflare allows (a test adds them up). */
export const INSTALLS_CALLS = 1;
export const INSTALLS_KEY = 'owner:installs';
const KEEP_S = 30 * 24 * 3600;

const isSet = (value) => typeof value === 'string' && value !== '' && !value.startsWith('SET_');
/** `{ day, count }` as it was stored, null for anything else. */
export function readInstalls(raw) {
  try {
    const { day, count } = JSON.parse(raw);
    return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isSafeInteger(count) && count >= 0 ? { day, count } : null;
  } catch { return null; }
}

/** Once a day (UTC) the number of installations of the app: one number that GitHub tells the app about itself (no new right), no list and no name. After an error the next run tries again. Never throws. */
export async function countInstalls({ fetch, kv, env, now, sink }) {
  if (!isSet(env.GH_APP_ID) || !isSet(env.GH_APP_PRIVATE_KEY)) return;
  const day = new Date(now).toISOString().slice(0, 10);
  try {
    if (readInstalls(await kv.get(INSTALLS_KEY))?.day === day) return;
    const count = (await appInfo(fetch, await appJwt(env.GH_APP_ID, env.GH_APP_PRIVATE_KEY, Math.floor(now / 1000))))?.installations_count;
    if (!Number.isSafeInteger(count) || count < 0) throw new GitHubError('app', 502);
    await kv.put(INSTALLS_KEY, JSON.stringify({ day, count }), { expirationTtl: KEEP_S });
  } catch (err) { makeLog(sink, 'cron')('installs-failed', err instanceof GitHubError ? { code: err.code, status: err.status } : {}); }
}

/** The same functions decide here as in the routes and in the Cron Trigger, so the page never says something else than what really runs. */
export const switchesOf = (env) => ({
  invites: invitesOn(env), handover: handoverOn(env), desk: deskOn(env), copilot: relayOn(env), runners: regOn(env), tick: modeOf(env) === 'live', jobs: schedModeOf(env) === 'live',
});

/** Only a proper https origin, else null. The administration asks it from outside, as people do. */
function addressOf({ WORKER_ORIGIN }) {
  const url = isSet(WORKER_ORIGIN) && URL.canParse(WORKER_ORIGIN) ? new URL(WORKER_ORIGIN) : null;
  return url?.protocol === 'https:' ? url.origin : null;
}

/** The answer of the entrypoint. It works during the emergency stop too: that is when the operator needs it. */
export async function ownerView(env) {
  const installs = readInstalls(await env.SESSIONS?.get(INSTALLS_KEY).catch(() => null));
  return json(200, { stopped: isStopped(env), configured: REQUIRED_ENV.every((name) => isSet(env[name])), version: buildInfo(env).version, address: addressOf(env), installs, switches: switchesOf(env) });
}
