// Ported from <upstream> scripts/release/lib/flake-hunt.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — DLUH-125 (#1183): the night hunt for flaky checks (3× check:full over the default branch).
// Library part (pure, no network, no processes); the CLI is cli/flake-hunt.mjs. Port: the ready label is a parameter (`labels.ready` of the release-train data), not the literal `ready-to-ship`.
//
// WHY: on 12. 11. 2026 the train stood ~4 h on two flaky checks that showed up only in the batch gate. This looks for them ahead of time.
// Pure logic: the evaluation of three runs, the text of the message and the decision to skip the run.

/** Jméno pro běh bez čitelného výsledku (fail closed: bez výsledku není zelená). */
export const NO_RESULT = 'běh bez výsledku';

const FAILED_RE = /^\s*❌ (.+?) \(\d+(?:\.\d+)? s\)\s*$/u;
const FLAKY_RE = /⚠️ NESTABILNÍ: (.+?) padla, při opakování prošla/u;
const RESULT_RE = /^\s*(✅|❌) /u;

/**
 * Výstup jednoho běhu `check:full` → { failed: [jméno], flaky: [jméno] }.
 * Bez jediného řádku ✅ / ❌ (prázdný, nečitelný, spadlé před kontrolami) je to `failed: [NO_RESULT]`.
 */
export function parseRunOutput(out, code = 0) {
  const lines = typeof out === 'string' ? out.split('\n') : [];
  const failed = [], flaky = [];
  for (const l of lines) {
    const f = FAILED_RE.exec(l);
    if (f) failed.push(f[1]);
    const k = FLAKY_RE.exec(l);
    if (k) flaky.push(k[1]);
  }
  const hasResult = lines.some((l) => RESULT_RE.test(l));
  if (!hasResult || (code !== 0 && failed.length === 0)) return { failed: [NO_RESULT], flaky };
  return { failed: [...new Set(failed)], flaky: [...new Set(flaky)] };
}

/**
 * Vyhodnocení běhů. `runs` = pro každý běh { failed: [jméno], flaky: [jméno] } (null / nečitelné = bez výsledku).
 * Padlá v některých, ne ve všech během = nestabilní; padlá ve všech = červená; hláška NESTABILNÍ = nestabilní.
 * @returns { flaky: [jméno], red: [jméno], green: boolean }
 */
export function classifyRuns(runs) {
  const list = Array.isArray(runs) ? runs : [];
  if (!list.length) return { flaky: [], red: [NO_RESULT], green: false };
  const failCount = new Map();
  const flaky = new Set();
  for (const r of list) {
    const ok = r && Array.isArray(r.failed) && Array.isArray(r.flaky);
    const failed = ok ? r.failed : [NO_RESULT];
    for (const n of new Set(failed)) failCount.set(n, (failCount.get(n) ?? 0) + 1);
    if (ok) for (const n of r.flaky) flaky.add(n);
  }
  const red = new Set();
  for (const [name, count] of failCount) {
    if (name === NO_RESULT || count === list.length) red.add(name);
    else flaky.add(name);
  }
  for (const n of red) flaky.delete(n);
  return { flaky: [...flaky].sort(), red: [...red].sort(), green: flaky.size === 0 && red.size === 0 };
}

const clip = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

/** Message for the notify channel (only check names + run link, nothing from test output); null = nothing to report. */
export function huntMessage({ flaky, red }, runUrl = '') {
  if (!flaky.length && !red.length) return null;
  const head = red.length ? '🔴 Noční lov: kontroly padají ve všech 3 během' : '🟡 Noční lov: nalezeny nestabilní kontroly';
  const lines = [head];
  if (red.length) lines.push(`červené: ${red.map(clip).join(', ')}`);
  if (flaky.length) lines.push(`nestabilní: ${flaky.map(clip).join(', ')}`);
  lines.push('→ řekni Chatu: zadání opravy testu');
  if (runUrl) lines.push(runUrl);
  return lines.join('\n');
}

/** Souhrn běhu (Markdown). */
export function huntSummary({ flaky, red, green }, n) {
  const verdict = green ? `✅ ${n}× zelené` : `${red.length ? '🔴' : '🟡'} nestabilní: ${flaky.length}, červené: ${red.length}`;
  return `### Noční lov nestabilit — ${verdict}\n\n- běhů: ${n}\n- nestabilní: ${flaky.join(', ') || '—'}\n- červené: ${red.join(', ') || '—'}\n`;
}

/**
 * Should the night run be skipped so that it does not hold up the captain? `prs` = open PRs ([{ labels: [{name}|name] }]), `runs` = running / waiting runs of the captain and the window workflow
 * (lists of workflow_runs), `readyLabel` = the label of a PR that is ready to ship, `workflows` = the two file names (texts only).
 * An unreadable input (null) = skip (fail safe: the hunt is not more important than the train). A missing ready label = skip as well (fail closed: never guess a label).
 */
export function skipReason({ prs, runs, readyLabel, workflows = [] }) {
  if (!Array.isArray(prs) || !Array.isArray(runs) || typeof readyLabel !== 'string' || !readyLabel) return 'stav GitHubu nečitelný';
  const ready = prs.some((p) => (p?.labels ?? []).some((l) => (typeof l === 'string' ? l : l?.name) === readyLabel));
  if (ready) return `otevřené PR se štítkem ${readyLabel}`;
  if (runs.length) return `běží ${workflows.length ? workflows.join(' nebo ') : 'kapitán nebo okno'}`;
  return null;
}
