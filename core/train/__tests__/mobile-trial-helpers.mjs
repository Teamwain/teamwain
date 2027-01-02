// Shared steps of the trial of a mobile version (T95d1, #925), for its two test files. Not a test file.
import assert from 'node:assert/strict';
import { parseTrial } from '#core/mobile/trial.mjs';
import { main as trial } from '#core/train/cli/mobile-trial.mjs';
import { NEWER, SHA, built, story as anyStory } from './mobile-release-helpers.mjs';

export { anyStory, trial };
/** The builds of both platforms. Made anew in every story: a build older than the tag of its story does not count. */
export const both = () => [built('android', 'success'), built('ios', 'success', { id: 51 })];
export const ago = (ms) => new Date(Date.now() - ms).toISOString().replace(/\.\d+Z$/, 'Z');
export const stateOf = (w, platform, sha = SHA) => w.statuses.find((s) => s.context === `release-train/mobile-trial-${platform}` && s.sha === sha)?.state ?? null;
export const issueOf = (w, platform) => Object.values(w.issues).findLast((i) => parseTrial(i.body)?.platform === platform);

/** The run that answered the release, as GitHub reports its end: the job with the key runs only when the one without it saw an approval, as in the workflow. */
export async function opened(w, { run = 200, title, ...o } = {}) {
  const over = { command: trial, GITHUB_EVENT_NAME: 'workflow_run', GITHUB_RUN_ID: '300', payload: { workflow_run: { id: run, display_title: title ?? w.title200 } }, ...o };
  const look = await w.step('--look', over);
  return look.out.proceed === 'true' ? { ...await w.step('--open', over), look } : { code: look.code, look, skipped: true };
}
/** A person answers under a trial: the job with the key runs only when the one without it allows it, as in the workflow. */
export async function answered(w, comment, o = {}) {
  const jobs = { check: await w.step('--check', { command: trial, comment, GITHUB_RUN_ID: '400', ...o }) };
  if (jobs.check.out.proceed === 'true') jobs.answer = await w.step('--answer', { command: trial, comment, GITHUB_RUN_ID: '400', ...o });
  return jobs;
}
export const reminded = (w, o = {}) => w.step('--remind', { command: trial, GITHUB_EVENT_NAME: 'schedule', payload: { schedule: '45 4 * * *' }, ...o });

/** A story in which version 1.4.3 was approved by the answer "ano" and its tag exists. */
export const story = (name, opts, fn) => anyStory(name, { approve: 'none', tags: { 'v1.4.2-rc3': NEWER }, ...opts }, async (w) => {
  await w.ask();
  const yes = w.say('ano');
  assert.equal((await w.answer(yes)).tag.code, 0);
  w.title200 = `Mobile app - release a version (answer in #40) (c=${yes.comment.id})`;
  w.checks.push(...(opts.builds ?? both)());
  w.messages.length = 0;
  w.attention.length = 0;
  await fn(w);
  assert.deepEqual(w.tagWrites().length, 1, 'nothing here ever creates a tag');
});
