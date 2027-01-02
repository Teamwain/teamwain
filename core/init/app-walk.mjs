// core/init/app-walk.mjs — T196 (#1402): is the weekly walk through the live app on? One answer for the plan (is `app-walk.yml` installed), the walk itself and doctor. Pure.
import { isChatTaskMode } from '#core/dispatch/ai-mode.mjs';
import { activeProfile } from '#core/profiles/gate.mjs';

/** Installed only with `app.walk: true` (a missing key = off). */
export const WALK_WORKFLOWS = Object.freeze(['app-walk.yml']);
const WEB_PROFILES = Object.freeze(['web-pwa', 'web-auth']);

/**
 * `off` | `no-pages` (only an app on GitHub Pages has an address we know) | `no-hourly` (nobody would look at the findings) | `no-web` | `signin` (the walk never signs in) | `on`.
 * The profile is not an input of the rendering, so `no-web` and `signin` are decided when the walk runs.
 */
export function walkState(config) {
  if (config?.app?.walk !== true) return 'off';
  if (config.adapters?.deploy !== 'pages') return 'no-pages';
  if (!isChatTaskMode(config)) return 'no-hourly';
  const profile = activeProfile(config);
  if (!WEB_PROFILES.includes(profile)) return 'no-web';
  return profile === 'web-auth' ? 'signin' : 'on';
}

export const walkIsInstalled = (config) => !['off', 'no-pages', 'no-hourly'].includes(walkState(config));

/** What only a project with the walk reads stands in a routine between `<!-- walk -->` and `<!-- /walk -->`, each alone on its line: without the walk the hourly task has no command to run for nothing every hour. */
const WALK_BLOCK = /^<!-- walk -->\n([\s\S]*?)^<!-- \/walk -->\n/gm;
export function textForWalk(text, config) {
  const out = text.replace(WALK_BLOCK, walkIsInstalled(config) ? '$1' : '');
  if (/<!-- \/?walk -->/.test(out)) throw new Error('a broken walk marker');
  return out;
}
