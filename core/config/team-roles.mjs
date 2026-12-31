// core/config/team-roles.mjs — T8g (#222): the role names of `trust.roles` and the config check that every role login is one of `trust.actors`.
// No imports on purpose (core/config/index.mjs loads it; the policy lives in core/approval/team.mjs and imports the names from here).

/** reviewers = may give `chat-ok` / a verdict; approvers = may approve a deploy (tap); admins = may resume after a STOP. */
export const ROLE_NAMES = Object.freeze(['reviewers', 'approvers', 'admins']);

/** Problems of `trust.roles` (empty = ok). A missing `roles` (or a missing role) = all trust.actors = today's behaviour, never a problem. */
export function roleProblems(trust) {
  const roles = trust?.roles;
  if (roles === undefined) return [];
  if (!roles || typeof roles !== 'object' || Array.isArray(roles)) return ['trust.roles: expected an object'];
  const actors = Array.isArray(trust?.actors) ? trust.actors : [];
  const out = [];
  for (const [role, list] of Object.entries(roles)) {
    if (!ROLE_NAMES.includes(role)) { out.push(`trust.roles.${role}: unknown role (known: ${ROLE_NAMES.join(', ')})`); continue; }
    if (!Array.isArray(list) || list.length === 0) { out.push(`trust.roles.${role}: expected a non-empty list of logins (leave the role out = all trust.actors)`); continue; }
    for (const login of list) if (!actors.includes(login)) out.push(`trust.roles.${role}: "${String(login).slice(0, 40)}" is not in trust.actors`);
  }
  return out;
}
