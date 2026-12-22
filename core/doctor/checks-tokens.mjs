// core/doctor/checks-tokens.mjs - T24d (#568), `teamwain doctor --online`, READ-ONLY (GET): where the tokens that may change code or workflows live, and how wide the token of doctor itself is.
// (1) A token that changes workflows / code (UPDATE, UNDO; DOCS_VERIFY_TOKEN stays out: the job `prepare` of the captain is pinned as environment-free, see the REPORT of #568) stored as a REPOSITORY secret is readable by a workflow of ANY branch (docs/workflows.md). The safe place is an environment that accepts
//     only the default branch. Old projects with the repository secret keep working - doctor only WARNS (never an error) and says the exact steps.
// (2) The token that doctor was given: classic (`ghp_`, scopes header), never expiring or too long-lived, or reaching many repositories = warning. Only the PREFIX and headers are read, a value is never printed.
// A secret value cannot be read from the API, so the width of the tokens stored as secrets cannot be judged from here - only the token that doctor itself uses.
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const enc = encodeURIComponent;
export const MAX_TOKEN_DAYS = 366;
export const BROAD_REPO_LIMIT = 3;
const DAY_MS = 86_400_000;

/** The tokens with their caller file, repository secret, secret name INSIDE the environment (= the name the reusable workflow declares) and the repository variable that names the environment. */
export const TOKEN_ENVIRONMENTS = Object.freeze([
  { file: 'update.yml', secret: 'TEAMWAIN_UPDATE_TOKEN', envSecret: 'UPDATE_TOKEN', variable: 'TEAMWAIN_UPDATE_ENVIRONMENT' },
  { file: 'undo.yml', secret: 'TEAMWAIN_UNDO_TOKEN', envSecret: 'UNDO_TOKEN', variable: 'TEAMWAIN_UNDO_ENVIRONMENT' },
]);

const attempt = async (fn) => { try { return { data: await fn() }; } catch (e) { return { error: e, status: e?.status }; } };

/** Repository secret / environment placement of the tokens that change workflows or code. @param {{ call: Function }} gh read-only client */
export async function checkTokenEnvironmentsOnline(gh, facts) {
  const t = trOf(facts);
  const repo = facts.config.project.repo;
  const installed = TOKEN_ENVIRONMENTS.filter((x) => x.file in (facts.workflows ?? {}));
  if (!installed.length) return [];
  const list = await attempt(() => gh.call('GET', `/repos/${repo}/actions/secrets?per_page=100`));
  const repoNames = new Set((list.data?.secrets ?? []).map((s) => s.name)); // unreadable list: the other online check already says so; here only the environments are judged
  const out = [];
  for (const x of installed) {
    const v = await attempt(() => gh.call('GET', `/repos/${repo}/actions/variables/${x.variable}`));
    const environment = typeof v.data?.value === 'string' ? v.data.value.trim() : '';
    if (repoNames.has(x.secret)) out.push(warn('token-environment', t('doctor.tokens.repoSecret', { name: x.secret, environment: environment || 'teamwain-tokens', envName: x.envSecret, variable: x.variable })));
    if (!environment) continue;
    const url = `https://github.com/${repo}/settings/environments`;
    const env = await attempt(() => gh.call('GET', `/repos/${repo}/environments/${enc(environment)}`));
    if (env.status === 404) out.push(warn('token-environment', t('doctor.tokens.envMissing', { variable: x.variable, environment, repo, url })));
    else if (env.data && !env.data.deployment_branch_policy) out.push(warn('token-environment', t('doctor.tokens.envAnyBranch', { environment, url })));
  }
  return out;
}

const daysUntil = (stamp, now) => { const ms = Date.parse(String(stamp).replace(' UTC', 'Z').replace(' ', 'T')); return Number.isNaN(ms) ? null : Math.floor((ms - now.getTime()) / DAY_MS); };

/** Is the token that doctor uses classic, never-expiring / long-lived or too wide? @param {{ call: Function, raw: Function }} gh read-only client */
export async function checkTokenBreadthOnline(gh, facts) {
  const t = trOf(facts);
  const env = facts.config.doctor?.tokenEnv ?? 'GH_TOKEN';
  const token = facts.env?.[env];
  const repo = facts.config.project.repo;
  if (typeof token !== 'string' || !token || token.startsWith('ghs_') || typeof gh.raw !== 'function') return []; // the automatic token of a workflow is short-lived and bound to one repository
  if (token.startsWith('ghp_')) return [warn('token-breadth', t('doctor.tokens.classic', { env, repo }))];
  const me = await attempt(() => gh.raw('GET', '/user'));
  const h = me.data?.headers;
  if (!me.data?.ok || !h?.get) return []; // cannot read = nothing to judge (an OAuth / app token has no such answer)
  if (h.get('x-oauth-scopes') !== null && !token.startsWith('github_pat_')) return [warn('token-breadth', t('doctor.tokens.classic', { env, repo }))];
  if (!token.startsWith('github_pat_')) return [];
  const out = [];
  const stamp = h.get('github-authentication-token-expiration');
  const left = stamp ? daysUntil(stamp, facts.now ?? new Date()) : null;
  if (!stamp) out.push(warn('token-breadth', t('doctor.tokens.noExpiry', { env, days: MAX_TOKEN_DAYS })));
  else if (left !== null && left > MAX_TOKEN_DAYS) out.push(warn('token-breadth', t('doctor.tokens.longExpiry', { env, date: String(stamp).slice(0, 10), days: MAX_TOKEN_DAYS })));
  const repos = await attempt(() => gh.call('GET', '/user/repos?per_page=100'));
  if (Array.isArray(repos.data) && repos.data.length > BROAD_REPO_LIMIT) out.push(warn('token-breadth', t('doctor.tokens.broad', { env, count: repos.data.length >= 100 ? '100+' : repos.data.length, repo })));
  return out;
}
