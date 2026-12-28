// core/doctor/checks-ai-start.mjs - T83b (#1147): `ai.mode` person-start (ChatGPT) and github-automation (Copilot), where nothing of ours starts the AI. Says what is missing and, always, that the way was
// not tried live yet. Offline: facts only. Online: GET only. Any other mode = nothing. Messages carry names of settings, never a value.
import { isAutomationMode, isPersonMode, startOf } from '#core/dispatch/ai-mode.mjs';
import { firstRunLabels } from './checks-hourly.mjs';
import { error, info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

/** The workflow that writes the message for ChatGPT under a new task. */
const COMMENT_WORKFLOW = 'ack.yml';
const modeOf = (config) => startOf(config?.ai?.mode);

/** Settings that would start an AI next to the person / the automation (and would ask for a key). */
const starters = ({ adapters, dispatch, server }) => [
  ...((adapters?.sessions ?? 'none') !== 'none' ? ['adapters.sessions'] : []),
  ...(['actions', 'server'].includes(dispatch?.mode) ? ['dispatch.mode'] : []),
  ...(server !== undefined ? ['server'] : []),
];

export function checkAiStart(facts) {
  const { config } = facts;
  const start = modeOf(config);
  if (!start) return [];
  const t = trOf(facts);
  const out = [];
  const extra = starters(config);
  if (extra.length) out.push(error('ai-start-server', t('doctor.aiStart.server', { mode: config.ai.mode, keys: extra.join(', ') })));
  if (isPersonMode(config) && !(COMMENT_WORKFLOW in (facts.workflows ?? {}))) out.push(error('ai-start-comment', t('doctor.aiStart.comment', { file: `.github/workflows/${COMMENT_WORKFLOW}` })));
  if (isAutomationMode(config) && config.project.private === false) out.push(error('ai-start-public', t('doctor.aiStart.public', { repo: config.project.repo })));
  if (isAutomationMode(config) && config.project.private === undefined) out.push(warn('ai-start-visibility', t('doctor.aiStart.visibility')));
  out.push(warn('ai-start-untested', t('doctor.aiStart.untested', { name: start.name })));
  return out;
}

/** Online: is the project of Copilot really private, and did the AI work already (the same signal as the checklist and the hourly task: AI_FIRST_RUN_STATES)? */
export async function checkAiStartOnline(gh, facts) {
  const { config } = facts;
  const start = modeOf(config);
  if (!start) return [];
  const t = trOf(facts);
  const { repo } = config.project;
  const out = [];
  const unreadable = (e) => warn('ai-start-run', t('doctor.aiStart.unreadable', { repo, status: e?.status ?? String(e?.message ?? e).slice(0, 60) }));
  if (isAutomationMode(config) && config.project.private !== false) {
    try { if ((await gh.call('GET', `/repos/${repo}`))?.private === false) out.push(error('ai-start-public', t('doctor.aiStart.public', { repo }))); } catch (e) { return [unreadable(e)]; }
  }
  for (const name of firstRunLabels(facts)) {
    let list;
    try { list = await gh.call('GET', `/repos/${repo}/issues?state=all&labels=${encodeURIComponent(name)}&per_page=1`); } catch (e) { return [...out, unreadable(e)]; }
    if (Array.isArray(list) && list.length) return [...out, info('ai-start-run', t('doctor.aiStart.connected', { name: start.name }))];
  }
  return [...out, warn('ai-start-run', t(isPersonMode(config) ? 'doctor.aiStart.noRunPerson' : 'doctor.aiStart.noRunAutomation'))];
}
