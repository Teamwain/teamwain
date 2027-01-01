// worker/src/steps.mjs — T92q (#1048): where invited people get stuck. Reads the answer the wizard has just given and writes which step it proves into the database of the invitations.
// Runs after the answer has left and never throws, so an outage of the database changes nothing for the person. Only while INVITES is on. Into the database go fixed words and times only:
// what does not come from the lists below is dropped, so no text of a person, name of a project, e-mail or IP address can get there.
import { sinceOf } from './steps-time.mjs';

/** In the order of the way. draft, approval and deploy are found out by the regular check (steps-cron.mjs). */
export const STEPS = Object.freeze(['signin', 'project', 'install', 'idea', 'ai', 'draft', 'approval', 'deploy']);
/** What the wizard may say when a step did not work; any other word is written as `other`. */
export const ERRORS = Object.freeze(['answers', 'app-not-installed', 'install-failed', 'installation', 'installation-token', 'internal', 'issue', 'issues', 'make', 'make-names', 'make-refused', 'not-a-company', 'not-admin', 'not-from-template', 'project-public', 'repo', 'repo-moved', 'scoped-token', 'template-not-ready', 'token-repos', 'token-scope', 'workflow', 'other']);
/** The answer `sessions` of the wizard -> the AI. */
const AIS = Object.freeze({ 'claude-routines': 'claude', codex: 'codex', 'github-copilot': 'copilot' });
const MOBILE = /^(expo|flutter|android-kotlin|ios-swift)$/;
/** Which step the error of a route stands before. */
const FAILS = Object.freeze({ make: 'project', projects: 'project', handover: 'idea', 'desk-idea': 'idea' });
/** The wizard looks the project up first, which reaches `project`; whoever then cannot start it waits for the installation. */
const WAITS_FOR = Object.freeze({ project: 'install' });
/** Not a trouble of the person: a sign-in that ended, too many requests, a project that has already started. */
const NO_TROUBLE = Object.freeze(['unauthorized', 'rate-limited', 'already-started', 'session-kind', 'session-closing', 'make-busy', 'make-changed']);
const PROJECT_TTL_S = 90 * 24 * 3600; // as long as the other operational records (site/content/en/privacy.md)
export const projectKey = (id) => `steps:project:${id}`;

/** Kind of the app, the AI and whether an idea came along; from the answers only words of our own lists come out. */
export function chosen(answers) {
  const ai = Object.hasOwn(AIS, answers?.sessions ?? '') ? AIS[answers.sessions] : null;
  let block = null;
  try { block = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(answers?.advisor ?? '')?.[1] ?? 'null'); } catch { /* not our block */ }
  if (!block || typeof block !== 'object') return { app: null, ai, idea: false };
  const { params, profile, firstWin } = block;
  const app = params?.kind === 'tool' ? 'tool' : params?.distribution === 'store' || MOBILE.test(profile) ? 'app' : 'web';
  return { app, ai, idea: typeof firstWin === 'string' && firstWin.trim() !== '' };
}

/** PURE: what one answer proves -> `[{ step, reached | error, app?, ai? }]`. */
export function stepsOf(route, status, data, body) {
  const reached = (step, more) => ({ step, reached: true, ...more });
  if (status >= 400) {
    const word = String(data?.error ?? '').split('.')[0]; // `answers.<key>`: the key was written by the sender
    return Object.hasOwn(FAILS, route) && !NO_TROUBLE.includes(word) ? [{ step: FAILS[route], error: ERRORS.includes(word) ? word : 'other' }] : [];
  }
  if (route === 'invite' || route === 'me') return data?.invited === true ? [reached('signin')] : [];
  if (route === 'desk-idea') return [reached('idea')];
  if (route === 'make') return [reached('project')];
  if (route === 'projects') {
    const { idea, ...kind } = chosen(body?.answers);
    return [reached('project', kind), ...(idea ? [reached('idea')] : [])];
  }
  if (route === 'lookup') return [data.fromTemplate && data.installUrl && reached('project'), data.installed && reached('install'), data.aiConnected && reached('ai')].filter(Boolean);
  if (route !== 'progress') return [];
  const state = Object.fromEntries((data?.steps ?? []).map((s) => [s.id, s.state]));
  return [reached('project'), state.install === 'done' && reached('install'), state.install === 'failed' && { step: 'install', error: 'install-failed' }, (state.ai === 'done' || state.secret === 'done') && reached('ai')].filter(Boolean);
}

/** The first time stays; the choice of the app and the AI is the last one. A row that would not change is not written. */
export const REACHED_SQL = 'INSERT INTO steps (invitation_id, step, reached_at, app, ai) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (invitation_id, step) DO UPDATE SET '
  + 'reached_at = COALESCE(reached_at, excluded.reached_at), app = COALESCE(excluded.app, app), ai = COALESCE(excluded.ai, ai) '
  + 'WHERE reached_at IS NULL OR COALESCE(excluded.app, app) IS NOT app OR COALESCE(excluded.ai, ai) IS NOT ai';
export const ERROR_SQL = 'INSERT INTO steps (invitation_id, step, error) VALUES (?1, ?2, ?3) ON CONFLICT (invitation_id, step) DO UPDATE SET error = excluded.error WHERE reached_at IS NULL AND error IS NOT excluded.error';

/** An error at a step already reached belongs to the one the person really waits for. */
async function saveError(db, id, step, error) {
  const reached = await db.prepare('SELECT 1 FROM steps WHERE invitation_id = ?1 AND step = ?2 AND reached_at IS NOT NULL').bind(id, step).first();
  const at = reached ? WAITS_FOR[step] : step;
  if (at) await db.prepare(ERROR_SQL).bind(id, at, error).run();
}
/** The installation has started: what stopped it before is over. */
const STARTED_SQL = "UPDATE steps SET error = NULL WHERE invitation_id = ?1 AND step = 'install' AND reached_at IS NULL AND error IS NOT NULL";

export const saveReached = (db, id, step, at, { app = null, ai = null } = {}) => db.prepare(REACHED_SQL).bind(id, step, at, app, ai).run();

/** `seen` = `{ route, session, body?, target? }` from app.mjs; `response` is a copy of the answer. Never throws. */
export async function measure({ env, kv, now, log }, seen, response) {
  const nowMs = now(); // before anything is waited for
  try {
    const data = await response.json().catch(() => null);
    const found = stepsOf(seen.route, response.status, data, seen.body);
    if (!found.length) return;
    const db = env.INVITES_DB;
    const row = await db.prepare('SELECT id FROM invitations WHERE github_id = ?1 AND redeemed_at >= ?2 AND revoked_at IS NULL').bind(seen.session.uid, sinceOf(nowMs)).first();
    if (!row) return;
    const at = new Date(nowMs).toISOString();
    for (const f of found) await (f.reached ? saveReached(db, row.id, f.step, at, f) : saveError(db, row.id, f.step, f.error));
    if (seen.route === 'projects' && response.status < 400) await db.prepare(STARTED_SQL).bind(row.id).run();
    // The regular check has to know which project to look at. The name goes where the names of projects already are (KV), never into the database.
    const { target } = seen;
    // Not a project of a company (T101c): the check reads it for weeks with the access of the app and could not tell that the person no longer belongs there.
    if (response.status < 400 && target && !target.org && ['projects', 'progress'].includes(seen.route)) {
      const name = `${target.owner}/${target.name}`;
      if (await kv.get(projectKey(row.id)) !== name) await rememberProject(kv, row.id, name);
    }
  } catch { log('steps-failed'); }
}
export const rememberProject = (kv, id, name) => kv.put(projectKey(id), name, { expirationTtl: PROJECT_TTL_S });
/** Runs of that project which may be its first deployment (steps-cron.mjs); kept and deleted together with its name. */
export const runsKey = (id) => `steps:runs:${id}`;
export const rememberRuns = (kv, id, seen) => kv.put(runsKey(id), JSON.stringify(seen), { expirationTtl: PROJECT_TTL_S });
/** The name goes last: by it the regular check finds what is still to be deleted. */
export const forgetProject = async (kv, id) => { await kv.delete(runsKey(id)); await kv.delete(projectKey(id)); };
