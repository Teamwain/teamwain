// worker/src/invites.mjs — T92n (#1042): the wizard lets in only invited people. Off by default; the table is worker/migrations/, the invitations are written by the administration.
// The code of an invitation comes in the body of one request and is compared by its SHA-256; it is in no address, log, answer or record.
import { sha256 } from './crypto.mjs';
import { json } from './http.mjs';

const CODE_RE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes in base64url
const uidOf = (session) => (Number.isSafeInteger(session.uid) && session.uid > 0 ? session.uid : null);

/** Only a missing INVITES or exactly `off` lets everybody in; anything else (also a typo) = only invited people. The deploy lets through nothing but `on` and `off`. */
export const invitesOn = (env) => env.INVITES !== undefined && env.INVITES !== 'off';

/** Has this GitHub account an accepted invitation that nobody took back? Asked at every request, so a withdrawn one ends the access at once. @throws when the database does not answer */
export async function isInvited(env, session) {
  const uid = uidOf(session);
  if (uid === null) return false;
  return (await env.INVITES_DB.prepare('SELECT 1 AS ok FROM invitations WHERE github_id = ?1 AND redeemed_at IS NOT NULL AND revoked_at IS NULL LIMIT 1').bind(uid).first())?.ok === 1;
}

/**
 * POST /api/invite {code} -> 200 { invited: true }. One statement decides, so of two people with the same link exactly one gets in. Who is in already stays in and uses up nothing.
 * An unknown, expired, withdrawn and used code have the same answer: nobody learns which codes exist.
 */
export async function redeem({ env, session, body, now, log }) {
  const code = body?.code;
  if (Object.keys(body ?? {}).some((k) => k !== 'code') || typeof code !== 'string') return json(400, { error: 'code' });
  if (await isInvited(env, session)) return json(200, { invited: true });
  const uid = uidOf(session);
  const at = new Date(now()).toISOString();
  let taken = false;
  if (uid !== null && CODE_RE.test(code)) {
    try {
      const r = await env.INVITES_DB.prepare('UPDATE invitations SET github_id = ?1, redeemed_at = ?2 WHERE code_hash = ?3 AND github_id IS NULL AND revoked_at IS NULL AND expires_at > ?2').bind(uid, at, await sha256(code)).run();
      taken = r?.meta?.changes === 1;
    } catch (err) {
      if (!(await isInvited(env, session))) throw err; // the same person accepted another invitation in this very moment (the unique index)
      taken = true;
    }
  }
  log(taken ? 'invite-accepted' : 'invite-refused', { status: taken ? 200 : 403 });
  return taken ? json(200, { invited: true }) : json(403, { error: 'invite-invalid' });
}
