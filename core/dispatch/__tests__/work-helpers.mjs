// Shared helpers of the T2l2 work-selection tests (ported from upstream scripts/ops/__tests__/dispatch-*.test.mjs).
// Parity notes (generic, no upstream project names):
//  - upstream read the PM files `deploy/pr-repair.json`, `deploy/release-train.json`, `deploy/dispatch.json` and the owner login / repo from them; here the repair data below carries the
//    same label names and marks (upstream values), the owner is the fixture's `trust.actors` and the repo a neutral `acme/proj`;
//  - upstream tests use the real owner login - here `OWNER` (acme-owner, the fixture actor) is passed as `actors`;
//  - the work queue is the sample project's (core/fixtures/project), so paths differ from PM's (`src/a.ts`, `deploy/server/x` ...); the expectations are the same.
import { loadWorkQueue, loadReleaseLabels } from '#core/queue/prompt-issue.mjs';
import { loadGateRisk } from '#core/gate/gate-risk.mjs';
import { FIXTURE_PROJECT, loadDispatch } from './dispatch-helpers.mjs';

export { FIXTURE_PROJECT, loadDispatch };
export const REPO = 'acme/proj';
export const OWNER = 'acme-owner';
export const ACTORS = [OWNER];
export const wq = loadWorkQueue(FIXTURE_PROJECT);
export const releaseLabels = loadReleaseLabels(FIXTURE_PROJECT);
export const gateRisk = loadGateRisk(FIXTURE_PROJECT);
export const labels = { blocked: 'ship-blocked', ready: 'ready-to-ship', hotfix: 'hotfix', needsRebase: 'needs-rebase' };
/** Upstream values of deploy/pr-repair.json (label names, marks, limits) - the sample project's file only has the labels. */
export const repair = {
  schemaVersion: 1,
  labels: { needsRebase: 'needs-rebase', needsHuman: 'needs-human', needsChat: 'needs-chat', opravarAttempts: ['opravar-1', 'opravar-2'], dorovnaniAttempts: ['dorovnani-1', 'dorovnani-2'] },
  ignore: { titleTags: ['[CVIČNÝ]'], numbers: [469] },
  recenzent: {
    maxRunsPerHead: 1, waitMinutes: 20, reportMark: '## REPORT pro Chat', approvedMark: '## RECENZE — schváleno (riziko A)', approvedNoLabelMark: '## RECENZE — schváleno (riziko A), bez štítku',
    fixMark: '## RECENZE — oprav', waitMark: 'recenzent-wait', skipMark: 'recenzent-skip', modes: { A: 'sonnet', B: 'opus' }, needsChatMark: '## RECENZE — potřebuje Chat',
    scopeAcceptedMark: '<!-- scope-accepted:', riskBMark: '## RECENZE — riziko B, review dělá Chat', reviewShaContext: 'release-train/review-sha',
  },
};
export const sha = (c) => c.repeat(40);
