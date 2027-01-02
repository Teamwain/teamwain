// core/doctor/checks-ai-start.mjs - T83b (#1147): `ai.mode` person-start (ChatGPT) and github-automation (Copilot), where nothing of ours starts the AI. Says what is missing and, always, that the way was
// not tried live yet. Offline: the facts and whether the file of the procedure is there. Online: GET only. Any other mode = nothing. Messages carry names of settings, never a value.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AI_PROCEDURE_FILE, isAutomationMode, isPersonMode, startOf } from '#core/dispatch/ai-mode.mjs';
import { SESSION_BOT_BY_ADAPTER } from '#core/dispatch/session-bots.mjs';
import { firstRunLabels } from './checks-hourly.mjs';
import { personSteps } from '#core/setup/start-mode.mjs';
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
  // T213 (#1424): the way was changed by hand and the rest of the project does not match it. `agents-md` installs no `.claude/**`, so the procedure the message / the automation links to is not there.
  // T223 (#1472): a project that has the file anyway (from the time of another `agent`, or its own) is fine: the link works.
  if (config.agent === 'agents-md' && !existsSync(join(facts.root, AI_PROCEDURE_FILE))) out.push(error('ai-start-procedure', t('setup.startMode.doctorProcedure', { file: AI_PROCEDURE_FILE })));
  const bots = SESSION_BOT_BY_ADAPTER[start.sessions].filter((b) => !(config.trust?.sessionBots ?? []).includes(b)); // Copilot writes its report under these logins, as with its adapter
  if (isAutomationMode(config) && bots.length) out.push(error('ai-start-bots', t('setup.startMode.doctorBots', { bots: bots.map((b) => `"${b}"`).join(', ') })));
  if (isAutomationMode(config) && config.project.private === false) out.push(error('ai-start-public', t('doctor.aiStart.public', { repo: config.project.repo })));
  if (isAutomationMode(config) && config.project.private === undefined) out.push(warn('ai-start-visibility', t('doctor.aiStart.visibility')));
  const untested = t('doctor.aiStart.untested', { name: start.name });
  out.push(warn('ai-start-untested', isPersonMode(config) ? [untested, t('setup.startMode.doctor'), ...personSteps(config.project.repo, t).map((s, i) => `${i + 1}. ${s}`)].join(' ') : untested)); // T212: and what to set in ChatGPT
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
