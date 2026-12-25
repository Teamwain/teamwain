// Small floating "I want a change" button (T54). A plain link to a prefilled GitHub issue form of the app repository; nothing is sent by the app.
// People without access to the repository cannot submit the form: hide the button with FEEDBACK_BUTTON = false in config.ts. All the text work lives in ../core/feedback.ts.
import { cleanRepo, repoFromPagesUrl } from '../core/error-report.ts';
import { buildFeedback, feedbackEnabled, ideaUrl } from '../core/feedback.ts';
import { APP_VERSION, FEEDBACK_BUTTON, REPORT_REPO } from './config.ts';
import { TEXTS, pickLang } from './texts.ts';

const t = TEXTS[pickLang(navigator.languages ?? [navigator.language])];

export function FeedbackButton() {
  if (!feedbackEnabled(FEEDBACK_BUTTON)) return null;
  const repo = cleanRepo(REPORT_REPO) || repoFromPagesUrl(location.hostname, location.pathname);
  const href = ideaUrl(repo, buildFeedback({ url: location.href, width: window.innerWidth, height: window.innerHeight, version: APP_VERSION }));
  if (href === '') return null; // repository unknown: no button instead of a broken link
  return <a class="feedback-button" href={href} target="_blank" rel="noopener noreferrer" title={t.feedbackHint}>{t.feedback}</a>;
}
