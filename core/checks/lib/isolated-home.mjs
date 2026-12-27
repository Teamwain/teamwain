// Ported from <upstream> scripts/lib/isolatedHome.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Isolated, empty HOME for gate checks (DLUH-154, #1275). Code from a PR runs inside check:full (merge script) under the
// captain's user; without this it could read ~/.config/gh/hosts.yml, cloud CLI credentials or ~/.npmrc.
// API is small and shared. Values of environment variables are never printed.
// Test: core/checks/__tests__/isolated-home.test.mjs

import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const credentialKeyPatterns = [
  /^GOOGLE_APPLICATION_CREDENTIALS$/i, /^CLOUDSDK_/i, /^GH_CONFIG_DIR$/i, /^GNUPGHOME$/i, /^DOCKER_CONFIG$/i,
  /^SSH_AUTH_SOCK$/i, /^SSH_ASKPASS$/i,
];
const npmCredentialPattern = /^npm_config_.*(_auth|_password|token)/i;

/** Empty throwaway HOME, or null on win32 (unchanged behaviour there). `copy` = relative paths under `from`, copied (never linked). */
export function createIsolatedHome({ copy = [], from = homedir(), platform = process.platform } = {}) {
  if (platform === 'win32') return null;
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-home-'));
  const cleanup = () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* cleanup must not fail a check */ } };
  try {
    chmodSync(dir, 0o700);
    mkdirSync(join(dir, '.config'));
    mkdirSync(join(dir, '.cache'));
    for (const rel of copy) {
      const src = join(from, rel);
      if (!existsSync(src)) continue;
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(src, dest, { recursive: true, verbatimSymlinks: true });
    }
  } catch (err) {
    cleanup();
    throw err;
  }
  return { dir, env: homeEnv(dir), cleanup };
}

/** XDG_* and npm userconfig inside `dir` (HOME itself is `dir`). */
export function homeEnv(dir) {
  return {
    HOME: dir,
    XDG_CONFIG_HOME: join(dir, '.config'),
    XDG_CACHE_HOME: join(dir, '.cache'),
    XDG_DATA_HOME: join(dir, '.local', 'share'),
    XDG_STATE_HOME: join(dir, '.local', 'state'),
    npm_config_userconfig: join(dir, '.npmrc'),
    NPM_CONFIG_USERCONFIG: join(dir, '.npmrc'),
  };
}

/** Copy of `env` without variables that point to credential files or carry npm auth. Input is not changed. */
export function withoutCredentialPaths(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (credentialKeyPatterns.some((re) => re.test(k)) || npmCredentialPattern.test(k)) continue;
    out[k] = v;
  }
  return out;
}

export function isolatedEnv(env, home) {
  return { ...withoutCredentialPaths(env), ...home.env };
}
