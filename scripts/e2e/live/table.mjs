// scripts/e2e/live/table.mjs - T22a (#420): the result table (profile -> job -> state -> link to the run) as markdown, for the issue comment and the job summary. Pure.
import { BEGINNER_COMMENT_MARKER, BEGINNER_QUIET, COMMENT_MARKER, SKIPPED_GATE, SKIPPED_GATE_COMMENT_MARKER } from './constants.mjs';

const MARK = Object.freeze({ success: '✅', failure: '❌', timeout: '⏱️', skipped: '⏭️', cancelled: '🚫', missing: '❓', 'not-green': '⚠️', error: '💥' });
const cell = (s) => String(s ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');

/** @param {{ profile: string, state: string, checks: { workflow: string, job: string, state: string, url: string|null }[], reason?: string }[]} results */
export function buildTable(results, { runUrl, when = new Date(), ref } = {}) {
  const rows = ['| Profile | Job | State | Run |', '|---|---|---|---|'];
  for (const r of results) {
    if (!r.checks.length) { rows.push(`| ${cell(r.profile)} | - | ${MARK[r.state] ?? '?'} ${cell(r.state)}: ${cell(r.reason ?? '')} | - |`); continue; }
    for (const c of r.checks) rows.push(`| ${cell(r.profile)} | ${cell(c.workflow)} / ${cell(c.job)} | ${MARK[c.state] ?? '?'} ${cell(c.state)} | ${c.url ? `[run](${c.url})` : '-'} |`);
  }
  const green = results.filter((r) => r.state === 'success').length;
  const skipped = results.filter((r) => r.state === 'skipped').length;
  // T107: nothing was tested = said as such, never as green
  const head = results.length === skipped ? `⏭️ nothing was tested, ${skipped} skipped` : `${results.every((r) => r.state === 'success' || r.state === 'skipped') ? '✅' : '❌'} ${green}/${results.length - skipped} profiles green${skipped ? `, ${skipped} skipped` : ''}`;
  return [COMMENT_MARKER, `## Live test of the profiles (${when.toISOString().slice(0, 16).replace('T', ' ')} UTC)`, '', head, ...(ref ? [`Pinned teamwain ref: \`${cell(ref)}\``] : []), ...(runUrl ? [`Run: ${runUrl}`] : []), '', ...rows, '', 'Only `success` counts: a skipped job (the profile gate), a missing job and a timeout are never green.'].join('\n');
}

/** T22c (#453): the row for the issue "Živý test": `beginner: install -> preview, X min` (green) or what went wrong. Its own comment marker: it never replaces the table of the profiles. @param {{ state: string, checks: object[], minutes?: number, reason?: string }} r */
export function buildBeginnerTable(r, { runUrl, when = new Date(), ref } = {}) {
  const took = Number.isFinite(r.minutes) ? `${r.minutes.toFixed(1)} min` : 'n/a';
  const head = r.state === 'success' ? `✅ beginner: install → preview, ${took}` : `❌ beginner: ${r.state}${r.reason ? ` (${cell(r.reason)})` : ''}, after ${took}`;
  const rows = ['| Step | Job | State | Run |', '|---|---|---|---|', ...r.checks.map((c) => `| ${c.workflow === 'teamwain-bootstrap.yml' ? 'install' : c.workflow === BEGINNER_QUIET.workflow ? 'first push' : 'preview'} | ${cell(c.workflow)} / ${cell(c.job)} | ${MARK[c.state] ?? '?'} ${cell(c.state)} | ${c.url ? `[run](${c.url})` : '-'} |`)];
  return [BEGINNER_COMMENT_MARKER, `## Live test of the beginner (${when.toISOString().slice(0, 16).replace('T', ' ')} UTC)`, '', head, ...(ref ? [`Pinned teamwain ref: \`${cell(ref)}\``] : []), ...(runUrl ? [`Run: ${runUrl}`] : []), '', ...(r.checks.length ? rows : []), '', 'Measured from the push of the template to the end of the first Pages build (polling: the end is known to within a minute). Without AI: no Claude session runs (tokens, an account of the user); the install, the setup and the first build are what is proved.', 'Only `success` counts.'].join('\n');
}

/** T30 (#482): the row for the issue "Živý test": does a job skipped by the profile gate keep a REQUIRED check green? Its own comment marker. A scenario without the right to make a ruleset is `skipped` with the reason, not red. @param {{ state: string, checks: object[], minutes?: number, reason?: string }} r */
export function buildSkippedGateTable(r, { runUrl, when = new Date(), ref } = {}) {
  const head = r.state === 'success' ? `✅ skipped-gate: a skipped job keeps the required check \`${SKIPPED_GATE.requiredCheck}\` green, the PR is mergeable`
    : r.state === 'skipped' ? `⏭️ skipped-gate: skipped (${cell(r.reason)})` : `❌ skipped-gate: ${r.state}${r.reason ? ` (${cell(r.reason)})` : ''}`;
  const rows = ['| Case | Job | State | Run |', '|---|---|---|---|', ...r.checks.map((c) => `| ${cell(c.job)} | ${cell(c.workflow)} | ${MARK[c.state] ?? '?'} ${cell(c.state)}${c.reason ? `: ${cell(c.reason)}` : ''} | ${c.url ? `[run](${c.url})` : '-'} |`)];
  return [SKIPPED_GATE_COMMENT_MARKER, `## Live test of the skipped job (${when.toISOString().slice(0, 16).replace('T', ' ')} UTC)`, '', head, ...(ref ? [`Pinned teamwain ref: \`${cell(ref)}\``] : []), ...(runUrl ? [`Run: ${runUrl}`] : []), '', ...(r.checks.length ? rows : []), '', 'Scratch repository only: a ruleset requires the check, a PR changes README, the ruleset, the PR and the variable are removed afterwards. Only `success` counts; "0 minutes" of the second case is read from the skipped `profile` job (no runner), the billing page is not part of the API.'].join('\n');
}
