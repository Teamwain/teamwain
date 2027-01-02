// core/doctor/checks-setup-secrets.mjs — T6b (#182), online (GET only): secrets that `teamwain setup` offers but nobody stored yet ("nastavím později").
// Compares NAMES (the list of core/setup/steps/secret-names.mjs) with the names GitHub lists for the environment; a value is not readable from these endpoints. Missing = warning, never an error.
import { wantedSecrets } from '#core/setup/steps/secret-names.mjs';
import { isBeginnerConfig } from '#core/setup/checklist.mjs';
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';

/** T10l (#292): the beginner profile keeps the secrets in the REPOSITORY secrets (no environment exists), optional ones (the read token) are never reported.
 * @param {{ call: (method: string, path: string) => Promise<any> }} gh read-only client */
export async function checkSetupSecretsOnline(gh, facts) {
  const t = trOf(facts);
  const repo = facts.config.project.repo;
  const wanted = wantedSecrets(facts.config, facts.releaseTrain, undefined, { beginner: isBeginnerConfig(facts.config) }).filter((w) => !w.optional);
  const out = [];
  // One list per place: the repository secrets (`scope: 'repo'`) or the secrets of one environment.
  const places = new Map(wanted.map((w) => [w.scope === 'repo' ? '' : w.env, w.scope === 'repo' ? `/repos/${repo}/actions/secrets?per_page=100` : `/repos/${repo}/environments/${encodeURIComponent(w.env)}/secrets?per_page=100`]));
  for (const [env, path] of places) {
    const here = wanted.filter((w) => (w.scope === 'repo' ? '' : w.env) === env);
    const repoScope = !env; // the repository secrets have their own sentences (no environment, `gh secret set` without --env)
    let names;
    try { names = new Set(((await gh.call('GET', path))?.secrets ?? []).map((s) => s.name)); } catch (e) {
      out.push(warn('setup-secrets', (repoScope ? t('doctor.setupSecrets.unreadableRepo', { status: e?.status ?? 'error' }) : t('doctor.setupSecrets.unreadable', { environment: env, status: e?.status ?? 'error' }))));
      continue;
    }
    for (const w of here.filter((x) => !names.has(x.name))) out.push(warn('setup-secrets', (repoScope ? t('doctor.setupSecrets.missingRepo', { name: w.name, why: w.why }) : t('doctor.setupSecrets.missing', { name: w.name, environment: env, why: w.why }))));
  }
  return out;
}
