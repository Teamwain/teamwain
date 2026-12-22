// core/team/render.mjs — the text of the team report (T8e): every sentence from the catalog (`team.*`), the structure here. PURE.
import { translator } from '#core/i18n/index.mjs';
import { QUEUE_STATES } from './constants.mjs';

const when = (iso) => (iso ? iso.slice(0, 16).replace('T', ' ') : '?');
const list = (xs) => xs.join(', ');

/** @param {object} report result of analyze() @param {string} lang `en` | `cs` @returns {string[]} lines */
export function renderReport(report, lang) {
  const T = translator(lang);
  const out = [T('team.title', { repo: report.repo, ownerType: T(`team.ownerType.${report.ownerType}`) }), ''];

  out.push(T('team.section.people'));
  if (report.people.length === 0) out.push(`  ${T('team.people.none')}`);
  for (const p of report.people) out.push(`  ${p.login} — ${p.role ?? T('team.people.noAccess')} — ${p.actor ? T('team.people.actor') : T('team.people.notActor')}`);
  if (report.repoTeams.length) out.push(`  ${T('team.people.teams', { teams: list(report.repoTeams.map((x) => `${x.slug} (${x.permission})`)) })}`);

  out.push('', T('team.section.work'));
  for (const s of QUEUE_STATES) {
    const items = report.work.byState[s];
    if (!items.length) continue;
    out.push(`  ${T(`team.state.${s}`)}: ${items.length}`);
    for (const i of items) out.push(`    #${i.number} ${i.title} (${i.author}${i.assignees.length ? ` → ${list(i.assignees)}` : ''})`);
  }
  const { runs } = report.work.running;
  out.push(`  ${T('team.work.running', { issues: report.work.running.issues.length, runs: runs.length })}`);
  for (const r of runs) out.push(`    ${r.name} (${r.actor}, ${r.event}) #${r.id}`);
  if (report.work.pulls.length === 0) out.push(`  ${T('team.work.noPulls')}`);
  for (const p of report.work.pulls) {
    const waits = p.waitsOn.who.length ? `${T(`team.waits.${p.waitsOn.kind}`)} ${list(p.waitsOn.who)}` : T(`team.waits.${p.waitsOn.kind}`);
    const verdict = p.verdict ? T(p.verdict.current ? 'team.verdict.current' : 'team.verdict.stale', { by: p.verdict.by, line: p.verdict.line, at: when(p.verdict.at) }) : T('team.verdict.none');
    out.push(`  PR #${p.number} ${p.title} — ${T('team.work.pullRow', { author: p.author, waits, verdict })}`);
  }

  out.push('', T('team.section.approvals'));
  const ok = report.approvals.lastChatOk;
  out.push(`  ${ok ? T('team.approvals.lastChatOk', { pr: ok.pr, by: ok.by, at: when(ok.at), current: ok.current ? T('team.approvals.currentHead') : '' }).trim() : T('team.approvals.noChatOk')}`);
  if (report.approvals.recent.length === 0) out.push(`  ${T('team.approvals.noDeploy')}`);
  for (const a of report.approvals.recent) out.push(`  ${T('team.approvals.deploy', { run: a.run, name: a.name, by: a.by, state: a.state, environments: list(a.environments), at: when(a.at) })}`);
  for (const w of report.approvals.waiting) out.push(`  ${T('team.approvals.waiting', { run: w.id, name: w.name, actor: w.actor })}`);

  out.push('', T('team.section.environments'));
  if (report.environments.length === 0) out.push(`  ${T('team.env.none')}`);
  for (const e of report.environments) {
    const who = e.reviewers.map((r) => (r.type === 'Team' ? T('team.env.team', { slug: r.slug, members: r.members ? list(r.members) : T('team.env.membersUnknown') }) : r.login));
    out.push(`  ${e.name}: ${who.length ? list(who) : T('team.env.noReviewer')}`);
  }

  out.push('', T('team.section.usage', { days: report.usage?.days ?? 7 }));
  if (!report.usage?.known) out.push(`  ${T('team.usage.unknown')}`);
  else if (report.usage.rows.length === 0) out.push(`  ${T('team.usage.none', { days: report.usage.days })}`);
  for (const u of report.usage?.rows ?? []) {
    const models = Object.entries(u.models).sort(([a], [b]) => a.localeCompare(b)).map(([m, n]) => `${m} ${n}`);
    out.push(`  ${u.requester ?? T('team.usage.noRequester')} — ${u.account ?? T('team.usage.noAccount')} — ${T('team.usage.row', { sessions: u.sessions, models: list(models), tokens: u.tokens === null ? T('team.usage.tokensUnknown') : u.tokensKnown < u.sessions ? T('team.usage.tokensPartial', { tokens: u.tokens, known: u.tokensKnown, sessions: u.sessions }) : u.tokens })}`);
  }

  out.push('', T('team.section.findings'));
  if (report.findings.length === 0) out.push(`  ${T('team.findings.none')}`);
  for (const f of report.findings) out.push(`  ${f.severity === 'error' ? '✗' : '⚠'} ${T(`team.finding.${f.id}`, f.params)}`);
  return out;
}
