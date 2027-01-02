// core/doctor/checks-sched.mjs - `sched-worker` checks (T69n2b, #629): `schedules.trigger: worker` = the Teamwain Worker starts the jobs of SCHED_FILES by workflow_dispatch. Reads facts only.
//  1. an installed file of SCHED_FILES still has a `schedule:` = a warning (the job would start twice; run `teamwain sync`).
//  2. one info: the opt-in label; without the label and a live Worker the jobs do not run at all. Without the opt-in nothing is reported.
import { SCHED_FILES, SCHED_WORKER_LABEL, isSchedWorker } from '#core/init/sched-trigger.mjs';
import { info, warn } from './finding.mjs';
import { hasCron } from './checks-timer.mjs';
import { trOf } from './msg.mjs';

export function checkSchedWorker(facts) {
  if (!isSchedWorker(facts.config)) return [];
  const t = trOf(facts);
  const out = [];
  for (const f of SCHED_FILES) {
    const text = facts.workflows?.[f];
    if (text !== undefined && hasCron(text)) out.push(warn('sched-worker', t('doctor.sched.schedule', { file: `.github/workflows/${f}` })));
  }
  const names = SCHED_FILES.filter((f) => facts.workflows?.[f] !== undefined).map((f) => f.replace(/\.yml$/, '')); // only the installed ones; workflows not read = the default set without ai-stall (chat-task mode only)
  out.push(info('sched-worker', t('doctor.sched.info', { label: SCHED_WORKER_LABEL, files: (names.length ? names : SCHED_FILES.filter((f) => f !== 'ai-stall.yml').map((f) => f.replace(/\.yml$/, ''))).join(', ') })));
  return out;
}
