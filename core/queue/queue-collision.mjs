// Ported from <upstream> scripts/ops/lib/queue-collision.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Port generalisation: label names (ready / blocked / needs-human) are parameters read from project data by the caller (`collisionLabels` in queue-commands.mjs); `B_CONTEXT` has one source (core/approval/b-approval.mjs).
// FRONTA-BEZ-KOLIZE-1 (#1550): a task whose touches share a file with a PR waiting for a human runs only after that PR is merged.
// Pure functions + one read-only loader (GET only). No issue/PR text reaches the output — only numbers and fixed sentences.
import { touchesCollide } from '#core/risk/risk.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { B_CONTEXT } from '#core/approval/b-approval.mjs';
import { LEGACY_LANGUAGE, translator } from '#core/i18n/index.mjs';

export { B_CONTEXT };
const DEFAULT_READY = 'ready-to-ship';
const DEFAULT_HUMAN = ['ship-blocked', 'needs-human'];

/** Facts for "waiting for a human" on a PR with a blocking label: risk and a successful B tap on the head (GET only; read error = risk B, no tap). */
export async function loadWaitFacts(gh, pr, { riskFn, readyLabel = DEFAULT_READY } = {}) {
  if (!(pr.labels ?? []).includes(readyLabel)) return;
  try { pr.bApproved = ((await gh.call('GET', `/commits/${pr.head.sha}/status`))?.statuses ?? []).some((s) => s.context === B_CONTEXT && s.state === 'success'); } catch { pr.bApproved = false; }
  if (pr.risk === undefined) { try { pr.risk = (await riskFn?.(pr))?.level ?? 'B'; } catch { pr.risk = 'B'; } }
}

/** PRs waiting for the B tap (ready + risk B + no successful tap) or for a human label (blocked / needs-human). */
export function waitingPrs(prs, { readyLabel = DEFAULT_READY, humanLabels = DEFAULT_HUMAN } = {}) {
  const out = [];
  for (const p of prs ?? []) {
    const labels = p.labels ?? [];
    const kind = labels.some((l) => humanLabels.includes(l)) ? 'štítek'
      : labels.includes(readyLabel) && (p.risk ?? 'B') === 'B' && p.bApproved !== true ? 'klepnutí' : null;
    if (kind) out.push({ number: p.number, kind, files: p.files ?? [], refs: parseRefs(p.body ?? '') });
  }
  return out;
}

/** Warnings for one task (meta = { touches, shared }); a PR with `Refs` to this very issue is skipped (it is the task's own). */
export function collisionWarnings(n, meta, waiting, lang = LEGACY_LANGUAGE) {
  const out = [];
  const T = translator(lang);
  for (const w of waiting ?? []) {
    if (w.refs.includes(n)) continue;
    if (touchesCollide(meta?.touches ?? [], w.files, { sharedA: meta?.shared ?? [], sharedB: [] }).length > 0) {
      out.push(T('queue.collision.warn', { n, pr: w.number, kind: T(w.kind === 'klepnutí' ? 'queue.collision.kind.tap' : 'queue.collision.kind.label') })); // `kind` stays the data value of waitingPrs (cs ids)
    }
  }
  return out;
}

/** Summary of the whole queue: rows = [{ runnable, collides }]. */
export function queueSummary(rows, lang = LEGACY_LANGUAGE) {
  const T = translator(lang);
  const free = rows.filter((r) => r.runnable && !r.collides).length;
  const lines = [T('queue.collision.free', { free, total: rows.length })];
  if (free === 0) lines.push(T('queue.collision.stuck'));
  return lines;
}

/** Online loader for `prompt-queue check`: open PRs waiting for a human with their files (complete list, else fail closed = a PR without it is skipped). */
export async function loadWaitingPrs(client, { filesOf, riskFn, readyLabel = DEFAULT_READY, humanLabels = DEFAULT_HUMAN }) {
  const prs = [];
  for (const p of await client.paginate('/pulls?state=open')) {
    const pr = { number: p.number, body: p.body ?? '', labels: (p.labels ?? []).map((l) => l.name ?? l), head: { sha: p.head?.sha } };
    if (!pr.labels.some((l) => [readyLabel, ...humanLabels].includes(l))) continue;
    try { pr.files = await filesOf(p); } catch { continue; }
    await loadWaitFacts(client, pr, { riskFn: () => riskFn(p, pr.files), readyLabel });
    prs.push(pr);
  }
  return waitingPrs(prs, { readyLabel, humanLabels });
}
