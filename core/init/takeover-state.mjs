// core/init/takeover-state.mjs — T94j (#965): the takeover is written down twice, in the settings (`takeover`) and in the manifest. When it is only in the manifest, somebody lost the section (a badly
// resolved conflict), and going on would install everything, merging included. So `sync`, the update, `setup`, `init` and `doctor` stop there and write nothing. It ends only by `teamwain sync --end-takeover`, confirmed by a person.
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { isTakenOver } from '#core/config/takeover.mjs';
import { t } from '#core/i18n/index.mjs';
import { UPSTREAM_REPO } from '#core/update/constants.mjs';
import { readText, stateOf } from './fs-safe.mjs';
import { MANIFEST_FILE } from './manifest.mjs';
import { TAKEOVER_STAMP } from './takeover-parts.mjs';
import { loadManifest } from './project.mjs';

const WORKFLOWS = '.github/workflows';
/** A call of our library workflow. */
const CALLS = new RegExp(`\\buses:\\s*['"]?${UPSTREAM_REPO}/\\.github/workflows/`);

/** Without a manifest (lost too) the workflows tell: `lost` = one of them is from a takeover, `unknown` = they are ours, but nothing says which kind of project it is, null = none is ours. */
function traceOf(root) {
  const dir = join(root, WORKFLOWS);
  if (!existsSync(dir)) return null;
  const texts = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f) && lstatSync(join(dir, f)).isFile()).map((f) => readFileSync(join(dir, f), 'utf8'));
  return texts.some((text) => text.includes(TAKEOVER_STAMP)) ? 'lost' : texts.some((text) => CALLS.test(text)) ? 'unknown' : null;
}

/**
 * May the project have been taken over, while its settings do not say so (any more)? `lost` = it was, `unknown` = the manifest is missing and Teamwain is here, so nobody can tell; null = no.
 * Throws when the settings or the manifest cannot be read.
 */
export function takeoverLost(root) {
  const settings = stateOf(root, CONFIG_FILE);
  if (settings === 'file' && isTakenOver(JSON.parse(readText(root, CONFIG_FILE)))) return null;
  if (stateOf(root, MANIFEST_FILE) === 'missing') {
    const trace = traceOf(root);
    return trace === 'unknown' && settings === 'missing' ? null : trace; // a repository made from the template: our workflows without the stamp and nothing else yet
  }
  return loadManifest(root).takenOver ? 'lost' : null;
}

/** What to tell the person then. `kind` = what `takeoverLost` found. */
export const takeoverLostText = (lang, kind) => t(`cli.takeover.${kind}`, { config: CONFIG_FILE, manifest: MANIFEST_FILE }, lang);
