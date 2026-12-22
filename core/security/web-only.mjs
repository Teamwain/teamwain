// T88e (#824): `--web-only` of the security checks. Decided when the check RUNS (not when the project files are rendered: `app.profile` is no input of the rendering).
import { loadProjectConfig } from '#core/config/index.mjs';

export const WEB_PROFILES = Object.freeze(['web-pwa', 'web-auth']);

/** True = `--web-only` is set and the project is not a web app. A config without `app.profile` is the web default. A broken config throws (fail closed). */
export function skippedByProfile(args, root) {
  if (!args.includes('--web-only')) return false;
  return !WEB_PROFILES.includes(loadProjectConfig(root).app?.profile ?? WEB_PROFILES[0]);
}
