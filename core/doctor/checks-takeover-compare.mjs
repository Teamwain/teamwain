// core/doctor/checks-takeover-compare.mjs — T94g4 (#959): the comparison with the project's own automation (`takeover.compare`) was switched off, but its workflow stayed and runs for nothing. Pure, offline.
import { TAKEOVER_COMPARE_WORKFLOWS } from '#core/init/workflows.mjs';
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';
import { withoutComments } from './yaml-lite.mjs';

/** `teamwain sync` never deletes the file. Only one that calls the workflow of Teamwain is ours: a file of the project with the same name must not be called safe to delete. */
export function checkTakeoverCompare(facts) {
  const { config, manifest, workflows } = facts;
  if (config?.takeover?.compare === 'on') return [];
  const own = new Set(manifest?.own ?? []);
  return TAKEOVER_COMPARE_WORKFLOWS
    .filter((f) => !own.has(`.github/workflows/${f}`) && withoutComments(workflows?.[f] ?? '').includes(`/teamwain-lib-${f}@`))
    .map((f) => warn('takeover-compare-stale', trOf(facts)('takeover.compare.stale', { file: `.github/workflows/${f}` })));
}
