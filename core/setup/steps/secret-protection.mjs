// core/setup/steps/secret-protection.mjs — step "secret-protection": switches GitHub secret scanning + push protection on (T12a, issue #265).
// Why: a beginner pastes an API key into the code of a PUBLIC repository; push protection refuses the push before the key is published. Free on public repositories.
// Idempotent: reads `GET /repos/{r}` first, PATCHes only when something is off, then reads again (a PATCH that GitHub silently ignored is not "done").
// A private repository needs the paid GitHub Secret Protection, a 403 means the token / proxy may not change settings: both are `manual` with the page, never a failure.
// No secret value is read or written here: only the two status words of the repository settings.
import { ghApi, isForbidden, stepT } from './exec.mjs';

/** The two settings of `security_and_analysis` this step owns (one source: the PATCH body, the state check, the tests). */
export const PROTECTION_SETTINGS = Object.freeze(['secret_scanning', 'secret_scanning_push_protection']);

/** Where a person switches the protection on by hand. */
export const securityUrl = (repo) => `https://github.com/${repo}/settings/security_analysis`;

/**
 * State of the protection from a `GET /repos/{r}` answer: 'on' (both enabled), 'off' (at least one disabled), 'unknown' (GitHub does not show the block: only admins see it).
 * @param {object} [repoData]
 */
export function protectionState(repoData) {
  const sa = repoData?.security_and_analysis;
  if (!sa || typeof sa !== 'object') return 'unknown';
  const states = PROTECTION_SETTINGS.map((k) => sa[k]?.status);
  if (states.every((s) => s === 'enabled')) return 'on';
  return states.some((s) => s === 'disabled') ? 'off' : 'unknown';
}

/** The PATCH body that switches both settings on. */
export const enableBody = () => ({ security_and_analysis: Object.fromEntries(PROTECTION_SETTINGS.map((k) => [k, { status: 'enabled' }])) });

export const secretProtectionStep = {
  id: 'secret-protection',
  plan: (ctx) => [stepT(ctx)('setup.secretProtection.plan')],
  async apply(ctx) {
    const tr = stepT(ctx);
    const url = securityUrl(ctx.repo);
    const path = `/repos/${ctx.repo}`;
    const before = ghApi(ctx.exec, 'GET', path);
    const state = protectionState(before);
    if (state === 'on') return { status: 'nochange', lines: ['secret-protection: secret scanning and push protection are already on'] };
    if (before?.private === true) return { status: 'manual', lines: ['secret-protection: private repository (needs the paid GitHub Secret Protection) — by hand'], manual: [tr('setup.secretProtection.manualPrivate', { url })] };
    if (!(await ctx.confirm(tr('setup.secretProtection.confirm', { repo: ctx.repo })))) return { status: 'skipped', lines: ['secret-protection: declined'], manual: [tr('setup.secretProtection.manual', { url })] };
    try { ghApi(ctx.exec, 'PATCH', path, enableBody()); } catch (e) {
      if (isForbidden(e)) return { status: 'manual', lines: ['secret-protection: refused by GitHub (403) — by hand'], manual: [tr('setup.secretProtection.manual', { url })] };
      throw e;
    }
    const after = protectionState(ghApi(ctx.exec, 'GET', path));
    if (after === 'on') return { status: 'done', lines: ['secret-protection: secret scanning and push protection switched on'] };
    return { status: 'manual', lines: ['secret-protection: the PATCH was accepted but the settings are not on — by hand'], manual: [tr('setup.secretProtection.manual', { url })] };
  },
};
