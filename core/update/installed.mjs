// core/update/installed.mjs - T262 (#1593): which version a project REALLY runs on = the lower of the pins in its workflows and of the version in `.teamwain/manifest.json`.
// Dependabot moves only the pins (and a new project merges that by itself), so the templates, the rules for the AI and the manifest stay old. `sync` writes the manifest, so an older
// version there = an update that is not finished. The one place of this comparison: "Teamwain update" (prepare + update), the card of the dashboard and `doctor`.
import { loadManifest } from '#core/init/project.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { SHA_PIN, compareTags, classifyPins, hasShaPins, parseTag } from './version.mjs';

/** The version the last `init` / `sync` wrote. @returns {{ ref: string|null, problem?: string }} `problem` = why there is none (then only the pins count, as before). Never throws. */
export function manifestVersion(root) {
  let ref;
  try { ({ ref } = loadManifest(root)); } catch (e) { return { ref: null, problem: String(e?.message ?? e).split('\n')[0].slice(0, 200) }; }
  if (ref === null || ref === undefined) return { ref: null, problem: `${MANIFEST_FILE} is missing or names no version` };
  return { ref: typeof ref === 'string' ? ref : null };
}

/** The lower of the two exact tags; when one of them is not an exact tag, the first one. */
export const lowerTag = (a, b) => (compareTags(b, a) === -1 ? b : a);

/**
 * `classifyPins` with the manifest taken into account.
 * A project with a SHA pin (or without any exact pin) is judged by its pins alone: `sync` writes tags, so finishing the update would replace the SHA somebody chose.
 * @param {{ name: string, text: string }[]} files installed workflow files
 * @param {string} latest tag of the newest release
 * @param {{ ref: string|null, problem?: string }} manifest `manifestVersion(root)`
 * @param {{ latestSha?: string|null, olderShas?: Set<string>|null, warn?: (text: string) => void }} [o] `warn` gets the reason when the manifest cannot be compared
 * @returns the result of `classifyPins`; `rest: true` = every pin is new already and only the rest of the update (templates, rules, manifest) is missing
 */
export function classifyProject(files, latest, manifest, { warn = () => {}, ...shas } = {}) {
  const pins = classifyPins(files, latest, shas);
  if (pins.status === 'none') return pins;
  if (manifest.problem) { warn(`${manifest.problem}; only the versions in the workflows are compared`); return pins; }
  if (compareTags(manifest.ref, latest) !== -1) return pins;
  if (hasShaPins(files)) { warn(`${MANIFEST_FILE} is from ${manifest.ref}, but the project has SHA pins; only the pins are compared`); return pins; }
  return pins.status === 'outdated' ? { ...pins, current: lowerTag(pins.current, manifest.ref) } : { ...pins, status: 'outdated', current: manifest.ref, rest: true };
}

/** The version of the project from a list of its pins: the lowest exact tag, the manifest included (a SHA among them = the pins alone). `null` = no exact tag. */
export function installedVersion(refs, manifestRef) {
  const tags = refs.filter((r) => parseTag(r));
  if (!tags.length) return null;
  return (refs.some((r) => SHA_PIN.test(r)) ? tags : [...tags, manifestRef]).reduce(lowerTag);
}
