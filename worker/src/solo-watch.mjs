// worker/src/solo-watch.mjs — T135 (#1291): does the app of a project still answer? About once an hour one GET (less often with hundreds of apps); after DOWN_AFTER failures in a row ONE task in the project, closed when the app is back.
// Off unless SOLO_WATCH is `on` or `trial` (T284, solo-mode.mjs: only the projects on a list): then nothing is asked, read or written. No new right of the App: labels and tasks (Issues), the successful publication (Actions: read), the list of projects (Metadata).
// A project asks for it by the label WATCH_APP_LABEL, like for the periodic jobs (sched-jobs.mjs); the wizard adds it once (`offerWatch`) and its last page says how to take it off.
// Everything known is in ONE key of KV (the trial has its own): numbers and names of projects, times and the number of the task. Not verified live.
import { appJwt } from './crypto.mjs';
import { closeIssue, createComment, createIssue, getIssue, getRepo, gh, GitHubError, hasLabel, hasSuccessfulRun, installationRepos, installationToken, installationTokenAll, listAppInstallations, openIssues, repoInstallation, repoLabels } from './github.mjs';
import { FORM_LABELS } from './input.mjs';
import { soloAllows, soloMode, soloOnly } from './solo-mode.mjs';
import { appAddress, probe } from './solo-probe.mjs';
import { backText, DOWN_MARK, downIssue, stoppedText } from './solo-text.mjs';

/** Its own Cron Trigger: the first one uses all 50 calls Cloudflare Free allows for one invocation. With the watch off it ends at once. */
export const SOLO_CRON = '3-58/5 * * * *';
export const WATCH_APP_LABEL = 'teamwain:app-watch';
export const DOWN_LABELS = Object.freeze(['teamwain:bug', 'teamwain:app-down']);
export const SOLO_KEY = 'solo:state';
export const TRIAL_KEY = 'solo:trial'; // apart: the place in the round means something else, and `on` later goes on from what it knew
export const SOLO_CALLS = 45;
export const DOWN_AFTER = 3;
export const HOUR_MS = 3600_000;
/** Looks at the apps in one run: fewer while the projects are being gone through. */
export const PROBES = Object.freeze({ most: 37, finding: 25 });
export const APPS_PER_OWNER = 12; // one owner cannot fill the list
export const APPS_MAX = 1500; // each one has its turn well within FORGET_MS, also while the projects are being gone through (PROBES.finding, 12 runs an hour)
const DEPLOY_FILE = 'deploy-pages.yml';
const SLACK_MS = 2 * 60_000; // a run may start a moment earlier than an hour ago
const AT_ONCE = 5; // Cloudflare keeps 6 connections open at once
const FORGET_MS = 6 * HOUR_MS; // failures so far apart are not "in a row" (the watch was off or the server stood)
const ROUND_MS = 24 * HOUR_MS; // how often all projects are gone through: new ones, and those that took the label off
const TRIAL_ROUND_MS = HOUR_MS; // the list is short: a project added to it, or a label taken off, is noticed within an hour
const STALE_MS = 24 * HOUR_MS; // down for longer than this says nothing about what happens now
/** Closings: this many in one run; a refused one waits an hour and is given up after CLOSE_TRIES. */
export const CLOSES = 3;
export const CLOSE_TRIES = 3;
const STATE_TTL_S = 90 * 24 * 3600;
const PAGE = 100;
const CALLS = Object.freeze({ settle: 6, installation: 2, project: 5, listed: 8 });
const FIND_CALLS = 1 + CALLS.installation + CALLS.project; // kept for `find`, so tasks never stop the search for new projects
export const OFFER_MS = 3000;

const isGone = (e) => e?.code === 'installation-token' && (e.status === 404 || e.status === 422);
const ownerOf = (a) => a.r.split('/')[0].toLowerCase();
const why = (e) => `${e?.code ?? e?.name ?? 'error'} ${e?.status ?? ''}`.trimEnd();

/**
 * `apps`: number of a project -> { r: owner/name, i: installation, n: the round that saw it, cs: a Czech project, at: the last look, up: it has answered once, f: failures in a row, s: since when, k: the task, b: back since, t: refused closings, w: no closing before, off: not watched any more }.
 * `cur` = the place in the round that is under way. A damaged value = nothing known: the next round finds the projects again and `raise` finds the open task.
 */
export function parseState(raw) {
  let s = null;
  try { s = JSON.parse(raw ?? 'null'); } catch { /* damaged */ }
  const num = (v) => (Number.isFinite(v) ? v : 0), cur = s?.cur && ['ip', 'i', 'rp', 'j'].every((k) => Number.isInteger(s.cur[k]) && s.cur[k] >= 0) ? s.cur : null;
  const apps = Object.entries(s?.apps ?? {}).filter(([id, a]) => /^\d+$/.test(id) && Number.isInteger(a?.i) && appAddress(a.r)); // the address of whatever is stored is checked here and made again before every look
  return { round: num(s?.round), roundAt: num(s?.roundAt), cur, apps: new Map(apps) };
}
const showState = (s) => JSON.stringify({ round: s.round, roundAt: s.roundAt, cur: s.cur, apps: Object.fromEntries(s.apps) });

/** What one look changes. PURE apart from `a`. Until the app has answered for the first time nothing is a failure: a project may publish only its overview, or nothing yet. */
export function note(a, seen, now) {
  if (now - (a.at ?? 0) > FORGET_MS && !a.k) a.f = 0;
  a.at = now;
  if (seen === 'limited') return;
  if (seen === 'away') { a.up = 0; a.f = 0; if (a.k) a.off = 1; return; }
  if (seen === 'up') { a.up = 1; a.f = 0; if (a.k) a.b = now; return; }
  if (!a.up) return;
  if (!a.f && !a.k) a.s = now;
  a.f = (a.f ?? 0) + 1; a.b = 0;
}

/** Apps of more than a third of the OWNERS do not answer at the same moment: the trouble is on our side or at GitHub, nobody is told. Owners, not apps: one who deletes several projects silences nobody. One owner alone is never "many", otherwise a watch of one or two would stay silent for ever. Reported ones, and those down for more than a day, are known and say nothing about now. */
export function isMass(apps, now) {
  const counted = [...apps].filter((a) => a.up && !a.k && !(a.f > 0 && now - a.s > STALE_MS)), owners = (list) => new Set(list.map(ownerOf)).size, bad = owners(counted.filter((a) => a.f > 0));
  return bad > 1 && bad * 3 > owners(counted);
}

async function look(ctx, apps, most) {
  const due = [...apps].filter(([, a]) => !a.off && ctx.now - (a.at ?? 0) >= HOUR_MS - SLACK_MS).sort(([, a], [, b]) => (a.at ?? 0) - (b.at ?? 0)).slice(0, Math.min(most, ctx.left()));
  for (let n = 0; n < due.length; n += AT_ONCE) await Promise.all(due.slice(n, n + AT_ONCE).map(async ([, a]) => note(a, await probe(ctx.fetch, appAddress(a.r)), ctx.now)));
  return due.map(([id]) => id);
}

const langOf = (a) => (a.cs ? 'cs' : 'en');
/** By the NUMBER of the project: for one deleted and made again under the same name GitHub refuses it. */
const writeToken = async (ctx, id, a) => installationToken(ctx.fetch, await ctx.jwt(), a.i, Number(id), { issues: 'write' });
/** Written by our App (nobody else can have the name `<slug>[bot]`) and begins with our mark. */
const isOurs = (ctx, i) => i?.user?.type === 'Bot' && String(i.user.login).toLowerCase() === `${ctx.slug}[bot]`.toLowerCase() && !i.pull_request && String(i.body ?? '').startsWith(DOWN_MARK);
const openTask = async (ctx, token, owner, name) => (await openIssues(ctx.fetch, token, owner, name, DOWN_LABELS[1])).find((i) => isOurs(ctx, i));
const asked = async (ctx, token, owner, name) => { const labels = await repoLabels(ctx.fetch, token, owner, name); return { labels, on: labels.has(WATCH_APP_LABEL) || (labels.truncated && await hasLabel(ctx.fetch, token, owner, name, WATCH_APP_LABEL)) }; };

/** One task: an open one of ours is taken over (the last run could not write down its number). -> what to log, or null = not watched any more. A renamed project has only moved: its new address must answer first, like that of a new one. */
async function raise(ctx, id, a) {
  const token = await writeToken(ctx, id, a), today = (await gh(ctx.fetch, { token, path: `/repositories/${Number(id)}`, code: 'repo-read' }))?.full_name;
  if (!today) throw new GitHubError('repo-read', 502);
  if (today !== a.r) { Object.assign(a, { r: today, f: 0, up: 0 }); return appAddress(today) ? 'the project has a new name, there is no task' : null; }
  const [owner, name] = a.r.split('/');
  if (!(await asked(ctx, token, owner, name)).on) return null; // taken off since the last round
  const issue = await openTask(ctx, token, owner, name) ?? await createIssue(ctx.fetch, token, owner, name, { ...downIssue({ lang: langOf(a), repo: a.r, url: appAddress(a.r), since: a.s, label: WATCH_APP_LABEL }), labels: [...DOWN_LABELS] });
  a.k = Number(issue?.number) || 0;
  return 'the app is down, there is a task';
}

/** Only an OPEN task of ours is touched; one that is closed already (by a person, or by a run that could not write it down), a deleted one, or another one under that number, is just forgotten. */
async function close(ctx, id, a) {
  const [owner, name] = a.r.split('/'), token = await writeToken(ctx, id, a), task = await getIssue(ctx.fetch, token, owner, name, a.k), ours = task?.state === 'open' && isOurs(ctx, task);
  if (ours) await closeIssue(ctx.fetch, token, owner, name, a.k);
  if (ours) try { await createComment(ctx.fetch, token, owner, name, a.k, a.off ? stoppedText(langOf(a)) : backText(langOf(a), a.s, a.b)); } catch (e) { ctx.log(`the comment could not be written ${why(e)}`); }
  Object.assign(a, { k: 0, b: 0, f: 0, t: 0, w: 0 });
}

/** Tasks of apps that are back or not watched any more, then the new ones: only of apps that failed right now. What does not fit waits: a closing for the next run, a new task for the next look. `spare` = calls left to others. */
async function settle(ctx, apps, looked, spare) {
  const mass = isMass(apps.values(), ctx.now);
  let closes = 0;
  if (mass) ctx.log('many apps do not answer at once, nobody is told');
  const ends = [...apps].filter(([, a]) => a.off || (a.k && a.b)), fresh = mass ? [] : looked.map((id) => [id, apps.get(id)]).filter(([, a]) => !a.off && !a.k && a.f >= DOWN_AFTER);
  for (const [id, a] of [...ends, ...fresh]) {
    const over = a.off || a.k;
    if (over && !a.k) { apps.delete(id); continue; }
    if (ctx.left() < CALLS.settle + spare || (over && (ctx.now < (a.w ?? 0) || closes >= CLOSES))) continue;
    if (over) closes += 1;
    try {
      const done = over ? null : await raise(ctx, id, a);
      if (over) { await close(ctx, id, a); if (a.off) apps.delete(id); ctx.log(`${id}: the task is closed`); } else if (done) ctx.log(`${id}: ${done}`); else apps.delete(id);
    } catch (e) {
      if (isGone(e)) apps.delete(id); // the project or the App in it is gone
      else if (over) {
        a.t = (a.t ?? 0) + 1; a.w = ctx.now + HOUR_MS;
        if (a.t >= CLOSE_TRIES) apps.delete(id); // a project still watched is found again by the next round, with the task
      }
      ctx.log(`${id}: error ${why(e)}`);
    }
  }
}

/** A task whose number was not written down is found by its label and mark, and closed like any other once the app answers. */
async function adopt(ctx, a, token, labels, owner, name) {
  if (a.k || !(labels.has(DOWN_LABELS[1]) || labels.truncated)) return;
  const task = await openTask(ctx, token, owner, name);
  if (task) { a.k = task.number; a.s ||= Date.parse(task.created_at) || ctx.now; }
}

/** One project of the round. */
async function visit(ctx, state, inst, repo) {
  const id = String(repo.id), known = state.apps.get(id), drop = () => { if (known?.k) known.off = 1; else state.apps.delete(id); };
  if (repo.has_pages !== true || repo.archived || repo.disabled || repo.fork || !appAddress(repo.full_name)) { drop(); return; }
  const [owner, name] = repo.full_name.split('/');
  try {
    const token = await installationToken(ctx.fetch, await ctx.jwt(), inst.id, repo.id, { issues: 'read', actions: 'read' });
    const { labels, on } = await asked(ctx, token, owner, name);
    if (!on) { if (known) await adopt(ctx, known, token, labels, owner, name); drop(); return; }
    const seen = { r: repo.full_name, i: inst.id, n: state.round, cs: labels.has('prompt:pripraveno') ? 1 : 0 };
    if (known) { Object.assign(known, seen); await adopt(ctx, known, token, labels, owner, name); return; }
    if (state.apps.size >= APPS_MAX || [...state.apps.values()].filter((a) => ownerOf(a) === owner.toLowerCase()).length >= APPS_PER_OWNER) return;
    if (!await hasSuccessfulRun(ctx.fetch, token, owner, name, DEPLOY_FILE)) return;
    state.apps.set(id, seen);
    await adopt(ctx, seen, token, labels, owner, name);
  } catch (e) { if (isGone(e)) state.apps.delete(id); ctx.log(`${id}: error ${why(e)}`); }
}

/** Goes through the projects from the saved place while there are calls left. A project not seen in two whole rounds is gone. */
async function find(ctx, state) {
  if (!state.cur) { state.cur = { ip: 1, i: 0, rp: 1, j: 0 }; state.round += 1; state.roundAt = ctx.now; }
  const c = state.cur;
  for (;;) {
    if (ctx.left() < FIND_CALLS) return;
    const installs = (await listAppInstallations(ctx.fetch, await ctx.jwt(), c.ip)) ?? [];
    for (; c.i < installs.length; c.i += 1, c.rp = 1, c.j = 0) {
      for (;;) {
        if (ctx.left() < CALLS.installation + CALLS.project) return;
        let repos;
        try { repos = (await installationRepos(ctx.fetch, await installationTokenAll(ctx.fetch, await ctx.jwt(), installs[c.i].id), c.rp)).repositories ?? []; } catch (e) { ctx.log(`installation skipped ${why(e)}`); break; }
        for (; c.j < repos.length; c.j += 1) {
          if (ctx.left() < CALLS.project) return;
          await visit(ctx, state, installs[c.i], repos[c.j]);
        }
        if (repos.length < PAGE) break;
        c.rp += 1; c.j = 0;
      }
    }
    if (installs.length < PAGE) break;
    Object.assign(c, { ip: c.ip + 1, i: 0, rp: 1, j: 0 });
  }
  for (const [id, a] of state.apps) if (a.n < state.round - 1) state.apps.delete(id);
  state.cur = null;
}

/** The round of the trial: each project of the list is asked for by its name. The other projects, and the lists of them, are never read. */
async function findListed(ctx, state, only) {
  if (!state.cur) { state.cur = { ip: 1, i: 0, rp: 1, j: 0 }; state.round += 1; state.roundAt = ctx.now; }
  for (const c = state.cur; c.j < only.length; c.j += 1) {
    if (ctx.left() < CALLS.listed) return;
    const [owner, name] = only[c.j].split('/'), forget = () => { for (const [id, a] of state.apps) if (a.r.toLowerCase() === only[c.j]) state.apps.delete(id); };
    try {
      const inst = await repoInstallation(ctx.fetch, await ctx.jwt(), owner, name);
      const repo = inst && await getRepo(ctx.fetch, await installationToken(ctx.fetch, await ctx.jwt(), inst.id, name, { metadata: 'read' }), owner, name);
      if (!Number.isInteger(repo?.id)) { forget(); ctx.log(`project ${c.j + 1} of the list: the App is not in it`); continue; }
      if (String(repo.full_name).toLowerCase() !== only[c.j]) { forget(); ctx.log(`project ${c.j + 1} of the list has a new name`); continue; } // the new one is not on the list
      await visit(ctx, state, inst, repo);
    } catch (e) { if (isGone(e)) forget(); ctx.log(`project ${c.j + 1} of the list: error ${why(e)}`); }
  }
  state.cur = null;
}

/** One run of the Cron Trigger. Never throws. */
export async function runSoloCron({ fetch, kv, env, now, sink }) {
  const mode = soloMode(env);
  if (mode === 'off') return;
  const log = (line) => sink.log(`solo-watch ${line}`), trial = mode === 'trial', only = trial ? soloOnly(env) : [], key = trial ? TRIAL_KEY : SOLO_KEY;
  if (trial && !only.length) { log('trial: the list is empty'); return; }
  if (['GH_APP_ID', 'GH_APP_PRIVATE_KEY', 'GH_APP_SLUG'].some((k) => !env[k] || String(env[k]).startsWith('SET_'))) { // without the slug our own tasks are not recognised
    log('the app is not set up'); return;
  }
  let used = 0, signed;
  const counted = (...a) => { if (++used > SOLO_CALLS) throw new GitHubError('subrequest-budget'); return fetch(...a); };
  const ctx = { fetch: counted, now, log, slug: env.GH_APP_SLUG, left: () => SOLO_CALLS - used, jwt: () => (signed ??= appJwt(env.GH_APP_ID, env.GH_APP_PRIVATE_KEY, Math.floor(now / 1000))) };
  let state;
  try { state = parseState(await kv.get(key)); } catch { log('what it knows could not be read'); return; } // never replaced by an empty one
  if (trial) for (const [id, a] of state.apps) if (!soloAllows(env, a.r)) state.apps.delete(id); // taken off the list: not even its open task is touched
  const finding = state.cur !== null || now - state.roundAt >= (trial ? TRIAL_ROUND_MS - SLACK_MS : ROUND_MS);
  try {
    await settle(ctx, state.apps, await look(ctx, state.apps, finding ? PROBES.finding : PROBES.most), finding ? FIND_CALLS : 0);
    if (finding) await (trial ? findListed(ctx, state, only) : find(ctx, state));
  } catch (e) { log(`run failed ${why(e)}`); }
  try { await kv.put(key, showState(state), { expirationTtl: STATE_TTL_S }); } catch { log('what it knows could not be written'); }
}

const OFFERED_TTL_S = 365 * 24 * 3600;
const isWebApp = (body) => new RegExp(`^###[ \\t]+${FORM_LABELS.deploy}[ \\t]*\\r?\\n\\s*\\r?\\n[ \\t]*pages[ \\t]*\\r?$`, 'im').test(String(body ?? ''));
/**
 * The wizard has finished a public project with an app for the web: the label is added ONCE, so whoever deletes it is not asked again -> true = the app will be watched and the last page says so. Never throws and never holds the wizard for longer than `ms`: what hangs is dropped and nothing more is written.
 * `readToken` may read labels, `mintWrite(fetch)` makes one that may add them; both are of the App, so they work after the person is signed out.
 */
export async function offerWatch(ctx, what, ms = OFFER_MS) {
  if (!soloAllows(ctx.env, `${ctx.target.owner}/${ctx.target.name}`) || what.repo.private !== false || !isWebApp(what.body)) return false;
  const stop = new AbortController(), { signal } = stop;
  let timer;
  const late = new Promise((done) => { timer = setTimeout(() => { stop.abort(); done(false); }, ms); });
  const fetch = async (url, init) => { signal.throwIfAborted(); return ctx.fetch(url, { ...init, signal }); };
  try { return await Promise.race([offer({ ...ctx, fetch }, what, signal), late]); } finally { clearTimeout(timer); }
}
async function offer({ fetch, kv, target: { owner, name } }, { repo, readToken, mintWrite }, signal) {
  const key = `solo:offered:${repo.id}`;
  try {
    if (await hasLabel(fetch, readToken, owner, name, WATCH_APP_LABEL)) return true;
    if (await kv.get(key)) return false;
    const token = await mintWrite(fetch);
    if (!token || signal.aborted) return false;
    await kv.put(key, '1', { expirationTtl: OFFERED_TTL_S }); // first: a label nobody remembers would come back after it was deleted
    const made = await gh(fetch, { token, method: 'POST', path: `/repos/${owner}/${name}/labels`, body: { name: WATCH_APP_LABEL, color: '0e8a16', description: 'Teamwain checks regularly that the app answers. Delete this label to stop it.' }, code: 'label', allow: [422] });
    return made?.name === WATCH_APP_LABEL;
  } catch { return false; }
}
