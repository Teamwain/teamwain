// core/doctor/checks-models.mjs - `model-eol` check (T40, #495): a model of the config that ends within 30 days = a warning, one that already ended = an error, both with the plain sentence
// "change model X to Y in <where>". Pure: reads `facts.modelEol` (the data file of the package, loaded once by facts.mjs) and `facts.dispatch`; no network, no paid call. Unknown model = nothing.
import { evaluateModelEol, LEVEL, modelsInUse } from '#core/models/eol.mjs';
import { eolLine } from '#core/models/eol-text.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

export function checkModelEol(facts) {
  const t = trOf(facts);
  if (facts.errors?.modelEol) return [warn('model-eol', t('models.doctor.unreadable', { reason: facts.errors.modelEol }))];
  if (!facts.config || !facts.modelEol) return [];
  return evaluateModelEol(modelsInUse(facts.config, facts.dispatch ?? null), facts.modelEol, { now: facts.now ?? new Date() })
    .map((i) => (i.level === LEVEL.expired ? error : warn)('model-eol', eolLine(i, { tr: t }), { model: i.model, endsOn: i.endsOn }));
}
