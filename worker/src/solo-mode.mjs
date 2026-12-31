// worker/src/solo-mode.mjs — T284 (#1649): for whom the watch of apps (solo-watch.mjs) runs. Pure.
// SOLO_WATCH: exactly `on` = every project that asks for it by its label, exactly `trial` = only the projects named in SOLO_WATCH_ONLY (`owner/name`, separated by commas), anything else = nobody.
import { appAddress } from './solo-probe.mjs';

export const soloMode = (env) => (['on', 'trial'].includes(env?.SOLO_WATCH) ? env.SOLO_WATCH : 'off');

/** The projects of the trial in lower case (GitHub does not tell the case apart), each once. What is not a plain name of a project is left out; empty = nobody. */
export const soloOnly = (env) => [...new Set(String(env?.SOLO_WATCH_ONLY ?? '').split(',').map((n) => n.trim().toLowerCase()).filter((n) => appAddress(n)))];

/** May the watch read this project, write into it or offer it the label? */
export function soloAllows(env, fullName) {
  const mode = soloMode(env);
  return mode === 'on' || (mode === 'trial' && soloOnly(env).includes(String(fullName).toLowerCase()));
}
