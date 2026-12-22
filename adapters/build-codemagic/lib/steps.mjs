// build-codemagic: which step did a build end on? Reads the (UNVERIFIED) `/actions` response tolerantly; anything unexpected -> undefined, never a throw.
import { ACTION_LIST_KEYS, ACTION_NAME_FIELDS, ACTION_OK_STATUSES, ACTION_STATUS_FIELDS, MAX_STEP_NAME } from './constants.mjs';

const str = (o, keys) => { for (const k of keys) if (o && typeof o[k] === 'string' && o[k]) return o[k]; return undefined; };
const listOf = (json) => {
  if (Array.isArray(json)) return json;
  for (const k of ACTION_LIST_KEYS) if (Array.isArray(json?.[k])) return json[k];
  return [];
};

/** @returns {{name: string, status: string} | undefined} the first action whose status is not a success / not-reached one */
export function findFailedStep(json) {
  for (const a of listOf(json)) {
    const status = str(a, ACTION_STATUS_FIELDS)?.toLowerCase();
    if (!status || ACTION_OK_STATUSES.includes(status)) continue;
    const name = str(a, ACTION_NAME_FIELDS);
    if (!name) continue;
    return { name: name.replace(/[\r\n\t]+/g, ' ').slice(0, MAX_STEP_NAME), status: status.slice(0, 40) };
  }
  return undefined;
}
