// core/doctor/checks-train-crons.mjs - `train-crons` (T107B, #1238): the captain and the deploy window are started only at the times written in their workflow files. A window or a time zone changed in the release-train
// data has no run until `teamwain sync` writes it there (before 0.9.0 the window ran every hour of the day, so a moved one worked by itself). Reads facts only.
// Only files with the new form (they pass `schedule-timezone` on; for UTC the schedule itself has no `timezone:`) are compared; the older UTC pairs still cover every hour.
import { cronsForWindows, projectSchedules } from '#core/init/cron-zone.mjs';
import { trainNames } from '#core/train/names.mjs';
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';
import { withoutComments } from './yaml-lite.mjs';

const CRON_RE = /^ +- cron: '([^'\n]*)'$/gm;
const ZONE_RE = /^ +schedule-timezone: '([^'\n]*)'$/m;

export function checkTrainCrons(facts) {
  const { config, releaseTrain, workflows } = facts;
  const names = trainNames(releaseTrain ?? undefined);
  if (!releaseTrain || !names.ok || config.servers?.releaseTimer?.enabled === true) return [];
  const t = trOf(facts);
  const { train: zone } = projectSchedules({ ...config, workflows: {} }, { releaseTrain }); // `workflows: {}` = also a project from the template needs the zone of its data
  const wanted = cronsForWindows(releaseTrain);
  const out = [];
  for (const [template, file] of [['captain.yml', names.names.captainWorkflow], ['window.yml', names.names.windowWorkflow]]) {
    const text = withoutComments(workflows?.[file] ?? '');
    const own = [...text.matchAll(CRON_RE)];
    const ownZone = ZONE_RE.exec(text)?.[1];
    if (!own.length || ownZone === undefined) continue;
    if (ownZone === zone && own.map((m) => m[1]).sort().join() === [...wanted[template]].sort().join()) continue;
    out.push(warn('train-crons', t('doctor.trainCrons.differ', { file: `.github/workflows/${file}`, zone })));
  }
  return out;
}
