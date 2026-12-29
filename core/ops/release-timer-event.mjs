// Ported from <upstream> deploy/server/release-timer/dispatch.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — the "captain on event" part
// (SAMOCHOD-10 #1161, VLAK-SAMOOPRAVA-1 #1527, TG-NEODESLANO-1 #1537, TAP-RYCHLEJI-1 #1549). Only GET calls; the text of a PR never goes anywhere (numbers, labels and times only).
// Port generalisation: the context object `ctx` carries everything that was module state upstream (api, repo, now, train data, workflow names, ticks, the notify channel).
// ctx = { r: githubReader, api, repo, base (URL of the captain workflow), train (release-train data), wf: { blockers }, now: Date, values: timerValues, notify(text, { silent }), brief(text), log }
import { B_CONTEXT, captainEventDue, captainEventGate, eligiblePr } from '#core/train/captain-event.mjs';
import { findBusyRun, inQuietHours, pragueNow, tapRequested } from '#core/train/window.mjs';
import { BASE_LOOKBACK_H, RETRY_GAP_MIN, UNSENT_DESCRIPTION, UNSENT_GAP_MIN, UNSENT_MAX_RETRIES } from './release-timer-config.mjs';

export const sinceDay = (now) => new Date(now.getTime() - BASE_LOOKBACK_H * 3600 * 1000).toISOString().slice(0, 10);
export const ageMin = (now, iso) => Math.round((now.getTime() - Date.parse(iso)) / 60000);
const notDry = (run) => !/\bdry-run\b/.test(String(run?.display_title ?? ''));

/** Runs of every hourly blocker workflow since yesterday (the window and the merge of workflow PRs). */
export async function blockerRuns(ctx) {
  const out = [];
  for (const wf of ctx.wf.blockers) out.push(...await ctx.r.runsOf(`${ctx.api}/repos/${ctx.repo}/actions/workflows/${wf}/runs?per_page=100&created=${encodeURIComponent(`>=${sinceDay(ctx.now)}`)}`));
  return out;
}

/**
 * VLAK-SAMOOPRAVA-1 (#1527): repeat the last live captain run that ended cancelled or with `STOP (master|head)`? GET only; an error = no.
 * POUCENI(#1527): a STOP of master after the hourly gate and lost slots = 2 h without a merge; repeat on the event instead of waiting for the next slot.
 */
export async function retryStopped(ctx, captain, prs) {
  const { now, train } = ctx;
  if (inQuietHours(pragueNow(now, train.timezone), train)) return { due: false, reason: 'quietHours — the hourly slot takes the stopped batch' };
  if (!prs.length) return { due: false, reason: 'no PR ready to ship' };
  const last = captain.filter((r) => r?.status === 'completed' && notDry(r)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (!last || !Number.isFinite(Date.parse(last.created_at))) return { due: false, reason: 'no finished live captain run' };
  const age = ageMin(now, last.created_at);
  const id = Number(last.id) || '?';
  if (age < RETRY_GAP_MIN) return { due: false, reason: `the last run ${id} started ${age} min ago < ${RETRY_GAP_MIN} min` };
  let why = last.conclusion === 'cancelled' ? 'cancelled' : null;
  if (!why) {
    const job = (await ctx.r.jobsOf(last.id)).find((j) => /Sloučení dávky|Batch - merge|Slots, merge/.test(String(j?.name ?? '')) && j.status === 'completed');
    if (!job) return { due: false, reason: `run ${id} has no finished merge job` };
    why = /🟠 STOP \((master|head)\)/.exec(await ctx.r.jobLog(job.id))?.[0] ?? null;
  }
  if (!why) return { due: false, reason: `the last run ${id} did not stop (nothing to repeat)` };
  return { due: true, reason: `repeat of a stopped batch — run ${id} ${why}; waiting ${prs.map((p) => `#${p.number}`).join(', ')}` };
}

/**
 * TG-NEODESLANO-1 (#1537): heads of PRs ready to ship with an unsent request. A try = the UNSENT status on the head or a live captain run after the last one
 * (a run that sent the request turns the status to pending; a run that neither sent nor tried counts too — otherwise the dispatch would repeat forever).
 * @returns [{ number, retries, lastTry (ms), attempt }]
 */
export function unsentState(ctx, prs, captain) {
  const { train } = ctx;
  const inTap = (t) => tapRequested({ go: true, window: 'event', target: pragueNow(new Date(t), train.timezone).hhmm }, train);
  const out = [];
  for (const p of prs) {
    const latest = p.bStatuses?.[0];
    if (latest?.state !== 'error' || latest.description !== UNSENT_DESCRIPTION || latest.creator?.login !== 'github-actions[bot]') continue;
    const failedAt = Date.parse(latest.created_at);
    if (!Number.isFinite(failedAt)) continue;
    // A try counts only for a run inside riskB.tapSlots (since TAP-RYCHLEJI-1 #1549 they cover the whole day, so the nightly hourly runs count; the alert is silent in quietHours).
    const after = captain.filter((r) => notDry(r) && Date.parse(r?.created_at) > failedAt && inTap(Date.parse(r.created_at))).map((r) => Date.parse(r.created_at));
    const failures = p.bStatuses.filter((st) => st?.state === 'error' && st.description === UNSENT_DESCRIPTION).length;
    const retries = failures - 1 + after.length;
    out.push({ number: p.number, retries, lastTry: Math.max(failedAt, ...after), attempt: retries + 1 });
  }
  return out;
}

/** Start the captain for an unsent request? Only in the hours of tapSlots, at most once per UNSENT_GAP_MIN per head, at most UNSENT_MAX_RETRIES times. */
export function unsentDue(ctx, unsent) {
  if (!unsent.length) return { due: false, reason: 'none' };
  const p = pragueNow(ctx.now, ctx.train.timezone);
  if (!tapRequested({ go: true, window: 'event', target: p.hhmm }, ctx.train)) return { due: false, reason: `${p.hhmm} is outside riskB.tapSlots (the captain would not send the request)` };
  const since = (u) => Math.round((ctx.now.getTime() - u.lastTry) / 60000);
  const ready = unsent.filter((u) => u.retries < UNSENT_MAX_RETRIES && since(u) >= UNSENT_GAP_MIN);
  if (!ready.length) return { due: false, reason: unsent.map((u) => `#${u.number} ${u.retries >= UNSENT_MAX_RETRIES ? 'exhausted' : `try ${since(u)} min ago < ${UNSENT_GAP_MIN} min`}`).join(', ') };
  return { due: true, reason: `unsent approval request — not sent → captain (${ready.map((u) => `#${u.number} try ${u.attempt}`).join(', ')})` };
}

/** After UNSENT_MAX_RETRIES repeats one alert: in the first tick of the timer at which the next repeat would be due (no state on disk). */
export async function unsentAlert(ctx, unsent) {
  const { now, values, train } = ctx;
  const ticks = values.captainEventMinutes;
  const prevTick = (() => {
    const m = Math.floor(now.getTime() / 60000);
    const back = [...ticks.map((t) => t - 60), ...ticks].filter((t) => t < (m % 60)).pop();
    return (m - (m % 60) + back) * 60000;
  })();
  for (const u of unsent) {
    const due = u.lastTry + UNSENT_GAP_MIN * 60000;
    if (u.retries < UNSENT_MAX_RETRIES || !(now.getTime() >= due && prevTick < due)) continue;
    await ctx.notify(`🟠 The approval request for #${Number(u.number)} cannot be sent from GitHub (${UNSENT_MAX_RETRIES} repeats) → start the captain by hand: Actions → ${ctx.workflows.captain} → Run workflow (source=manual, dry_run=false)\nhttps://github.com/${ctx.repo}/pull/${Number(u.number)}`, 'unsent request', { silent: inQuietHours(pragueNow(now, train.timezone), train) });
  }
}

/** Open PRs ready to ship (+ their ready label time and B statuses). `events: false` skips the label events (the alert path). */
export async function readPrs(ctx, { events: withEvents = true } = {}) {
  const { r, api, repo, train } = ctx;
  const prs = [];
  for (const p of await r.getAll(`${api}/repos/${repo}/pulls?state=open&per_page=100`)) {
    const cand = { number: p.number, labels: (p.labels ?? []).map((l) => l?.name) };
    const sha = p.head?.sha;
    if (!eligiblePr(cand, train) || !Number.isInteger(p.number) || !/^[0-9a-f]{40}$/.test(sha ?? '')) continue;
    const evs = withEvents ? await r.getAll(`${api}/repos/${repo}/issues/${p.number}/events?per_page=100`) : [];
    const readyAt = evs.filter((e) => e?.event === 'labeled' && e.label?.name === train.labels.ready).map((e) => e.created_at).filter((t) => typeof t === 'string').sort().at(-1) ?? null;
    const statuses = (await r.getJson(`${api}/repos/${repo}/commits/${sha}/statuses?per_page=100`)).body;
    const bs = Array.isArray(statuses) ? statuses.filter((st) => st?.context === B_CONTEXT) : []; // GitHub returns the newest first
    prs.push({ ...cand, readyAt, bApprovalAt: bs[0]?.state === 'success' ? bs[0].created_at : null, bStatuses: bs });
  }
  return prs;
}

/** Should the captain start on an event? Never throws: a read error = nothing (fail closed, the hourly slot is the backup). */
export async function evaluateEvent(ctx) {
  const { r, base, now, train } = ctx;
  try {
    const captain = await r.runsOf(`${base}/runs?per_page=100`);
    const blockers = await blockerRuns(ctx);
    const gate = captainEventGate({ runs: { captain, blockers }, now, config: train });
    if (!gate.ok) {
      // The alert must not wait for the gate (the edge of a slot / window or a blocker holds it shut exactly in the tick that should send it). A running or waiting captain: PRs are not read.
      if (!findBusyRun(captain)) {
        try { await unsentAlert(ctx, unsentState(ctx, await readPrs(ctx, { events: false }), captain)); } catch (err) { ctx.log.error(`dispatch: unsent requests cannot be checked (${ctx.brief(err.message)})`); }
      }
      return { due: false, reason: gate.reason };
    }
    const prs = await readPrs(ctx);
    const unsent = unsentState(ctx, prs, captain);
    await unsentAlert(ctx, unsent);
    const d = captainEventDue({ prs, runs: { captain, blockers }, now, config: train });
    if (d.due) return d;
    const rt = await retryStopped(ctx, captain, prs);
    if (rt.due) return rt;
    const u = unsentDue(ctx, unsent);
    return u.due ? u : { due: false, reason: `${d.reason}; repeat: ${rt.reason}; unsent: ${u.reason}` };
  } catch (err) {
    return { due: false, reason: `reading GitHub failed (${ctx.brief(err.message)}) — fail closed` };
  }
}
