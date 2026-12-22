// Ported from <upstream> scripts/deploy/lib/child-env.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Allow-list of the environment for child processes that run tree code (build of a PR, `--ref`).
//
// POUCENI(#1259) upstream: code from a PR / a window must not inherit tokens (GH_TOKEN, ACTIONS_*, WIF/ADC) or GIT_*; only what a process needs to live.

const ALLOWED = [
  'PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'PATHEXT',
  'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ', 'NODE_ENV', 'NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS',
  'GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT', 'FIREBASE_CONFIG',
];
const allowedLower = new Set(ALLOWED.map((k) => k.toLowerCase()));

/** A new object with the allowed keys only (case-insensitive, because of Windows) + `extra`; the input is not changed. */
export function childEnv(env = process.env, { extra = {} } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && allowedLower.has(k.toLowerCase())) out[k] = v;
  }
  return { ...out, ...extra };
}
