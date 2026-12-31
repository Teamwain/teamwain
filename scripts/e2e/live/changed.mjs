// scripts/e2e/live/changed.mjs - T107 (#1235): which profiles the live test has to run again. The live test costs about 0.5 USD for all profiles, so by default only the profiles that changed since the
// last green run of ALL profiles are tested. This is the quick check between releases; `publish-public` still wants a green run of all (scripts/release/plan.mjs) and never reads a run of this kind as one.
import { NATIVE_STARTERS } from '#core/template/starter-native.mjs';
import { liveProfilesOf, LIVE_WORKFLOW } from '../../release/plan.mjs';
import { CHECKS, PROFILES } from './constants.mjs';

/** GitHub lists at most this many files of a comparison; a full list may be cut, so it proves nothing. */
export const COMPARE_MAX_FILES = 300;
const RUNS_PER_PAGE = 100;

const usersOf = (file) => PROFILES.filter((p) => CHECKS[p].some((c) => c.workflow === file));
/** Path -> the profiles whose proof (the jobs of CHECKS) it can change. The first match counts; a path that matches nothing changes no job the live test looks at. */
const RULES = [
  [/^templates\/workflows\/([^/]+)$/, (m) => usersOf(m[1])],
  [/^templates\/backend-supabase\//, () => ['web-auth']],
  [/^templates\/starter-app\/web\//, () => ['web-pwa', 'web-auth']],
  [/^templates\/starter-app\/web-auth\//, () => ['web-auth']],
  [/^templates\/starter-app\/([^/]+)\//, (m) => PROFILES.filter((p) => NATIVE_STARTERS[p] === m[1])],
  // what renders, gates and judges every profile
  [/^(?:actions|core\/(?:init|profiles|setup|template|templates)|scripts\/e2e\/live)\/(?!.*__tests__\/)/, () => [...PROFILES]],
  [/^(?:scripts\/e2e\/live\.mjs|package\.json)$/, // the version = the ref the rendered workflows pin
    () => [...PROFILES]],
];

/** The profiles (in the order of the test) that the changed files touch. */
export function changedProfiles(files) {
  const hit = new Set(files.flatMap((f) => { for (const [re, pick] of RULES) { const m = re.exec(f); if (m) return pick(m); } return []; }));
  return PROFILES.filter((p) => hit.has(p));
}

/**
 * Finds the last green run of all profiles and what changed since. Nothing to compare with = an error, never a silent (paid) run of everything.
 * @param {{ request: Function }} api client of the DEVELOPMENT repository @returns {Promise<{ profiles: string[], since: string }>}
 */
export async function pickChanged(api, { repo, sha }) {
  const advice = 'Start it with profiles=all (about 0.5 USD) or name the profiles.';
  const runs = (await api.request('GET', `/repos/${repo}/actions/workflows/${LIVE_WORKFLOW}/runs?branch=main&status=success&per_page=${RUNS_PER_PAGE}`)).data?.workflow_runs ?? [];
  const last = runs.find((r) => r.conclusion === 'success' && liveProfilesOf(r.display_title ?? r.name) === 'all');
  if (!last) throw new Error(`no green live test of all profiles to compare with. ${advice}`);
  if (last.head_sha === sha) return { profiles: [], since: last.head_sha };
  const diff = (await api.request('GET', `/repos/${repo}/compare/${last.head_sha}...${sha}`)).data;
  if (diff?.status !== 'ahead' && diff?.status !== 'identical') throw new Error(`this commit does not follow the tested one (${diff?.status}). ${advice}`);
  if ((diff.files ?? []).length >= COMPARE_MAX_FILES) throw new Error(`too many files changed since the last green live test to list them. ${advice}`);
  return { profiles: changedProfiles((diff.files ?? []).flatMap((f) => [f.filename, f.previous_filename].filter(Boolean))), since: last.head_sha };
}
