// worker/src/runner-reg.mjs — T69b2a (#701, cut of T69 #629): the Worker issues a self-hosted runner registration token with one click.
// Off unless RUNNER_REG = "on" (app.mjs answers 404 like an unknown path). POST /api/runner/registration-token {repo} (Bearer session, CSRF-guarded).
// The call to GitHub uses the user-to-server token of the session (needs the App permission `administration: write` ∩ admin of the user; granting it is a decision of the owner).
// The token is never logged, stored in KV or put into an error message: only fixed codes are logged.
import { adminRepo } from './copilot.mjs';
import { gh, GitHubError } from './github.mjs';
import { json } from './http.mjs';
import { repoOfPath } from './input.mjs';

const FULL_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const fail = (status, error) => json(status, { error }, { 'Cache-Control': 'no-store' });
export const regOn = (env) => env.RUNNER_REG === 'on';

/** POST /api/runner/registration-token {repo} -> 200 { token, expiresAt } (no-store). 409 app-permission when the App lacks `administration: write`. */
export async function registrationToken(ctx) {
  const full = typeof ctx.body?.repo === 'string' ? ctx.body.repo : '';
  if (Object.keys(ctx.body).some((k) => k !== 'repo') || !FULL_RE.test(full) || !repoOfPath(full, ctx.session.login)) return fail(400, 'repo');
  let admin;
  try { admin = await adminRepo(ctx, ctx.session.token, full); } catch { ctx.log('runner-reg-failed', { status: 502 }); return fail(502, 'github'); } // a 403 on the repo read (rate limit, SSO) is not a missing App permission
  if (admin?.denied) return admin.denied; // T101h: a renamed account signs in again
  if (!admin) { ctx.log('runner-reg-not-admin', { status: 403 }); return fail(403, 'forbidden'); }
  try {
    const r = await gh(ctx.fetch, { token: ctx.session.token, method: 'POST', path: `/repos/${full}/actions/runners/registration-token`, code: 'runner-reg' });
    if (typeof r?.token !== 'string' || !r.token) { ctx.log('runner-reg-failed', { status: 502 }); return fail(502, 'github'); }
    ctx.log('runner-reg-issued', { status: 200 });
    return json(200, { token: r.token, expiresAt: typeof r.expires_at === 'string' ? r.expires_at : null }, { 'Cache-Control': 'no-store' });
  } catch (err) {
    const status = err instanceof GitHubError ? err.status : 0;
    if (status === 403 || status === 404) { ctx.log('runner-reg-app-permission', { status: 409 }); return fail(409, 'app-permission'); }
    ctx.log('runner-reg-failed', { status: 502 });
    return fail(502, 'github');
  }
}
