// core/doctor/checks-secrets.mjs - T4g (#171): the secret rotation data (`files.secretRotation`). Pure: `(facts) => Finding[]`. Names, dates and numbers only - never a value.
// overdue = error (the limit the project set itself has passed); no date recorded / due soon = warning; a date in the future or a broken file = error (the data cannot be trusted).
import { evaluateRotation, NO_DATE_GRACE_DAYS, parseRotationData, STATE, statusLine } from '#core/security/secret-rotation.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

// T24d (#568): names a workflow reads that need no rotation: the automatic token, an identifier (any name ending `_ID`, e.g. a chat id: not a key) and the names INSIDE the reusable workflows of teamwain (the project passes them as TEAMWAIN_*_TOKEN).
export const NOT_ROTATED = Object.freeze(['GITHUB_TOKEN', 'UPDATE_TOKEN', 'UNDO_TOKEN']);
const isRotated = (name) => !NOT_ROTATED.includes(name) && !name.endsWith('_ID');
const SECRET_REF = /\bsecrets\.([A-Z][A-Z0-9_]{1,99})\b/g;

/** Names of the secrets that the workflow files read (`secrets.NAME`), sorted. `workflows` = `{ file: text }`. */
export function workflowSecretNames(workflows) {
  const names = new Set();
  for (const text of Object.values(workflows ?? {})) for (const m of String(text).matchAll(SECRET_REF)) names.add(m[1]);
  return [...names].sort();
}

/** Secrets the workflows read that the rotation data does not list: nobody would warn when they get old. */
export function uncoveredSecrets(workflows, registry) {
  const listed = new Set(parseRotationData(registry).secrets.map((s) => s.name));
  return workflowSecretNames(workflows).filter((n) => !listed.has(n) && isRotated(n));
}

export function checkSecretRotation(facts) {
  const file = facts.config?.files?.secretRotation;
  if (!file) return [];
  if (facts.errors?.secretRotation) return [error('secret-rotation', `files.secretRotation (${file}): ${facts.errors.secretRotation}`)];
  if (facts.secretRotation === null || facts.secretRotation === undefined) return [warn('secret-rotation', trOf(facts)('doctor.secretRotation.missing', { file }))];
  const { statuses, errors } = evaluateRotation(facts.secretRotation, facts.now ?? new Date());
  const out = errors.map((e) => error('secret-rotation', `${file}: ${e}`));
  const t = trOf(facts);
  for (const s of statuses) {
    if (s.state === STATE.overdue || s.state === STATE.futureDate) out.push(error('secret-rotation', statusLine(s)));
    // no date for longer than the grace period = the same warning with the how-to (where to rotate, where to write the date); never an error (older projects stay green)
    else if (s.state === STATE.noDate && s.noDateDays !== null && s.noDateDays > NO_DATE_GRACE_DAYS) out.push(warn('secret-rotation', t('doctor.secretRotation.noDateLong', { name: s.name, days: s.noDateDays, rotateAt: s.rotateAt ?? '-', file })));
    else if (s.state === STATE.dueSoon || s.state === STATE.noDate) out.push(warn('secret-rotation', statusLine(s)));
  }
  const missing = uncoveredSecrets(facts.workflows, facts.secretRotation);
  if (missing.length) out.push(warn('secret-rotation', t('doctor.secretRotation.uncovered', { names: missing.join(', '), file })));
  return out;
}
