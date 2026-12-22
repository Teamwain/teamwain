// core/team/index.mjs — `teamwain team` (T8e): a READ-ONLY overview of the team around the factory. Entry of the library part; the CLI wrapper is bin/commands/team.mjs.
// What it answers: who is in `trust.actors` x who has access to the repository and with which GitHub role, who works on what now (issues by state, running sessions, PRs and who they wait on,
// the last `chat-ok`, the last deployment approvals), and where those disagree (an actor without access, a writer outside the actors, an approval environment without a reviewer).
// Only GET. Approval LOGIC is not here (it lives in the Dispatcher); this is data + configuration + a report.
import { wantedEnvironments } from '#core/setup/steps/environments.mjs';
import { collect } from './collect.mjs';
import { analyze } from './analyze.mjs';
import { renderReport } from './render.mjs';
import { usageOf } from './usage.mjs';
import { readTeamLedger } from './ledger.mjs';

export { TeamReadError } from './collect.mjs';
export { ghGetApi } from './api.mjs';
export { EXIT } from './constants.mjs';
export { renderReport };
export { usageOf, readTeamLedger };

/**
 * @param {{ call: Function, paginate: Function }} api read-only client (absolute paths)
 * @param {{ config: object, wq?: object, root?: string, ledger?: object[]|null, now?: Date }} project parsed config + the work-queue data (labels), optional; the usage section (T8i) takes `ledger` (rows),
 *   else reads the ledger of the project at `root`; neither / unreadable = "unknown"
 * @returns {Promise<object>} the report (`report.findings`: `{ id, severity, params }`)
 */
export async function teamAudit(api, { config, wq, repo = config.project.repo, root, ledger, now = new Date() }) {
  const snap = await collect(api, repo);
  const report = analyze(snap, { actors: config.trust?.actors ?? [], wq, requiredEnvironments: wantedEnvironments(config) });
  report.usage = usageOf(ledger !== undefined ? ledger : root ? readTeamLedger(config, root) : null, now);
  return report;
}

/** Exit code of a report: 1 when any finding is an error (incl. an incomplete read), else 0. */
export const reportCode = (report) => (report.findings.some((f) => f.severity === 'error') ? 1 : 0);
