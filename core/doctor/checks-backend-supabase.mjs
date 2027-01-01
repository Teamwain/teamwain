// core/doctor/checks-backend-supabase.mjs - `backend-supabase` checks (T14g7, #411), only for the profile web-auth. Tells a beginner what is still missing for the Supabase backend.
// Offline: the backend template is in the project (`backend/`, a migration, `.env.example`). Online (GET only): the repository VARIABLES the setup needs exist (their values are never printed).
// The environment `supabase-production` (reviewers) and its two secrets are already judged by checks-backend-migrate.mjs; they are not repeated here (one finding per fault).
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { activeProfile } from '#core/profiles/gate.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

export const BACKEND_DIR = 'backend';
/** The folders a migration may live in: the template writes it under `backend/`, older projects use `supabase/` (the workflow reads either one). */
export const MIGRATION_DIRS = Object.freeze(['backend/supabase/migrations', 'supabase/migrations']);
export const ENV_EXAMPLE = Object.freeze(['backend/.env.example', '.env.example']);
/** Repository variables (public values; not secrets). Names as in `.env.example` and backend-migrate.yml. */
export const SUPABASE_VARIABLES = Object.freeze(['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_PROJECT_REF']);
export const GUIDE = 'docs/backend.md (section "Set up Supabase")';
export const BACKUP_GUIDE = 'docs/backend.md (section "Backups")';
export const MERGE_GUIDE = 'docs/backend.md (section "Two migration folders")';
const ID = 'backend-supabase';
const ONLINE_ID = 'online-backend-supabase';
const SECRET_SHAPE = /^(?:sb_secret_|sbp_)|^eyJ/; // a secret key / access token / JWT in a variable that must hold a public value

const isWebAuth = (facts) => facts.config?.app !== undefined && activeProfile(facts.config) === 'web-auth';

/** 'file' | 'dir' | 'none' (a symlink counts as none: doctor never follows one out of the project). */
const kind = (root, rel) => { try { const st = lstatSync(join(root, rel)); return st.isSymbolicLink() ? 'none' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'none'; } catch { return 'none'; } };

/** Reads the disk ONCE (run.mjs calls this and stores the result in `facts.backend`; the checks stay pure). Never reads file contents. */
export function loadBackendFacts(root, config) {
  if (!root || config?.app === undefined || activeProfile(config) !== 'web-auth') return null;
  const hasSql = (rel) => { try { return kind(root, rel) === 'dir' && readdirSync(join(root, rel)).some((n) => n.endsWith('.sql')); } catch { return false; } };
  return {
    dir: kind(root, BACKEND_DIR) === 'dir',
    migrations: MIGRATION_DIRS.some(hasSql),
    bothDirs: MIGRATION_DIRS.every(hasSql),
    envExample: ENV_EXAMPLE.some((rel) => kind(root, rel) === 'file'),
  };
}

/** Offline. @returns {import('./finding.mjs').Finding[]} */
export function checkBackendSupabase(facts) {
  if (!isWebAuth(facts) || !facts.backend) return [];
  const t = trOf(facts);
  const b = facts.backend;
  const out = [];
  if (!b.dir) out.push(error(ID, t('doctor.backendSupabase.noBackend', { dir: BACKEND_DIR, guide: GUIDE })));
  if (!b.migrations) out.push(error(ID, t('doctor.backendSupabase.noMigration', { dir: MIGRATION_DIRS[0] })));
  if (b.bothDirs) out.push(warn(ID, t('doctor.backendSupabase.twoMigrationDirs', { a: MIGRATION_DIRS[0], b: MIGRATION_DIRS[1], guide: MERGE_GUIDE })));
  if (!b.envExample) out.push(warn(ID, t('doctor.backendSupabase.noEnvExample', { file: ENV_EXAMPLE[0] })));
  out.push(warn(ID, t('doctor.backendSupabase.noBackup', { guide: BACKUP_GUIDE }))); // T41b (#809): always, until a backup exists
  return out;
}

const trimmed = (v) => (typeof v === 'string' ? v.trim() : '');

/** Online (GET only). Missing / empty variable = error with the exact settings URL; an unreadable one = warning (never a pass); a secret-looking value = error WITHOUT the value. */
export async function checkBackendSupabaseOnline(gh, facts) {
  if (!isWebAuth(facts)) return [];
  const t = trOf(facts);
  const repo = facts.config.project.repo;
  const url = `https://github.com/${repo}/settings/variables/actions`;
  const out = [];
  for (const name of SUPABASE_VARIABLES) {
    let data;
    try { data = await gh.call('GET', `/repos/${repo}/actions/variables/${encodeURIComponent(name)}`); } catch (e) {
      if (e?.status === 404) out.push(error(ONLINE_ID, t('doctor.backendSupabase.varMissing', { name, url, guide: GUIDE })));
      else out.push(warn(ONLINE_ID, t('doctor.online.cannotRead', { what: t('doctor.online.what.profileVariable', { name }), status: e?.status ?? String(e?.message ?? e).slice(0, 60) })));
      continue;
    }
    const value = trimmed(data?.value);
    if (value === '') out.push(error(ONLINE_ID, t('doctor.backendSupabase.varEmpty', { name, url })));
    else if (SECRET_SHAPE.test(value)) out.push(error(ONLINE_ID, t('doctor.backendSupabase.varLooksSecret', { name, url })));
  }
  return out;
}
