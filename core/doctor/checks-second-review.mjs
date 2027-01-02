// core/doctor/checks-second-review.mjs — T240 (#1534): the second AI on reviews. Silent while the add-on is off. On: says which company will see the code, and warns when it could never help.
import { ADDON } from '#core/approval/second-review.mjs';
import { OWN, PROVIDERS, secondReviewSettings } from '#core/approval/second-review-accounts.mjs';
import { ADDONS } from '#core/addons/catalog.mjs';
import { addonState, RUNS } from '#core/addons/gate.mjs';
import { aiOfProject } from '#core/init/ai-text.mjs';
import { info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const ID = 'second-review';
/** `problem` of the settings -> message key. */
const MESSAGE = { section: 'doctor.secondReview.section', provider: 'doctor.secondReview.provider', own: 'doctor.secondReview.own', actor: 'doctor.secondReview.actor', value: 'doctor.secondReview.value' };

/** @param {object[]} [addons] the catalog (tests) */
export function checkSecondReview(facts, addons = ADDONS) {
  if (addonState(facts.config, ADDON, addons) !== RUNS) return [];
  const t = trOf(facts);
  const s = secondReviewSettings(facts.config);
  if (s.problem) return [warn(ID, t(MESSAGE[s.problem], { known: PROVIDERS.join(', ') }))];
  const out = [info(ID, s.provider === OWN ? t('doctor.secondReview.seesOwn', { account: s.account }) : t('doctor.secondReview.sees', { name: s.name, company: s.company }))];
  if (s.ai && aiOfProject(facts.config, facts.dispatch) === s.ai) out.push(warn(ID, t('doctor.secondReview.same', { name: s.name })));
  if (s.provider === 'copilot') out.push(info(ID, t('doctor.secondReview.copilot')));
  return out;
}
