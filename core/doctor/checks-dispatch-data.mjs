// core/doctor/checks-dispatch-data.mjs - T94m (#968): the Dispatcher data (`files.dispatch`) must not lose a setting silently. The same rules stop the start of the Dispatcher (core/config/dispatch.mjs).
// Names of fields and examples only, never a value of the file. Synthetic facts without `dispatchSource` = nothing to say.
import { DISPATCH_DEFAULTS } from '#core/config/dispatch.mjs';
import { upgradeDispatch } from '#core/config/dispatch-legacy.mjs';
import { dispatchProblems, problemText } from '#core/config/dispatch-shape.mjs';
import { patAllowed } from '#core/dispatch/dispatch-identity.mjs';
import { error, info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

export function checkDispatchData(facts) {
  const { config, dispatchSource, errors } = facts;
  const t = trOf(facts);
  const file = config?.files?.dispatch;
  if (errors?.dispatchSource) return [error('dispatch-data', t('doctor.dispatchData.unreadable', { file, reason: errors.dispatchSource }))];
  if (!dispatchSource) return [];
  const problems = dispatchProblems(dispatchSource, { defaults: DISPATCH_DEFAULTS, repo: config.project.repo });
  const out = problems.map((p) => error('dispatch-data', `${p.file ?? file}: ${problemText(p, t)}`));
  const { data, used } = upgradeDispatch(dispatchSource.raw, dispatchSource.registry);
  if (used.length && !problems.length) out.push(info('dispatch-data-legacy', t('doctor.dispatchData.legacy', { file, fields: used.join(', ') })));
  const id = data?.identity;
  if (id?.mode === 'app' && id.patFallback === undefined && !problems.length) out.push(warn('dispatch-pat-fallback', t(patAllowed(id) ? 'doctor.dispatchData.fallback' : 'doctor.dispatchData.legacyKey', { file })));
  return out;
}
