// "I want a change" button (T54, issue #549). Pure: no browser, no network, no framework (the UI layer passes everything in).
// The button opens a prefilled GitHub issue form of the app repository; the app holds NO token and sends nothing: the owner is signed in to GitHub and presses "Submit".
// Reuses the text safety of error-report.ts (no query/hash of the address, no e-mail or key, bounded length).
import { REPORT_LIMITS, cleanRepo, safeUrl, sanitizeText } from './error-report.ts';

/** Limits (one source). `urlMax` keeps the whole link far below the ~8 kB GitHub accepts; `shrinkStep` is how much of the description is dropped per try. */
export const FEEDBACK_LIMITS = Object.freeze({ urlMax: 7000, screenMax: 600, shrinkStep: 100, sizeMax: 99999 });
/** The idea form that `teamwain init` writes into the repository (`.github/ISSUE_TEMPLATE/new-idea.yml`, label `teamwain:idea`) and the id of its text field. */
export const FEEDBACK_FORM = Object.freeze({ template: 'new-idea.yml', field: 'idea', labels: 'teamwain:idea', titlePrefix: 'Idea: ' });

/** Window size as a whole number in range, else 0 (a strange value never reaches the text). */
const dim = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), FEEDBACK_LIMITS.sizeMax) : 0);

export type Feedback = { screen: string };

/** The short description of the screen the person was on: path (no query, no hash) and window size. The person writes the idea itself in the form. */
export function buildFeedback(input: { url?: unknown; width?: unknown; height?: unknown; version?: unknown }): Feedback {
  const w = dim(input.width);
  const h = dim(input.height);
  const lines = [
    `Page: ${safeUrl(input.url) || 'unknown'}`,
    `Window: ${w && h ? `${w}x${h}` : 'unknown'}`,
    `Version: ${sanitizeText(input.version, REPORT_LIMITS.versionMax) || 'unknown'}`,
  ];
  return { screen: sanitizeText(lines.join(' | '), FEEDBACK_LIMITS.screenMax) };
}

const encode = (pairs: readonly (readonly [string, string])[]) => pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

/**
 * Link that opens the prefilled idea form, or an empty string when the repository is not a valid `owner/name`.
 * The description goes into the form field AND into `body` (a repository without the form falls back to a plain new issue); `labels` is a hint that GitHub applies for people allowed to label.
 * The description is shortened until the whole link fits `urlMax`; the page address is the only long part.
 */
export function ideaUrl(repo: unknown, feedback: Feedback): string {
  const clean = cleanRepo(repo);
  if (!clean) return '';
  const base = `https://github.com/${clean}/issues/new?`;
  let screen = feedback.screen;
  for (;;) {
    const note = `${screen}\n\n`; // the person writes below this line
    const link = base + encode([['template', FEEDBACK_FORM.template], ['labels', FEEDBACK_FORM.labels], ['title', FEEDBACK_FORM.titlePrefix], [FEEDBACK_FORM.field, note], ['body', note]]);
    if (link.length <= FEEDBACK_LIMITS.urlMax || screen === '') return link;
    screen = screen.slice(0, Math.max(0, screen.length - FEEDBACK_LIMITS.shrinkStep));
  }
}

/** True unless the setting is exactly `false` (a typo never hides the button silently the other way round). */
export const feedbackEnabled = (setting: unknown): boolean => setting !== false;
