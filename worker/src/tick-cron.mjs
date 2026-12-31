// worker/src/tick-cron.mjs — Cron Trigger of the Worker (T69g, #655): decides whether the dispatcher tick of a project has work and (mode `live` only) starts it
// by `workflow_dispatch`. Default mode is `shadow` = a log line per repository, nothing is started. The app has no Contents permission, so the Worker cannot read
// teamwain.config.json: a project opts in by the label OPT_IN_LABEL, and the work labels below mirror DEFAULT_LABELS of adapters/sessions-github-events/lib/triggers.mjs (a test compares them).
// T24k (#754): anyone can install the public app on hundreds of empty repositories. A run therefore does: (1) some projects already known as opted in (a queue kept with
// the cursor in CURSOR_KEY: owners take turns, a served owner goes to the back), (2) discovery of new ones by the cursor, where every installation gets only its share,
// (3) installations with a saved place continue without a share, then more known projects, with whatever is left. A full list (KNOWN_MAX) switches the priority off, so a project that did not fit is never served worse than without it.
import { CALLS_PER_WATCH, WATCH_LABEL, runnerWatch } from './runner-watch.mjs';
import { MISSING_WRITE, SCHED_OPT_IN_LABEL, runSchedJobs, schedModeOf } from './sched-jobs.mjs';
import { appJwt } from './crypto.mjs';
import { dispatchWorkflow, hasLabel, installationRepos, installationToken, installationTokenAll, listAppInstallations, openIssueCount, repoLabels, workflowExists } from './github.mjs';

export const TICK_FILE = 'dispatch-tick.yml';
export const OPT_IN_LABEL = 'teamwain:tick-worker';
// every language variant of the implementer label (`label.pripraveno` of core/protocol/tokens.mjs: cs, en) + the fixer label; the Worker cannot read the project language
export const WORK_LABELS = Object.freeze(['prompt:pripraveno', 'prompt:ready', 'needs-fix']);
export const HEARTBEAT_H = 6; // at least one tick per 6 h even without work (captain, night tasks)
export const MODES = Object.freeze(['shadow', 'live']);
export const CURSOR_KEY = 'tick:cursor';
const LAST_KEY = (repo) => `tick:last:${repo}`;
const LAST_TTL_S = 2 * 24 * 3600;
// Cloudflare Workers Free: 50 subrequests per invocation. Spent: 1 (list installations) + 2 per installation (token for all repos, list repos)
// + 7 per repository at most (token, workflow, labels list, 3 work labels, dispatch) + CALLS_PER_WATCH for a watched repository (T69d; a watched repo that does not fit is deferred to the next run, see TICK_REST). The loop also checks the calls left, so many small installations stay in budget.
export const SUBREQUEST_BUDGET = 45;
const CALLS_LIST = 1;
const CALLS_PER_INSTALLATION = 2;
const CALLS_PER_REPO = 7;
const TICK_REST = 4; // calls the tick still needs after the labels list (3 work labels + dispatch)
const PAGE = 100; // GitHub page size of installations and repositories
export const MAX_REPOS_PER_RUN = Math.floor((SUBREQUEST_BUDGET - CALLS_LIST - CALLS_PER_INSTALLATION) / CALLS_PER_REPO);
// the known part may use at most KNOWN_BUDGET calls; the rest is the guaranteed discovery share (at least two installations with one repository each)
export const KNOWN_PER_RUN = 3;
const KNOWN_BUDGET = KNOWN_PER_RUN * CALLS_PER_REPO;
export const KNOWN_PER_OWNER = 12; // one owner cannot fill the list
export const KNOWN_MAX = 200;

export const modeOf = (env) => (env?.TICK_CRON_MODE === 'live' ? 'live' : 'shadow'); // anything but exactly `live` is shadow

/** Pure decision: which reason a repository gets, from what was looked up. */
export function decide({ workflow, optedIn, workCount, lastTick, now }) {
  if (!workflow) return 'no-workflow';
  if (!optedIn) return 'not-opted-in';
  if (workCount > 0) return 'work';
  return now - (lastTick || 0) > HEARTBEAT_H * 3600 * 1000 ? 'heartbeat' : 'idle';
}

// cursor `installationPage:installationIndex:repoPage:repoIndex` (pages 1-based, indexes 0-based); anything else starts from the beginning
const START = Object.freeze({ ip: 1, i: 0, rp: 1, j: 0 });
const parseCursor = (raw) => {
  const m = /^(\d{1,4}):(\d{1,4}):(\d{1,4}):(\d{1,4})$/.exec(String(raw ?? ''));
  return m && Number(m[1]) >= 1 && Number(m[3]) >= 1 ? { ip: Number(m[1]), i: Number(m[2]), rp: Number(m[3]), j: Number(m[4]) } : { ...START };
};
const showCursor = (c) => `${c.ip}:${c.i}:${c.rp}:${c.j}`;

const ownerOf = (e) => e.r.split('/')[0].toLowerCase();
const keyOf = (fullName) => String(fullName).toLowerCase();
const validEntry = (e) => Number.isInteger(e?.i) && /^[\w.-]+\/[\w.-]+$/.test(e?.r ?? '');

/**
 * Stored value: the cursor, then optionally a space and JSON `{ c: round, p: [{ i, r, id, b, n }], o: { installationId: [repoOffset, round] } }` (known projects in queue
 * order; position inside installations that did not fit in their share; `n`/`round` = the discovery round that saw the record). One key = no extra KV read or write.
 * A damaged or missing part = no known projects.
 */
export function parseState(raw) {
  const text = String(raw ?? '');
  const cut = text.indexOf(' ');
  const state = { cur: parseCursor(cut < 0 ? text : text.slice(0, cut)), round: 0, known: new Map(), offsets: new Map() };
  if (cut < 0) return state;
  try {
    const data = JSON.parse(text.slice(cut + 1));
    if (Number.isInteger(data?.c)) state.round = data.c;
    for (const e of (Array.isArray(data?.p) ? data.p : []).slice(0, KNOWN_MAX)) if (validEntry(e)) state.known.set(keyOf(e.r), e);
    for (const [id, v] of Object.entries(data?.o ?? {})) if (Number.isInteger(v?.[0]) && v[0] > 0) state.offsets.set(id, v);
  } catch { /* damaged list: discovery only */ }
  return state;
}
// no cap on the offsets: a dropped one restarts its installation from the first repository every round; records of uninstalled apps are removed when a round ends
const showState = ({ cur, round, known, offsets }) => {
  if (!known.size && !offsets.size) return showCursor(cur);
  return `${showCursor(cur)} ${JSON.stringify({ c: round, p: [...known.values()], o: Object.fromEntries(offsets) })}`;
};

/** Pure: the order in which known projects are served. Owners take turns in the order of the queue, so the number of projects of one owner does not delay another. */
export function pickKnown(entries) {
  const byOwner = new Map();
  for (const e of entries) byOwner.set(ownerOf(e), [...(byOwner.get(ownerOf(e)) ?? []), e]);
  const groups = [...byOwner.values()];
  const picks = [];
  for (let k = 0; picks.length < entries.length; k += 1) for (const g of groups) if (g[k]) picks.push(g[k]);
  return picks;
}

/** A served project sends its owner to the back of the queue (itself last), so whoever was not served gets to the front after finitely many runs. */
function toBack(known, key) {
  const served = known.get(key);
  if (!served) return;
  const mine = [...known].filter(([k, e]) => k !== key && ownerOf(e) === ownerOf(served));
  for (const [k, e] of [...mine, [key, served]]) { known.delete(k); known.set(k, e); }
}

/** Deferred projects keep the front of the queue, also when another project of their owner was served. */
function toFront(known, keys) {
  if (!keys.length) return;
  const order = [...keys.map((k) => [k, known.get(k)]), ...[...known].filter(([k]) => !keys.includes(k))];
  known.clear();
  for (const [k, e] of order) known.set(k, e);
}

/** `member` = true: add or refresh the project; false: forget it; undefined (unknown, e.g. an error): keep as it is. */
function remember(known, instId, repo, member, round) {
  const key = keyOf(repo.full_name);
  if (member === false) known.delete(key);
  if (member !== true) return;
  const entry = { i: instId, r: repo.full_name, id: repo.id, b: repo.default_branch, n: round };
  if (!known.has(key) && (known.size >= KNOWN_MAX || [...known.values()].filter((e) => ownerOf(e) === ownerOf(entry)).length >= KNOWN_PER_OWNER)) return;
  known.set(key, entry);
}

async function checkRepo(ctx, jwt, inst, repo, mode, env) {
  const { fetch, kv, now, sink } = ctx;
  const [owner, name] = repo.full_name.split('/');
  const state = {}; // the read token and the labels, filled by tickRepo
  const result = await tickRepo(ctx, jwt, inst, repo, mode, owner, name, state);
  if (state.gone) return { ...result, member: false };
  // T69d: runner watch after the tick decision. Its failure never changes the tick result; a repository without WATCH_LABEL costs no extra call.
  if (!state.token || result.deferred) return result;
  try {
    if (state.noWrite) state.labels = await repoLabels(fetch, state.token, owner, name); // the tick stopped before reading labels: one extra call, only in this failure path
    if (state.labels?.has(WATCH_LABEL)) { // no tick workflow = labels never read = no watch, and no extra call for such a repository
      const writeToken = () => installationToken(fetch, jwt, inst.id, name, { issues: 'write', actions: 'read' });
      await runnerWatch({ fetch, kv, token: state.token, now, mode, sink, writeToken }, owner, name, repo.id);
    }
  } catch (e) { sink.log(`runner-watch ${repo.full_name}: error ${e?.code ?? e?.name ?? 'error'} ${e?.status ?? ''}`.trimEnd()); }
  // T69n2a: periodic jobs instead of `schedule:`. Only with SCHED_OPT_IN_LABEL (labels are known once the tick workflow exists); a failure never changes the tick result.
  try {
    const schedMode = schedModeOf(env);
    if (state.labels && !(schedMode === 'live' && state.noWrite) && ctx.left() > 0) { // no write token = nothing to dispatch with
      const optedIn = state.labels.has(SCHED_OPT_IN_LABEL) || (state.labels.truncated && await hasLabel(fetch, state.token, owner, name, SCHED_OPT_IN_LABEL));
      // the tick token has `actions: write` only when the TICK is live; a live sched needs its own write token (minted lazily by runSchedJobs)
      const writeToken = schedMode === 'live' && mode !== 'live' ? () => installationToken(fetch, jwt, inst.id, name, { issues: 'read', actions: 'write' }) : undefined;
      if (optedIn) await runSchedJobs(ctx, { token: state.token, writeToken, owner, name, repo: repo.full_name, optedIn, mode: schedMode, ref: repo.default_branch || 'main' });
    }
  } catch (e) { sink.log(`sched-jobs ${repo.full_name}: error ${e?.code ?? e?.name ?? 'error'} ${e?.status ?? ''}`.trimEnd()); }
  return { ...result, member: memberOf(state) };
}

// a project stays on the known list while it has the tick workflow and any opt-in label; undefined = could not tell
function memberOf({ workflow, labels, optedIn }) {
  if (workflow === false) return false;
  if (!labels) return undefined;
  if (optedIn || [OPT_IN_LABEL, WATCH_LABEL, SCHED_OPT_IN_LABEL].some((l) => labels.has(l))) return true;
  return labels.truncated ? undefined : false;
}

// GitHub refuses a token for a repository that left the installation (422) or an installation that is gone (404)
const isGone = (e) => e?.code === 'installation-token' && (e.status === 404 || e.status === 422);

async function tickRepo(ctx, jwt, inst, repo, mode, owner, name, state) {
  const { fetch, kv, now, sink } = ctx;
  const perms = { issues: 'read', actions: mode === 'live' ? 'write' : 'read' };
  let token;
  try { token = await installationToken(fetch, jwt, inst.id, name, perms); } catch (e) {
    if (mode === 'live' && (e?.status === 403 || e?.status === 422)) {
      sink.log(`tick-cron ${repo.full_name}: ${MISSING_WRITE}`);
      try { state.token = await installationToken(fetch, jwt, inst.id, name, { issues: 'read', actions: 'read' }); state.noWrite = true; } catch (e2) { state.gone = isGone(e2); } // no read token either: no watch (the watch needs only read)
      return { reason: 'no-token', dispatched: false, failed: true };
    }
    throw e;
  }
  state.token = token;
  const workflow = await workflowExists(fetch, token, owner, name, TICK_FILE);
  state.workflow = workflow;
  if (workflow) state.labels = await repoLabels(fetch, token, owner, name); // one call for both opt-in labels
  if (state.labels?.has(WATCH_LABEL) && ctx.left() < TICK_REST + CALLS_PER_WATCH) return { deferred: true }; // the watch would be skipped: do the whole repository in the next run (the cursor stays)
  const optedIn = workflow && (state.labels.has(OPT_IN_LABEL) || (state.labels.truncated && await hasLabel(fetch, token, owner, name, OPT_IN_LABEL)));
  state.optedIn = optedIn;
  let workCount = 0;
  if (workflow && optedIn) for (const label of WORK_LABELS) workCount += await openIssueCount(fetch, token, owner, name, label);
  const lastTick = Number(await kv.get(LAST_KEY(repo.full_name))) || 0;
  const reason = decide({ workflow, optedIn, workCount, lastTick, now });
  sink.log(`tick-cron ${mode} ${repo.full_name}: ${reason}`);
  if (mode !== 'live' || (reason !== 'work' && reason !== 'heartbeat')) return { reason, dispatched: false };
  try {
    await dispatchWorkflow(fetch, token, owner, name, TICK_FILE, repo.default_branch || 'main');
  } catch (e) {
    sink.log(`tick-cron ${repo.full_name}: ${e?.status === 403 ? MISSING_WRITE : `dispatch failed ${e?.code ?? 'error'} ${e?.status ?? ''}`}`);
    return { reason, dispatched: false, failed: true };
  }
  try { await kv.put(LAST_KEY(repo.full_name), String(now), { expirationTtl: LAST_TTL_S }); } catch { sink.log(`tick-cron ${repo.full_name}: last-tick write failed`); } // the dispatch happened: do not report it as skipped
  return { reason, dispatched: true };
}

/** One Cron run; `spent` = calls that the job before it in the same invocation took (session-cron.mjs). Never throws. Returns `{ mode, checked, dispatched, skipped, nextCursor }`. */
export async function runTickCron({ fetch, kv, env, now, sink, spent = 0 }) {
  const mode = modeOf(env);
  const summary = { mode, checked: 0, dispatched: 0, skipped: 0, nextCursor: showCursor(START) };
  if (!env?.GH_APP_ID || !env?.GH_APP_PRIVATE_KEY || String(env.GH_APP_ID).startsWith('SET_')) { sink.log('tick-cron: GH_APP_ID / GH_APP_PRIVATE_KEY missing, nothing to do'); return summary; }
  let used = spent;
  const counted = (...a) => { if (++used > SUBREQUEST_BUDGET) throw new Error('subrequest-budget'); return fetch(...a); }; // hard stop below Cloudflare's 50
  const left = () => SUBREQUEST_BUDGET - used;
  const ctx = { fetch: counted, kv, now, sink, left };
  let unread = false; // a failed read must not be followed by a write that replaces the list by an empty one
  const state = parseState(await kv.get(CURSOR_KEY).catch(() => { unread = true; return null; }));
  const { known, offsets } = state;
  let { cur, round } = state;
  try {
    const jwt = await appJwt(env.GH_APP_ID, env.GH_APP_PRIVATE_KEY, Math.floor(now / 1000));
    const full = known.size >= KNOWN_MAX; // somebody may not fit: no priority and no shares, every project is walked by the cursor alone
    const seen = new Set(full ? [] : known.keys()); // the known parts serve these; discovery passes them without a call
    const done = new Set();
    const knownCtx = { ...ctx, left: () => Math.min(left(), KNOWN_BUDGET + spent - used) }; // the known part runs first, so the rest of `used` is its own spending
    let repoBudget = MAX_REPOS_PER_RUN;

    const visit = async (runCtx, inst, repo) => { // false = deferred, nothing counted
      const key = keyOf(repo.full_name);
      try {
        const r = await checkRepo(runCtx, jwt, inst, repo, mode, env);
        if (r.deferred) return false;
        remember(known, inst.id, repo, r.member, round);
        if (r.dispatched) summary.dispatched += 1; else summary.skipped += 1;
      } catch (e) {
        if (isGone(e)) known.delete(key);
        summary.skipped += 1; sink.log(`tick-cron ${repo.full_name}: error ${e?.code ?? e?.message ?? 'error'} ${e?.status ?? ''}`);
      }
      summary.checked += 1; repoBudget -= 1; done.add(key);
      return true;
    };
    const deferred = new Set(); // known projects that did not fit: they do not stop the others
    const serveKnown = async (runCtx, max) => {
      const queue = full ? [] : pickKnown([...known.values()].filter((e) => !done.has(keyOf(e.r))));
      let taken = 0;
      for (const e of queue) {
        if (taken >= max || repoBudget <= 0 || runCtx.left() < CALLS_PER_REPO) break;
        if (!(await visit(runCtx, { id: e.i }, { full_name: e.r, id: e.id, default_branch: e.b }))) { deferred.add(keyOf(e.r)); continue; }
        taken += 1;
        toBack(known, keyOf(e.r));
      }
    };

    await serveKnown(knownCtx, KNOWN_PER_RUN);

    const installs = (await listAppInstallations(counted, jwt, cur.ip)) ?? [];
    const share = full ? Infinity : Math.max(1, Math.floor(repoBudget / Math.max(1, installs.length))); // repositories one installation gets in this run
    const listings = new Map(); // `installation:page` → repositories, so the second pass does not ask twice
    const listingKey = (id, rp) => `${id}:${rp}`;
    /** Visits repositories of one installation from `pos`, moving it. Returns `stopped` (run budget), `sliced` (share), `failed` or `done`. */
    const walk = async (inst, pos, limit) => {
      let taken = 0;
      for (;;) { // pages of repositories of this installation
        const key = listingKey(inst.id, pos.rp);
        let repos = listings.get(key);
        if (repoBudget <= 0 || left() < (repos ? 0 : CALLS_PER_INSTALLATION) + CALLS_PER_REPO) return 'stopped'; // continue in the next run
        if (!repos) {
          try { repos = (await installationRepos(counted, await installationTokenAll(counted, jwt, inst.id), pos.rp)).repositories ?? []; } catch (e) { sink.log(`tick-cron: installation skipped ${e?.code ?? 'error'} ${e?.status ?? ''}`); return 'failed'; }
          listings.set(key, repos);
        }
        for (; pos.j < repos.length; pos.j += 1) {
          const repo = repos[pos.j];
          const listed = known.get(keyOf(repo.full_name));
          if (listed) Object.assign(listed, { i: inst.id, id: repo.id, b: repo.default_branch, n: round }); // fresh data for free
          if (seen.has(keyOf(repo.full_name))) continue;
          if (taken >= limit) return 'sliced'; // the rest later
          if (repoBudget <= 0 || left() < CALLS_PER_REPO) return 'stopped';
          if (!(await visit(ctx, inst, repo))) return 'stopped'; // not started: keep the place on this repository
          taken += 1;
        }
        if (repos.length < PAGE) return 'done'; // last page of this installation
        pos.rp += 1; pos.j = 0;
      }
    };
    const place = (id, pos, result, seenIn = round) => { // the saved place inside an installation; an error keeps it
      const at = (pos.rp - 1) * PAGE + pos.j;
      offsets.delete(String(id)); // re-inserted at the end: the second pass takes them in turns
      if (result !== 'done' && at > 0) offsets.set(String(id), [at, seenIn]);
    };
    const resume = (offset) => ({ rp: Math.floor(offset / PAGE) + 1, j: offset % PAGE });
    let stopped = false;
    for (; cur.i < installs.length && !stopped; cur.i += 1, cur.rp = 1, cur.j = 0) {
      const inst = installs[cur.i];
      const offset = offsets.get(String(inst.id))?.[0];
      if (offset && cur.rp === 1 && cur.j === 0) Object.assign(cur, resume(offset));
      const result = await walk(inst, cur, installs.length > 1 ? share : Infinity);
      place(inst.id, cur, result);
      stopped = result === 'stopped';
      if (stopped) break; // keep the position: the loop increment must not skip the rest of this installation
    }
    // what the shares left over goes to installations with a saved place (also of earlier runs), without a share
    const current = stopped ? String(installs[cur.i]?.id) : ''; // the cursor continues this one
    for (const [id, [offset, seenIn]] of [...offsets]) { // `seenIn` stays: only the cursor proves an installation still exists
      if (repoBudget <= 0 || left() < CALLS_PER_REPO) break;
      const pos = resume(offset);
      if (id === current || (!listings.has(listingKey(id, pos.rp)) && left() < CALLS_PER_INSTALLATION + CALLS_PER_REPO)) continue;
      place(id, pos, await walk({ id: Number(id) }, pos, Infinity), seenIn);
    }
    if (!stopped) { // every installation of this page done: next page, or the start when the list ended
      cur = installs.length >= PAGE ? { ip: cur.ip + 1, i: 0, rp: 1, j: 0 } : { ...START };
      if (cur.ip === 1) { // a round ended: what it did not see is uninstalled or gone (the known list only when full, otherwise its own checks remove it)
        for (const [id, v] of offsets) if (v[1] !== round) offsets.delete(id);
        if (full) for (const [key, e] of known) if (e.n !== round) known.delete(key);
        round += 1;
      }
    }
    await serveKnown(ctx, Infinity); // what discovery left unused
    toFront(known, [...deferred].filter((key) => !done.has(key) && known.has(key)));
  } catch (e) { sink.log(`tick-cron: run failed ${e?.code ?? e?.message ?? 'error'}`); }
  summary.nextCursor = showCursor(cur); // saved even after an error, so the same position does not fail every run
  if (unread) sink.log('tick-cron: cursor read failed, not overwritten');
  else try { await kv.put(CURSOR_KEY, showState({ cur, round, known, offsets }), { expirationTtl: LAST_TTL_S }); } catch { sink.log('tick-cron: cursor write failed'); }
  return summary;
}
