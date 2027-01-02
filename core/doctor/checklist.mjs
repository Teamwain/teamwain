// core/doctor/checklist.mjs — T9g (#246): `teamwain doctor --online --checklist` verifies the installation items and rewrites the checklist issue of the project.
// The doctor checks themselves stay read-only (`readOnly` in online.mjs). This is the ONE opt-in write of the doctor, only to the issue labelled `teamwain:setup`.
import { isTakenOver } from '#core/config/takeover.mjs';
import { installItems, profileOfConfig, statusLines, syncChecklistIssue, verifyItems } from '#core/setup/checklist.mjs';

/** @param {object} facts from collectFacts  @param {{ call: Function }} gh the token client  @returns {Promise<string[]>} report lines (a failure is a line, never a throw) */
export async function runChecklist(facts, gh) {
  if (isTakenOver(facts.config)) return [`checklist: ${facts.tr('doctor.takeover.noChecklist')}`]; // T94j: the items install everything, merging included
  const profile = profileOfConfig(facts.config, facts.root);
  const api = (m, p, b) => gh.call(m, p, b);
  const lang = facts.lang;
  try {
    const rows = await verifyItems(installItems(profile), { api, repo: profile.repo, root: facts.root, config: facts.config, releaseTrain: facts.releaseTrain, profile });
    const issue = await syncChecklistIssue({ api, repo: profile.repo, rows, lang });
    return [...statusLines(rows, lang), `checklist: ${issue.url}${issue.closed ? ' (closed: ready)' : ''}`];
  } catch (e) { return [`checklist: not updated (${String(e?.message ?? e).split('\n')[0].slice(0, 160)})`]; }
}
