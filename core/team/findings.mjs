// core/team/findings.mjs — PURE: the differences the team view reports (T8e). Each finding = `{ id, severity: 'error'|'warn', params }`; the text is rendered from the catalog (`team.finding.<id>`).
// Nothing here changes anything; a finding is a question for the admin, never an automatic fix. The approval LOGIC (who may approve what) is not judged here — that lives in the Dispatcher.

/** @returns {{ id: string, severity: 'error'|'warn', params: object }[]} */
export function findingsOf(snap, report, ctx) {
  const out = [];
  const add = (id, severity, params = {}) => out.push({ id, severity, params });
  const actors = report.actors;
  if (actors.length === 0) add('actorsEmpty', 'error');

  for (const p of report.people) {
    if (p.actor && p.role === null) add('actorNoAccess', 'warn', { login: p.login });
    else if (p.actor && !p.canPush) add('actorReadOnly', 'warn', { login: p.login, role: p.role });
    if (!p.actor && p.canPush) add('writeNotActor', 'warn', { login: p.login, role: p.role });
  }

  if (snap.environments) {
    const byName = new Map(report.environments.map((e) => [e.name, e]));
    for (const want of ctx.requiredEnvironments ?? []) {
      if (!want.reviewers) continue;
      const e = byName.get(want.name);
      if (!e) add('envMissing', 'error', { name: want.name });
      else if (e.reviewers.length === 0) add('envNoReviewer', 'error', { name: e.name });
    }
    for (const e of report.environments) {
      for (const r of e.reviewers) if (r.type === 'Team' && r.members && r.members.length === 0) add('teamEmpty', 'warn', { name: e.name, team: r.slug });
    }
  }

  for (const u of snap.unreadable) add('unreadable', 'error', { what: u.what, status: u.status });
  return out;
}
