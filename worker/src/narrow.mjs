// worker/src/narrow.mjs — a second token of the signed-in person, narrowed to one repository and exactly the rights asked for, checked before anybody gets it (T73h, #843; T86b4; CH13).
import { appInfo, reachesOnly, repoInstallation, revokeUserToken, scopedUserToken } from './github.mjs';
import { appJwt } from './crypto.mjs';
import { json } from './http.mjs';

export const jwtOf = (env, now) => appJwt(env.GH_APP_ID, env.GH_APP_PRIVATE_KEY, Math.floor(now() / 1000));

/** GitHub says the token has exactly what we asked for: selected repositories, these permissions and nothing more. */
const isNarrow = (i, asked) => i?.repository_selection === 'selected' && Object.entries(asked).every(([k, v]) => i.permissions?.[k] === v)
  && Object.entries(i.permissions).every(([k, v]) => ({ ...asked, metadata: 'read' })[k] === v);

/** Revokes a lent token at GitHub; the token of the session is another one and stays. */
export const revokeLent = ({ env, fetch }, token) => revokeUserToken(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, token });

const allows = (rights, asked) => Object.entries(asked).every(([k, v]) => rights?.[k] === v || rights?.[k] === 'write');
/** The app asks for the changes and this installation has not agreed yet: only then is there something to accept on GitHub. */
export async function canAccept({ env, fetch, now }, inst) {
  if (!Number.isInteger(inst.id) || allows(inst.permissions, { pull_requests: 'write' })) return false;
  const app = await appInfo(fetch, await jwtOf(env, now)).catch(() => null);
  return allows(app?.permissions, { pull_requests: 'write' });
}

/**
 * A second token of the person for this one repository and exactly `permissions` -> `{ token, more, inst }` | `{ denied }`. Anything wider, or a check that could not be done, is revoked (`event` in the log). T86b4 uses it too.
 * `extra` (CH13) = rights an older installation may not have agreed to: without them the token has exactly `permissions`; `more` = it has them.
 */
export async function narrowToken(ctx, repoId, permissions, event, extra = null) {
  const { env, fetch, now, session, target, log } = ctx;
  const inst = await repoInstallation(fetch, await jwtOf(env, now), target.owner, target.name);
  if (!inst) return { denied: json(409, { error: 'app-not-installed' }) };
  const ask = (rights) => scopedUserToken(fetch, { clientId: env.GH_APP_CLIENT_ID, clientSecret: env.GH_APP_CLIENT_SECRET, token: session.token, owner: target.owner, repoId, permissions: rights });
  const all = extra && allows(inst.permissions, extra) ? { ...permissions, ...extra } : permissions;
  const { token, installation } = await ask(all).catch((err) => { if (all === permissions || ![403, 422].includes(err?.status)) throw err; return ask(permissions); }); // GitHub refuses a right the installation lacks
  const more = all !== permissions && isNarrow(installation, all);
  let code = more || isNarrow(installation, permissions) ? '' : installation?.repository_selection === 'selected' ? 'rights' : 'selection'; // the log says which check it was, never whose project
  if (!code) try { code = await reachesOnly(fetch, token, inst.id, repoId) ? '' : 'reach'; } catch { code = 'unproven'; }
  if (!code) return { token, more, inst };
  log(event, { status: 502, code });
  await revokeLent(ctx, token);
  return { denied: json(502, { error: 'token-scope' }) };
}
