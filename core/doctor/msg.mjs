// core/doctor/msg.mjs — the translator of the doctor checks (T7e, #193). A check stays a pure `(facts) => Finding[]`: the language comes in with the facts (`facts.tr`, set by `runDoctor`).
// Synthetic facts without `tr` (unit tests of single checks) get English — the texts doctor wrote before T7e. Finding ids and levels never depend on the language.
import { translator } from '#core/i18n/index.mjs';

const EN = translator('en');

/** The translator of a facts object: `const t = trOf(facts); t('doctor.drift.differs', { count })`. */
export const trOf = (facts) => facts?.tr ?? EN;
