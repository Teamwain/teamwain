// worker/src/runner-watch.mjs — runner watch of the Cron Trigger (T69d, #663): a queued job that wants a `self-hosted` runner and waits >= STUCK_MIN minutes means the
// server with the runners is down. A project opts in by the label WATCH_LABEL. Shadow mode (default) only logs `runner-watch shadow owner/repo: open|close|none (N)`.
// Live mode opens ONE issue labelled ALERT_LABEL and closes it after CLOSE_AFTER empty checks in a row. State per repository id lives in KV (issue number, time, empty counter),
// so a dropped label or a manually closed issue never makes a duplicate; a new alert waits COOLDOWN_H after the last one. Reads runs (queued + in_progress) and jobs (Actions: read);
// never /actions/runners (needs Administration). The Worker changes no configuration (no Contents permission). Calls: 2 runs + MAX_RUNS jobs + alerts + token + 2 writes = CALLS_PER_WATCH.
import { closeIssue, createIssue, openIssues, runJobs, workflowRuns } from './github.mjs';

export const WATCH_LABEL = 'teamwain:runner-watch';
export const ALERT_LABEL = 'teamwain:runner-down';
export const STUCK_MIN = 30; // a queued self-hosted job waits at least this long
export const MAX_RUNS = 3; // runs whose jobs are read (queued and in_progress alternate)
export const CLOSE_AFTER = 2; // consecutive empty checks before the alert is closed
export const COOLDOWN_H = 6; // a new alert comes at the earliest this long after the last one
export const CALLS_PER_WATCH = 9;
const STATE_TTL_S = 90 * 24 * 3600;
const MIN_MS = 60 * 1000;
export const stateKey = (repoId) => `runner-watch:${repoId}`;

/** Number of queued jobs asking for a self-hosted runner for at least STUCK_MIN minutes. Hosted labels (ubuntu-*, windows-*, macos-*) never count. */
export function stuckSelfHosted(jobs, now) {
  return (jobs ?? []).filter((j) => j?.status === 'queued'
    && Array.isArray(j.labels) && j.labels.some((l) => String(l).toLowerCase() === 'self-hosted')
    && now - Date.parse(j.created_at) >= STUCK_MIN * MIN_MS).length;
}

/** Pure decision: open one alert (not while one is open or cooling down), close it after CLOSE_AFTER empty checks in a row, or nothing. */
export function watchDecision({ stuck, alertOpen, emptyChecks = 0, coolingDown = false }) {
  if (stuck > 0) return alertOpen || coolingDown ? 'none' : 'open';
  return alertOpen && emptyChecks >= CLOSE_AFTER ? 'close' : 'none';
}

/** Alert text (cs): verdict first, then the actions. No runner names, tokens or log content. */
export function alertIssue(stuck) {
  return {
    title: 'Server s runnery neodpovídá',
    body: `**Server s runnery neodpovídá — ${stuck} jobů čeká ve frontě déle než ${STUCK_MIN} min.**\n\n`
      + '- Zkontroluj server: `systemctl status` služby runneru (viz `docs/servery.md`).\n'
      + '- Dočasně přepni `runners.*` v `teamwain.config.json` na hosted (`ubuntu-24.04`); hosted minuty stojí peníze.\n'
      + '- Worker sám nic nepřepíná. Toto upozornění se zavře samo, až fronta zmizí.\n',
  };
}

const parseState = (raw) => {
  try { const r = JSON.parse(raw); return r && Number.isInteger(r.issue ?? 0) ? { issue: r.issue ?? null, at: Number(r.at) || 0, empty: Number(r.empty) || 0, closed: r.closed === true } : null; } catch { return null; }
};

/** Runs older than STUCK_MIN in both active statuses, alternating queued / in_progress, at most MAX_RUNS. */
async function oldRuns(ctx, owner, name) {
  const { fetch, token, now } = ctx;
  const before = now - STUCK_MIN * MIN_MS;
  const lists = [await workflowRuns(fetch, token, owner, name, 'queued', before), await workflowRuns(fetch, token, owner, name, 'in_progress', before)]
    .map((l) => l.filter((r) => before >= Date.parse(r.created_at)));
  const out = [];
  for (let k = 0; out.length < MAX_RUNS && (k < lists[0].length || k < lists[1].length); k += 1) for (const l of lists) if (l[k] && out.length < MAX_RUNS) out.push(l[k]);
  return out;
}

/**
 * One watch of one repository (`repoId` keys the KV state). `ctx` = { fetch, kv, token (read), now, mode, sink, writeToken() }; the caller checked the budget and WATCH_LABEL.
 * Returns the decision, or null on an error. Never throws: an error is logged with its code (or name) and status only, never a message or body.
 */
export async function runnerWatch(ctx, owner, name, repoId) {
  const { fetch, kv, token, now, mode, sink } = ctx;
  const full = `${owner}/${name}`;
  try {
    const rec = parseState(await kv.get(stateKey(repoId)).catch(() => null));
    let stuck = 0;
    for (const run of await oldRuns(ctx, owner, name)) stuck += stuckSelfHosted(await runJobs(fetch, token, owner, name, run.id), now);
    const alerts = await openIssues(fetch, token, owner, name, ALERT_LABEL);
    const alertOpen = (rec !== null && !rec.closed) || alerts.length > 0;
    const emptyChecks = stuck === 0 ? (rec?.empty ?? 0) + 1 : 0;
    const decision = watchDecision({ stuck, alertOpen, emptyChecks, coolingDown: rec !== null && now - rec.at < COOLDOWN_H * 3600 * 1000 });
    sink.log(`runner-watch ${mode} ${full}: ${decision} (${stuck})`);
    if (mode !== 'live') return decision;
    const put = (v) => kv.put(stateKey(repoId), JSON.stringify(v), { expirationTtl: STATE_TTL_S }).catch(() => sink.log(`runner-watch ${full}: state write failed`));
    if (decision === 'open') {
      const made = await createIssue(fetch, await ctx.writeToken(), owner, name, { ...alertIssue(stuck), labels: [ALERT_LABEL] });
      await put({ issue: Number(made?.number) || null, at: now, empty: 0, closed: false });
    } else if (decision === 'close') {
      const numbers = [...new Set([...alerts.map((a) => a.number), rec?.issue].filter(Boolean))].slice(0, 2);
      const writeToken = await ctx.writeToken();
      for (const n of numbers) await closeIssue(fetch, writeToken, owner, name, n);
      await put({ issue: rec?.issue ?? null, at: rec?.at ?? now, empty: 0, closed: true });
    } else if (alertOpen && (stuck > 0 ? (rec?.empty ?? 0) > 0 : true)) { // keep the empty counter (and the alert's identity) in KV
      await put({ issue: rec?.issue ?? alerts[0]?.number ?? null, at: rec?.at ?? now, empty: emptyChecks, closed: false });
    }
    return decision;
  } catch (e) {
    sink.log(`runner-watch ${full}: error ${e?.code ?? e?.name ?? 'error'} ${e?.status ?? ''}`.trimEnd());
    return null;
  }
}
