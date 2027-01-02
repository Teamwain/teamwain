// Ported from <upstream> scripts/deploy/lib/endpoints.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Declarations of the functions as the Firebase CLI sees them: every `firebase-functions` v2 export carries `__endpoint`.
// Read-only but it LOADS the project's build (`lib/index.js`) in a child node process, exactly as the deploy discovery does -
// that is why it lives in host/ (processes), not in lib/. Nothing is deployed or written.
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { buildIsFresh, normalizeEndpoint } from '../lib/endpoints.mjs';
import { treeCodeEnv } from '../lib/ref-build.mjs';

const CHILD = `
const m = require(process.argv[1]);
const out = {};
for (const [name, v] of Object.entries(m)) {
  if (v && typeof v === 'function' && v.__endpoint) out[name] = v.__endpoint;
  else if (v && v.__endpoint) out[name] = v.__endpoint;
}
process.stdout.write('\\n@@ENDPOINTS@@' + JSON.stringify(out));
`;

/**
 * `{ name: normalised declaration }` for every export of the build. Throws when the build is missing or older than the sources.
 */
export function loadEndpoints(functionsDirIn, { requireFresh = true } = {}) {
  const functionsDir = resolve(functionsDirIn);
  if (requireFresh) {
    const f = buildIsFresh(functionsDir);
    if (!f.fresh) throw new Error(f.why);
  }
  // POUCENI(#1278) upstream: the top-level code of the tree runs with an empty HOME (no ADC, .npmrc, gh token); a HOME failure is an error, not a run with the real one.
  const tree = treeCodeEnv();
  let raw;
  try {
    raw = execFileSync(process.execPath, ['-e', CHILD, join(functionsDir, 'lib', 'index.js')], {
      cwd: functionsDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: tree.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } finally {
    tree.cleanup();
  }
  const at = raw.lastIndexOf('@@ENDPOINTS@@');
  if (at < 0) throw new Error('loading lib/index.js returned no declarations');
  const parsed = JSON.parse(raw.slice(at + '@@ENDPOINTS@@'.length));
  const out = {};
  for (const name of Object.keys(parsed).sort()) out[name] = normalizeEndpoint(parsed[name]);
  return out;
}
