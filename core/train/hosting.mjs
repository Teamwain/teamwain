// Hosting sites of the project for the `after` step (T2c3b): what may be dispatched after the functions were deployed (one hosting deploy workflow per site).
// DATA of the release train (`cfg.hosting`, like upstream `deploy/release-train.json › hosting`; T2c3a already reads it in `groupWorkflows` and `web-smoke`) — not a constant and not Firebase-specific:
// the entry only names a workflow to dispatch; what the workflow builds and deploys is the project's workflow (#11). No `hosting` = [] (nothing to dispatch).
// FAIL CLOSED: an invalid entry throws; the caller (after-run) then dispatches NO hosting and says so.
import { FILE_NAME_RE } from '#core/train/names.mjs';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PATH_RE = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[A-Za-z0-9._/@-]{1,200}$/;
const INPUT_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,49}$/;
export const RESERVED_INPUTS = ['sites', 'origin', 'sha'];

const fail = (i, why) => { throw new Error(`release-train: hosting[${i}]: ${why}`); };

/**
 * @returns {{ id: string, paths: string[], workflow: string, runName: string[]|string, inputs: object, smoke: string[] }[]}
 *  id = site id; paths = project paths whose change means "deploy the hosting" (a trailing `/` = a whole directory); workflow = the hosting deploy workflow file;
 *  runName = its `run-name` (a string or a list) for finding the last real deploy; inputs = fixed workflow inputs (strings; `sites`, `origin`, `sha` are set by the core);
 *  smoke = https URLs verified after the deploy. Unknown keys (e.g. `$comment`) are ignored and not copied.
 */
export function hostingTargets(cfg) {
  const raw = cfg?.hosting;
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 10) throw new Error('release-train: hosting must be an array of at most 10 entries');
  const seen = new Set();
  return raw.map((h, i) => {
    if (!h || typeof h !== 'object' || Array.isArray(h)) fail(i, 'an object is expected');
    if (typeof h.id !== 'string' || !ID_RE.test(h.id) || seen.has(h.id)) fail(i, 'id must be a unique lower-case site id');
    seen.add(h.id);
    if (!Array.isArray(h.paths) || h.paths.length < 1 || h.paths.length > 50 || !h.paths.every((p) => typeof p === 'string' && PATH_RE.test(p))) fail(i, 'paths: 1–50 relative project paths');
    if (typeof h.workflow !== 'string' || !FILE_NAME_RE.test(h.workflow)) fail(i, 'workflow must be a workflow file name');
    const names = [h.runName].flat();
    if (!names.length || names.length > 10 || !names.every((n) => typeof n === 'string' && n.length >= 1 && n.length <= 200 && !/[\u0000-\u001f\u007f]/.test(n))) fail(i, 'runName: a string or a list of up to 10 strings');
    const inputs = h.inputs ?? {};
    if (typeof inputs !== 'object' || Array.isArray(inputs) || !Object.entries(inputs).every(([k, v]) => INPUT_KEY_RE.test(k) && !RESERVED_INPUTS.includes(k) && typeof v === 'string' && v.length <= 200)) fail(i, 'inputs: strings only, without the reserved sites / origin / sha');
    const smoke = h.smoke ?? [];
    if (!Array.isArray(smoke) || smoke.length > 10 || !smoke.every((u) => typeof u === 'string' && /^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(u))) fail(i, 'smoke: a list of https URLs');
    return { id: h.id, paths: [...h.paths], workflow: h.workflow, runName: Array.isArray(h.runName) ? [...h.runName] : h.runName, inputs: { ...inputs }, smoke: [...smoke] };
  });
}
