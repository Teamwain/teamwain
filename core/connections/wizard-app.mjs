// core/connections/wizard-app.mjs — T102b (#1214): the one GitHub App whose comment may carry the person's answer to a question about an idea: the setup wizard (start.teamwain.app) writes it when the person presses the button there.
// GitHub itself says which app wrote a comment (`performed_via_github_app.id`), a text cannot. An AI session writes through another app, so it still never answers for the person. The project takes this way back by uninstalling the app.
import { viaOverview } from '#core/approval/overview-app.mjs';

/** GitHub App "Teamwain". The number is public and never changes. */
export const TEAMWAIN_APP_ID = 6252112;
/** Says to the wizard that this project takes answers written by it. An older project does not write it and the wizard then only shows the way to GitHub (wizard/js/plan-text.js). */
export const ANSWER_MARK = '<!-- teamwain-answer v1 -->';

/** The setup wizard and its last page, where the plan of one project is (wizard/js/draft.js `linked`). The part behind # never leaves the browser of the person. */
export const WIZARD_URL = 'https://start.teamwain.app/';
/** T102d (#1222): where the person answers the question about this idea with one tap; '' = only on GitHub. The wizard opens it for a project it made itself (`ai.mode: chat-task`) on the account of a person this project listens to: for one of a company the link would lead nowhere. */
export function answerLink(idea, config) {
  const at = /^https:\/\/github\.com\/([\w-]{1,39})\/([\w.-]{1,100})\/issues\/\d+$/.exec(idea?.html_url ?? ''), listens = at && (config?.trust?.actors ?? []).some((a) => String(a).toLowerCase() === at[1].toLowerCase());
  return listens && config.ai?.mode === 'chat-task' ? `${WIZARD_URL}#project=${at[1]}/${at[2]}` : '';
}
/** CH27: where the person lets a waiting step go with one button. The link opens the project itself only on the account of a person; for one of a company it is the first page of the wizard, where the project is in the list. '' = not a project of the wizard. */
export function stepsPage(idea, config) {
  return answerLink(idea, config) || (config?.ai?.mode === 'chat-task' && config.trust?.approvalAppId === TEAMWAIN_APP_ID ? WIZARD_URL : '');
}

/** The comment as if the person had written it on GitHub: only when it came from the wizard and says which question it answers (the wizard always writes it). */
export const asPersonal = (c, print) => (viaOverview(c, TEAMWAIN_APP_ID) && print !== null ? { ...c, performed_via_github_app: null } : c);
