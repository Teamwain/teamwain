// worker/src/steps-cron.mjs — T92q (#1048): the regular check of the steps that happen without the wizard: the first draft, approval and deployment, and how many changes were approved and returned in a week.
// One person in one run (every 15 minutes), who waited longest first. It reads only names and times of labels and times of runs, never a title or a text. Runs after tick-cron.mjs. With INVITES off nobody is checked,
// but what the privacy policy promises goes on: rows older than 12 months are added up and names of projects without an invitation are deleted (T92v, #1079).
import { appJwt } from './crypto.mjs';
import { hasPublished, PUBLISH_FILE } from './desk-team.mjs';
import { GitHubError, installationToken, labelsGiven, PUBLISHING_EVENTS, repoInstallation, runJobs, successfulRuns } from './github.mjs';
import { invitesOn } from './invites.mjs';
import { makeLog } from './log.mjs';
import { forgetProject, projectKey, rememberProject, rememberRuns, runsKey, saveReached } from './steps.mjs';
import { sinceOf, weekOf } from './steps-time.mjs';

/** Calls to GitHub in one run. Cloudflare allows 50 for an invocation and the tick before may use 45 of them (SUBREQUEST_BUDGET; a test adds both up). */
export const STEPS_CALLS = 4;
/** The labels of a project, in Czech and in others (core/protocol/tokens.mjs, templates/starter/release-train.json; a test compares them). */
export const LABELS = Object.freeze({
  idea: Object.freeze(['teamwain:idea']), ai: Object.freeze(['prompt:bezi', 'prompt:running', 'prompt:review']), draft: Object.freeze(['prompt:review']),
  approval: Object.freeze(['prompt:slouceno', 'prompt:merged']), returned: Object.freeze(['needs-fix', 'ship-blocked']),
});
/** The run starts with the merge, the label comes a while after it. */
const LABEL_DELAY_MS = 15 * 60_000;
const RUNS_MAX = 20; // remembered at once; the next list goes on behind them
const FORGET_MAX = 20; // of one page in one run; the next run takes the rest
/** So far back the runs show which commits were out before the approval. */
const RUNS_BEFORE_MS = 30 * 24 * 3600_000;
const WEEKS_MAX = 8; // of one check; D1 allows 50 queries for an invocation
const WEEK_SQL = 'INSERT INTO weekly_changes (invitation_id, week, approved, returned) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (invitation_id, week) DO UPDATE SET '
  + 'approved = MAX(approved, excluded.approved), returned = MAX(returned, excluded.returned) WHERE excluded.approved > approved OR excluded.returned > returned';

/** PURE: `[{ label, at, number }]` -> the first time of each step and the counts of each week, the newest week first. */
export function readLabels(given) {
  const first = {};
  const weeks = new Map();
  const merged = new Set();
  for (const { label, at, number } of [...given].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    for (const step of ['idea', 'ai', 'draft', 'approval']) if (LABELS[step].includes(label)) first[step] ??= new Date(at).toISOString();
    const approved = LABELS.approval.includes(label) && !merged.has(number);
    if (approved) merged.add(number);
    if (!approved && !LABELS.returned.includes(label)) continue;
    const week = weeks.get(weekOf(at)) ?? { approved: 0, returned: 0 };
    week[approved ? 'approved' : 'returned'] += 1;
    weeks.set(weekOf(at), week);
  }
  return { first, weeks: [...weeks].reverse().slice(0, WEEKS_MAX) };
}

/** The runs that carried the approved change, the oldest first; whether one really put it out say its jobs (`hasPublished`). A preview of a pull request starts the same workflow (`workflow_dispatch`), but the commit it publishes was out before, by a run of any kind: that is no deployment. PURE */
export function deployRuns(runs, approvedAt) {
  const from = Date.parse(approvedAt) - LABEL_DELAY_MS, early = (r) => Date.parse(r.created_at) < from;
  const before = new Set(runs.filter(early).map((r) => r.head_sha).filter(Boolean));
  return runs.filter((r) => PUBLISHING_EVENTS.includes(r.event) && !early(r) && !before.has(r.head_sha)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

/** The name of a project is kept only for a valid invitation; one taken back or deleted takes it along at the next run, not after its 90 days. */
export async function forgetProjects({ env, kv }) {
  for (let cursor; ;) {
    const page = await kv.list({ prefix: projectKey(''), ...(cursor ? { cursor } : {}) });
    const ids = page.keys.map((k) => k.name.slice(projectKey('').length));
    if (ids.length) {
      const { results } = await env.INVITES_DB.prepare('SELECT id FROM invitations WHERE revoked_at IS NULL AND id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(ids)).all();
      const valid = new Set(results.map((r) => r.id));
      for (const id of ids.filter((x) => !valid.has(x)).slice(0, FORGET_MAX)) await forgetProject(kv, id);
    }
    if (page.list_complete !== false || !page.cursor) return;
    cursor = page.cursor;
  }
}

/** Adds up and deletes the rows of one person whose 12 months are over; all of it or nothing. */
export async function addUp({ env, kv, now }) {
  const db = env.INVITES_DB;
  const old = await db.prepare('SELECT id FROM invitations WHERE redeemed_at < ?1 AND (id IN (SELECT invitation_id FROM steps) OR id IN (SELECT invitation_id FROM weekly_changes)) LIMIT 1').bind(sinceOf(now)).first();
  if (!old) return;
  await db.batch([
    "INSERT INTO step_totals (step, app, ai, people) SELECT s.step, COALESCE(p.app, ''), COALESCE(p.ai, ''), 1 FROM steps s LEFT JOIN steps p ON p.invitation_id = s.invitation_id AND p.step = 'project' "
      + 'WHERE s.invitation_id = ?1 AND s.reached_at IS NOT NULL '
      // Invited again after the first invitation was taken back: counted once, with the last of the invitations.
      + 'AND NOT EXISTS (SELECT 1 FROM steps o JOIN invitations i ON i.id = o.invitation_id WHERE o.step = s.step AND o.reached_at IS NOT NULL AND o.invitation_id <> s.invitation_id '
      + 'AND i.email = (SELECT email FROM invitations WHERE id = ?1)) ON CONFLICT (step, app, ai) DO UPDATE SET people = people + 1',
    'INSERT INTO weekly_totals (week, approved, returned) SELECT week, approved, returned FROM weekly_changes WHERE invitation_id = ?1 '
      + 'ON CONFLICT (week) DO UPDATE SET approved = approved + excluded.approved, returned = returned + excluded.returned',
    'DELETE FROM steps WHERE invitation_id = ?1',
    'DELETE FROM weekly_changes WHERE invitation_id = ?1',
  ].map((sql) => db.prepare(sql).bind(old.id)));
  await forgetProject(kv, old.id);
}

/** What the last checks left: `{ project, after, wait: [{ id, at }] }`; null = nothing, of another project or unreadable: from the beginning. */
function readRuns(raw, project) {
  try { const seen = JSON.parse(raw); if (seen.project === project && Array.isArray(seen.wait)) return seen; } catch { /* from the beginning */ }
  return null;
}

/**
 * The first deployment. The page is also published by the installation itself: only what went out with an approved change counts. A green run may have published nothing (a private project only saves a file, #1306),
 * so its jobs are asked. That is one call more than STEPS_CALLS allows, so one check lists the runs and the next ones ask one run each, the oldest first.
 */
async function findDeploy({ fetch, kv, db }, token, id, project, approvedAt) {
  const [owner, name] = project.split('/');
  const raw = await kv.get(runsKey(id)), seen = readRuns(raw, project);
  const { after, wait: [run, ...rest] } = seen ?? { after: 0, wait: [] };
  if (!run) {
    const found = deployRuns(await successfulRuns(fetch, token, owner, name, PUBLISH_FILE, Date.parse(approvedAt) - RUNS_BEFORE_MS), approvedAt).filter((r) => r.id > after);
    if (found.length) await rememberRuns(kv, id, { project, after, wait: found.slice(0, RUNS_MAX).map((r) => ({ id: r.id, at: new Date(r.created_at).toISOString() })) });
    else if (raw && !seen) await kv.delete(runsKey(id)); // the name of the project before this one is not kept
    return;
  }
  const jobs = await runJobs(fetch, token, owner, name, run.id).catch((err) => { if (err?.status === 404) return []; throw err; }); // a deleted run proves nothing and must not hold the others
  if (!hasPublished(jobs)) { await rememberRuns(kv, id, { project, after: run.id, wait: rest }); return; }
  await saveReached(db, id, 'deploy', run.at);
  await kv.delete(runsKey(id));
}

async function checkNext({ fetch, kv, env, now }) {
  const db = env.INVITES_DB;
  const next = await db.prepare("UPDATE invitations SET checked_at = ?1 WHERE id = (SELECT i.id FROM invitations i JOIN steps s ON s.invitation_id = i.id AND s.step = 'project' AND s.reached_at IS NOT NULL "
    + 'WHERE i.revoked_at IS NULL AND i.redeemed_at >= ?2 ORDER BY i.checked_at, i.id LIMIT 1) RETURNING id').bind(new Date(now).toISOString(), sinceOf(now)).first();
  const project = next && await kv.get(projectKey(next.id));
  if (!project) return;
  const [owner, name] = project.split('/');
  const jwt = await appJwt(env.GH_APP_ID, env.GH_APP_PRIVATE_KEY, Math.floor(now / 1000));
  const installation = await repoInstallation(fetch, jwt, owner, name);
  if (!installation) return; // the app was removed: the name of the project expires by itself
  const token = await installationToken(fetch, jwt, installation.id, name, { issues: 'read', actions: 'read' });
  await rememberProject(kv, next.id, project);
  const { first, weeks } = readLabels(await labelsGiven(fetch, token, owner, name));
  for (const [step, at] of Object.entries(first)) await saveReached(db, next.id, step, at);
  // The row of the running week, also with zeros, says that this check succeeded: `checked_at` above is only an attempt (by this row the page Přehled knows that a zero was measured, T98g #1090).
  const thisWeek = weekOf(now);
  const counted = weeks.some(([week]) => week === thisWeek) ? weeks : [...weeks, [thisWeek, { approved: 0, returned: 0 }]];
  for (const [week, n] of counted) await db.prepare(WEEK_SQL).bind(next.id, week, n.approved, n.returned).run();
  const { results } = await db.prepare("SELECT step, reached_at FROM steps WHERE invitation_id = ?1 AND step IN ('approval', 'deploy') AND reached_at IS NOT NULL").bind(next.id).all();
  const at = Object.fromEntries(results.map((r) => [r.step, r.reached_at]));
  if (!at.approval || at.deploy) return;
  await findDeploy({ fetch, kv, db }, token, next.id, project, at.approval);
}

/** Never throws; one part does not stop the other. */
export async function runStepsCron(ctx) {
  if (!ctx.env.INVITES_DB) return;
  const log = makeLog(ctx.sink, 'cron');
  for (const [work, event] of [[addUp, 'steps-total-failed'], [forgetProjects, 'steps-forget-failed'], ...(invitesOn(ctx.env) ? [[checkNext, 'steps-check-failed']] : [])]) {
    try { await work(ctx); } catch (err) { log(event, { ...(err instanceof GitHubError ? { code: err.code, status: err.status } : {}) }); }
  }
}
