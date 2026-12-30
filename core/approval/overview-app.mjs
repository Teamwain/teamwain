// core/approval/overview-app.mjs — T86b3 (#976): the ONE GitHub App whose comments may carry an approval from the overview (`trust.approvalAppId` of teamwain.config.json, read from the default branch).
// Which app wrote a comment is a fact GitHub adds to it (`performed_via_github_app.id`), never a text. No number in the settings, or no such fact = it did not come from the overview (fail closed).

/** Caller templates installed only with that number (core/init/plan.mjs), so a project without it never gets a new file. */
export const OVERVIEW_APPROVAL_WORKFLOWS = Object.freeze(['approve.yml']);

const isAppId = (id) => Number.isSafeInteger(id) && id > 0;

/** T156: hidden mark of the installation comment: this project merges what its person approves on the page of the wizard. A project without it never gets such a comment written (wizard/js/change.js), it would answer nobody. */
export const APPROVES_MARK = '<!-- teamwain-approves v1 -->';

/** The number of the app, or null = approving from the overview is switched off. */
export const approvalAppId = (trust) => (isAppId(trust?.approvalAppId) ? trust.approvalAppId : null);

/** Was this comment (as the GitHub API returned it) written through that app? */
export const viaOverview = (comment, appId) => isAppId(appId) && comment?.performed_via_github_app?.id === appId;
