// core/doctor/checks-undo.mjs - `teamwain doctor --online`: the repository setting "Allow GitHub Actions to create and approve pull requests" (T12b2, issue #299). READ-ONLY (GET).
// The task `undo` (undo.yml) makes its revert pull request with the workflow token; GitHub refuses that while the setting is off. The API field of the setting is `can_approve_pull_request_reviews`
// of `GET /repos/{r}/actions/permissions/workflow` (the one field behind this checkbox; there is no separate "create" field). Only judged when `undo.yml` is installed.
// Off = a warning with the URL; no right to read (403 / 404) = an info (the page is for admins), other errors = a warning "could not read". Never a silent pass, never an error.
import { info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

export const UNDO_CALLER = 'undo.yml';
/** T59W: a session with a key, a model of one's own or Codex makes its pull request with the same token; off = the work is done and paid, and then lost. */
export const SESSION_CALLERS = Object.freeze(['agent-session.yml', 'codex-session.yml']);
export const settingsUrl = (repo) => `https://github.com/${repo}/settings/actions`;

export async function checkUndoSettingOnline(gh, facts) {
  const session = SESSION_CALLERS.some((f) => f in (facts.workflows ?? {}));
  if (!session && !(UNDO_CALLER in (facts.workflows ?? {}))) return [];
  const t = trOf(facts);
  const repo = facts.config.project.repo;
  const url = settingsUrl(repo);
  let data;
  try { data = await gh.call('GET', `/repos/${repo}/actions/permissions/workflow`); } catch (e) {
    if (e?.status === 403 || e?.status === 404) return [info('undo-setting', t(session ? 'doctor.undo.unreadableInfoSession' : 'doctor.undo.unreadableInfo', { repo, status: e.status, url }))];
    return [warn('undo-setting', t(session ? 'doctor.undo.unreadableSession' : 'doctor.undo.unreadable', { repo, status: e?.status ?? String(e?.message ?? e).slice(0, 60), url }))];
  }
  if (data?.can_approve_pull_request_reviews === true) return [];
  if (data?.can_approve_pull_request_reviews === false) return [warn('undo-setting', t(session ? 'doctor.undo.offSession' : 'doctor.undo.off', { repo, url }))];
  return [warn('undo-setting', t(session ? 'doctor.undo.unreadableSession' : 'doctor.undo.unreadable', { repo, status: 'no can_approve_pull_request_reviews', url }))];
}
