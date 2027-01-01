// core/office/convert.mjs - T146 (#1325): an app from the setup wizard has no `wrangler.toml`, only the starter `web-internal` does. Can the app of this project get to the colleagues, and what is missing?
// Only reads, with the access the job has already. The change itself is made by the AI of the project (core/setup/office-idea.mjs) with `teamwain office files` (./files.mjs) and approved by a person.
import { CONFIG_PROFILE_IDS, DEFAULT_PROFILE } from '#core/profiles/catalog.mjs';
import { hasFile } from './record.mjs';

/** Do the settings say what kind of app it is? Elsewhere a missing kind means a web app; here nothing may be guessed. */
export const saysKind = (config) => CONFIG_PROFILE_IDS.includes(config?.app?.profile);
/** A web app without a sign-in of its own is the only kind we can put behind the lock now. */
export const mayConvert = (config) => config?.app?.profile === DEFAULT_PROFILE;
/** The installation writes the starter in one go, so the first change of `src/` is not work on the app yet. The starter has none of the other folders: one change of them is enough. */
const CODE = Object.freeze([['src', 2], ['app', 1], ['lib', 1], ['pages', 1], ['components', 1], ['js', 1]]);
async function hasFirstVersion(gh, base) {
  for (const [path, changes] of CODE) if ((await gh.call('GET', `/commits?path=${path}&sha=${encodeURIComponent(base)}&per_page=${changes}`)).length >= changes) return true;
  return false;
}

/** @returns {Promise<'ready'|'cannot'|'convert'|'early'>} ready = the database has where to be written | cannot = another kind of app | convert = it works, but not for the colleagues yet | early = nobody has worked on it yet */
export async function stageOf(gh, { base, config }) {
  if (await hasFile(gh, base)) return 'ready';
  if (!mayConvert(config)) return 'cannot';
  return await hasFirstVersion(gh, base) ? 'convert' : 'early';
}
