// core/doctor/checks-added-blocks.mjs — T99d (#1040): blocks meant only for private projects (`teamwain blocks add`) in a project anybody can read. Offline by `project.private` of the settings, with `--online` by GitHub. READ-ONLY.
import { addedIds, visibilityOf } from '#core/blocks/added-run.mjs';
import { error } from './finding.mjs';
import { trOf } from './msg.mjs';

const found = (facts, ids) => error('added-blocks', trOf(facts)('doctor.addedBlocks.public', { repo: facts.config.project.repo, items: ids.join(', ') }));

export function checkAddedBlocks(facts) {
  const ids = addedIds(facts.root);
  if (ids === null) return [error('added-blocks', trOf(facts)('doctor.addedBlocks.damaged'))];
  return ids.length && facts.config.project.private === false ? [found(facts, ids)] : [];
}

/** Only what the offline check could not see: the settings say private, or nothing. */
export async function checkAddedBlocksOnline(gh, facts) {
  const ids = addedIds(facts.root);
  return ids?.length && facts.config.project.private !== false && await visibilityOf(gh, facts.config.project.repo) === 'public' ? [found(facts, ids)] : [];
}
