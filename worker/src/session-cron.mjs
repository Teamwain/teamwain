// worker/src/session-cron.mjs — T157 (#1357): ends the sessions that only wait for the plan (`leaveOpen` of session.mjs) and revokes their GitHub tokens, with no page open. Part of the Cron Trigger every 15 minutes.
import { decryptJson, deriveKeys } from './crypto.mjs';
import { GitHubError, revokeUserToken } from './github.mjs';
import { makeLog } from './log.mjs';
import { CLOSING_PREFIX, keepUntil, kvKey } from './session.mjs';

/** The time between two runs (wrangler.toml [triggers]; a test compares them). A session that would end before the next run ends now, so its token does not outlive the promised hour. */
export const RUN_EVERY_SEC = 15 * 60;
/** Calls to GitHub in one run. They are taken from the budget of tick-cron.mjs (`spent`), because all jobs of the trigger share the 50 that Cloudflare allows. */
export const CLOSE_CALLS = 15;
/** A refused token is due again in the next run, but behind (nearly) everybody else who is due then: tokens that GitHub never takes back must not use up all the calls. A minute less than two runs, because a run may start a moment early. */
export const RETRY_SEC = 2 * RUN_EVERY_SEC - 60;

/** Whose time is over before `until` (seconds), the oldest first; a time that cannot be read counts as over. */
async function due(kv, until) {
  const found = [];
  for (let cursor; ;) {
    const page = await kv.list({ prefix: CLOSING_PREFIX, ...(cursor ? { cursor } : {}) });
    for (const { name } of page.keys) {
      const exp = Number(await kv.get(name)) || 0;
      if (exp <= until) found.push({ name, exp });
    }
    if (page.list_complete || !page.cursor) return found.sort((a, b) => a.exp - b.exp);
    cursor = page.cursor;
  }
}

/**
 * -> how many calls to GitHub it took. Never throws. When GitHub does not take a token back, the record stays for the next run (KV deletes it at the end of the original sign-in at the latest);
 * from its own end on nobody can use that session (`loadSession`).
 */
export async function endClosing({ env, kv, fetch, now, sink }) {
  const log = makeLog(sink, 'cron');
  const nowSec = Math.floor(now / 1000);
  let calls = 0;
  try {
    const keys = await deriveKeys(env.SESSION_KEY);
    for (const { name } of await due(kv, nowSec + RUN_EVERY_SEC)) {
      const key = kvKey(name.slice(CLOSING_PREFIX.length)), record = await kv.get(key), s = record ? await decryptJson(keys, record, key) : null;
      if (typeof s?.token === 'string') {
        if (calls >= CLOSE_CALLS) break; // the next run goes on
        calls += 1;
        try { await revokeUserToken(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, token: s.token }); } catch (err) {
          log('token-revoke-failed', { code: err instanceof GitHubError ? err.code : 'internal', status: err?.status });
          const keep = keepUntil(s.till, nowSec);
          if (keep) await kv.put(name, String(nowSec + RETRY_SEC), keep); // only its turn moves: when the session ends is in the record
          continue;
        }
      }
      await kv.delete(key);
      await kv.delete(name);
      log('session-ended', { code: 'closed' });
    }
  } catch { log('sessions-failed'); }
  return calls;
}
