// core/doctor/checks-build.mjs — the build adapter (T5e): offline checks of the raw adapterOptions. Generic: the adapter itself says what is wrong (`diagnose` of adapters/build-<name>), core knows no service by name.
// The adapter is loaded by `runDoctor` BEFORE the checks (`facts.buildDiagnose`), so the check stays a pure `(facts) => Finding[]`. Messages carry option keys and variable NAMES only, never a value.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { ADAPTERS_DIR } from '#core/adapters/load.mjs';
import { error, info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const active = (config) => typeof config?.adapters?.build === 'string' && config.adapters.build !== 'none';

/** @returns {Promise<{ diagnose: Function|null, error: string|null }>} the `diagnose` hook of the configured build adapter (never throws) */
export async function loadBuildDiagnose(config, dir = ADAPTERS_DIR, tr = trOf()) {
  if (!active(config)) return { diagnose: null, error: null };
  const name = config.adapters.build;
  if (!NAME_RE.test(name)) return { diagnose: null, error: tr('doctor.build.invalidName', { name: JSON.stringify(String(name).slice(0, 40)) }) };
  try {
    const mod = await import(pathToFileURL(resolve(dir, `build-${name}`, 'index.mjs')).href);
    return { diagnose: typeof mod.diagnose === 'function' ? mod.diagnose : null, error: null };
  } catch { return { diagnose: null, error: tr('doctor.build.cannotLoad', { name }) }; }
}

/** T14h5: profile `expo` without `adapters.build = eas` = a note (the preview works, builds do not); the name of the adapter is data of the profile, the text points to docs/expo.md. */
export const EXPO_PROFILE = 'expo';
export const EXPO_BUILD_ADAPTER = 'eas';

export function checkBuild(facts) {
  const { config, env = {}, buildDiagnose } = facts;
  if (config?.app?.profile === EXPO_PROFILE && config?.adapters?.build !== EXPO_BUILD_ADAPTER) return [info('build-expo-eas', trOf(facts)('doctor.build.expoWithoutEas', { adapter: EXPO_BUILD_ADAPTER }))];
  if (!active(config)) return [];
  if (buildDiagnose?.error) return [error('build-adapter', buildDiagnose.error)];
  if (!buildDiagnose?.diagnose) return [];
  return buildDiagnose.diagnose({ config, env }).map((f) => (f.level === 'error' ? error : warn)(f.id, f.message));
}
