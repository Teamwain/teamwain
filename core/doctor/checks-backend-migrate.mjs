// core/doctor/checks-backend-migrate.mjs - `backend-migrate` check (T14g4, #383), online (GET only), only for the profile web-auth.
// The workflow backend-migrate.yml pushes database migrations from the job `apply`, which names the environment `supabase-production`. GitHub creates a named environment that does not exist
// WITHOUT reviewers, so "does not exist" and "no required reviewers" are errors (an empty environment must never mean "approved"). Without a deployment branch rule a run started from another
// branch could use the environment: warning. The two secrets are compared by NAME only (a value is not readable); a missing one is a warning (`teamwain setup` / `gh secret set --env`).
import { activeProfile } from '#core/profiles/gate.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

export const MIGRATE_ENVIRONMENT = 'supabase-production';
export const MIGRATE_SECRETS = Object.freeze(['SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD']);
const ID = 'online-backend-migrate';
const enc = encodeURIComponent;

/** @param {{ call: (method: string, path: string) => Promise<any> }} gh read-only client */
export async function checkBackendMigrateOnline(gh, facts) {
  const { config } = facts;
  if (config.app === undefined || activeProfile(config) !== 'web-auth') return [];
  const t = trOf(facts);
  const repo = config.project.repo;
  const name = MIGRATE_ENVIRONMENT;
  const base = `/repos/${repo}/environments/${enc(name)}`;
  let env;
  try { env = await gh.call('GET', base); } catch (e) {
    if (e?.status === 404) return [error(ID, t('doctor.backendMigrate.envMissing', { name }))];
    return [warn(ID, t('doctor.online.cannotRead', { what: t('doctor.online.what.environment', { name }), status: e?.status ?? String(e?.message ?? e).slice(0, 60) }))];
  }
  const out = [];
  const reviewers = (env?.protection_rules ?? []).find((x) => x.type === 'required_reviewers');
  if (!reviewers || (reviewers.reviewers ?? []).length === 0) out.push(error(ID, t('doctor.backendMigrate.envNoReviewers', { name })));
  if (!env?.deployment_branch_policy) out.push(warn(ID, t('doctor.backendMigrate.envAnyBranch', { name })));
  let names;
  try { names = new Set(((await gh.call('GET', `${base}/secrets?per_page=100`))?.secrets ?? []).map((s) => s.name)); } catch (e) {
    out.push(warn(ID, t('doctor.backendMigrate.secretsUnreadable', { name, status: e?.status ?? 'error' })));
    return out;
  }
  for (const secret of MIGRATE_SECRETS) if (!names.has(secret)) out.push(warn(ID, t('doctor.backendMigrate.secretMissing', { secret, name })));
  return out;
}
