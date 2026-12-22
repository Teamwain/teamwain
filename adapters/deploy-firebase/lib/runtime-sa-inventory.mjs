// Ported from <upstream> scripts/deploy/runtime-sa-inventory.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the library part (SPEED-3 upstream).
// What does each function REALLY need in permissions? READ-ONLY over the SOURCE: nothing is deployed, nothing is read from the cloud, nothing is written.
//
// How: for every function of the registry the import closure of its exporting file is taken (the same as for the fingerprint: `transitiveFiles` + the `index.ts` core)
// and every file (comments stripped) is searched for calls of services that need IAM on the runtime account. Keys (`secrets`) come from the registry.
// It is an UPPER BOUND, not an exact list: a file counts even if its branch never runs, and a hub imported by everybody passes its capability on to all importers. The error is on
// the side of "needs more" (like `secrets-used.mjs`): a missing role shows up as PERMISSION_DENIED after the switch, a surplus role only as a right that can be narrowed.
// A capability that static analysis cannot see (a foreign `fetch` with a key, a dynamic `require`) does NOT show up - so the first wave of a group is always a canary.
// Port change: the PM-only `appProject` hint (a fixed product project name) is not ported; the capability patterns are Google Cloud API names, not project data.
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { WIDE_CAPS } from './runtime-sa.mjs';
import { indexCore, resolveImport, transitiveFiles } from './graph.mjs';

/** Capability -> (a regex over the source without comments, the role / permission it needs). `iam` is informative: who gets it and where is decided by the design in the docs. */
export const CAPABILITIES = {
  storage: { re: /\bgetStorage\s*\(|\.storage\(\)|@google-cloud\/storage|firebase-admin\/storage/, iam: 'roles/storage.objectAdmin on the bucket (read / write / delete objects)' },
  signBlob: { re: /\bgetSignedUrl\b/, iam: 'iam.serviceAccounts.signBlob on itself (roles/iam.serviceAccountTokenCreator on its own account only)' },
  vertexAi: { re: /vertexai\s*:\s*true|aiplatform\.googleapis\.com|@google-cloud\/vertexai/, iam: 'roles/aiplatform.user (Vertex AI over ADC, no API key)' },
  adc: { re: /new\s+GoogleAuth\s*\(|google-auth-library|from\s+['"]googleapis['"]|import\(\s*['"]googleapis['"]\s*\)|require\(\s*['"]googleapis['"]\s*\)/, iam: 'an ADC token for a Google API - the role depends on the API (see vertexAi; otherwise unknown)' },
  secretManagerApi: { re: /@google-cloud\/secret-manager|SecretManagerServiceClient/, iam: 'secretmanager.secrets.create + versions.add (wide - only with a condition on secret names)' },
  pubsubPublish: { re: /@google-cloud\/pubsub|\bnew\s+PubSub\b|\/topics\/[^"'`]*:publish/, iam: 'roles/pubsub.publisher on the topic' },
  authAdmin: {
    re: /\.auth\(\)\s*\.\s*(?:createUser|deleteUser|updateUser|setCustomUserClaims|listUsers|getUser|getUserByEmail|revokeRefreshTokens|createCustomToken|generate\w+)\b|\.verifyIdToken\([^)]*,\s*true\s*\)/,
    iam: 'roles/firebaseauth.admin (writes users of Firebase Auth / reads them to check token revocation - wide)',
  },
  remoteConfig: { re: /\.remoteConfig\(\)|getRemoteConfig\s*\(/, iam: 'roles/cloudconfig.admin' },
  cloudBuild: { re: /@google-cloud\/cloudbuild/, iam: 'roles/cloudbuild.builds.editor (starts a trigger)' },
  iamSignJwt: { re: /iamcredentials\.googleapis\.com/, iam: 'roles/iam.serviceAccountTokenCreator on the target account only (domain-wide delegation)' },
  appRemoteConfig: { re: /firebaseremoteconfig\.googleapis\.com/, iam: "a custom role on ANOTHER project's remote config (get + update) - only for an account that is not auto-deployed" },
};
/** The capabilities with a wide reach: the single source is `WIDE_CAPS` in lib/runtime-sa.mjs. */
export const WIDE = new Set(WIDE_CAPS);

export const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
const posix = (p) => p.split(sep).join('/');

/** `export { orig as alias } from ...` in the `index.ts` of a codebase: alias -> the original name. */
function aliasesOf(scan) {
  const text = stripComments(readFileSync(join(scan.src, 'index.ts'), 'utf8'));
  const out = new Map();
  for (const m of text.matchAll(/export\s*\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g)) {
    for (const part of m[1].split(',')) { const [orig, alias] = part.trim().split(/\s+as\s+/); if (alias) out.set(alias, orig); }
  }
  return out;
}

/** The file that really DEFINES function `name`: re-exports are followed (`export { a as b } from`, `export * from`) until `export const name = ...` is found; else the entry file. */
function definingFile(entry, name, forward, seen = new Set()) {
  const key = `${entry}::${name}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const text = stripComments(readFileSync(entry, 'utf8'));
  if (new RegExp(`export\\s+(?:const|function|async\\s+function)\\s+${name}\\b`).test(text)) return entry;
  const fileSet = new Set(forward.keys());
  for (const m of text.matchAll(/export\s*\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]/g)) {
    for (const part of m[1].split(',')) {
      const [orig, alias] = part.trim().split(/\s+as\s+/);
      if ((alias ?? orig) !== name) continue;
      const target = resolveImport(entry, m[2], fileSet);
      const hit = target && definingFile(target, orig, forward, seen);
      if (hit) return hit;
    }
  }
  for (const m of text.matchAll(/export\s*\*\s*from\s*['"](\.[^'"]+)['"]/g)) {
    const target = resolveImport(entry, m[1], fileSet);
    const hit = target && definingFile(target, name, forward, seen);
    if (hit) return hit;
  }
  return seen.size === 1 ? entry : null;
}

/**
 * `{ name: { codebase, module, class, trigger, secrets, caps, capFiles, markers, entryMarkers, unknown } }` for the whole registry.
 * `markers` = which of the given files (relative to the root) lie in the closure of the function; `entryMarkers` = which of them the file that DEFINES the function imports directly
 * (that is how "the function sets its account" is recognised: `serviceAccount: <CONST>`).
 * @param scans the codebases of `loadCodebases(ctx)`; @param reg the registry; @param root the project root
 */
export function inventory({ root, scans, reg, markers = [] }) {
  const textCache = new Map();
  const capsOfFile = (file) => {
    if (!textCache.has(file)) {
      const text = stripComments(readFileSync(file, 'utf8'));
      textCache.set(file, Object.entries(CAPABILITIES).filter(([, c]) => c.re.test(text)).map(([k]) => k));
    }
    return textCache.get(file);
  };
  const out = {};
  for (const f of reg.functions) {
    const scan = scans.find((s) => s.codebase === f.codebase);
    const entry = scan?.exports.get(f.name);
    const rec = { codebase: f.codebase, module: f.module, class: f.class, trigger: f.trigger, secrets: f.secrets ?? [], caps: [], capFiles: {}, markers: [], entryMarkers: [], unknown: false };
    if (!entry) { rec.unknown = true; out[f.name] = rec; continue; }
    const files = [...new Set([...transitiveFiles(entry, scan.forward), ...indexCore(scan.src, scan.forward).files])];
    for (const file of files) for (const cap of capsOfFile(file)) (rec.capFiles[cap] ??= []).push(posix(relative(root, file)));
    const rels = new Set(files.map((file) => posix(relative(root, file))));
    rec.markers = markers.filter((m) => rels.has(m));
    const def = definingFile(entry, aliasesOf(scan).get(f.name) ?? f.name, scan.forward) ?? entry;
    const direct = new Set([...(scan.forward.get(def) ?? [])].map((file) => posix(relative(root, file))));
    rec.entryMarkers = markers.filter((m) => direct.has(m));
    rec.caps = Object.keys(rec.capFiles).sort();
    for (const k of rec.caps) rec.capFiles[k] = rec.capFiles[k].sort().slice(0, 3);
    out[f.name] = rec;
  }
  return out;
}

/** Markdown table per group (`codebase/module`). */
export function markdown(inv) {
  const groups = new Map();
  for (const [name, r] of Object.entries(inv)) (groups.get(`${r.codebase}/${r.module}`) ?? groups.set(`${r.codebase}/${r.module}`, []).get(`${r.codebase}/${r.module}`)).push([name, r]);
  const lines = ['| group | functions | capabilities (function count) | wide rights | unknown |', '|---|---|---|---|---|'];
  for (const [key, fns] of [...groups].sort()) {
    const count = {};
    for (const [, r] of fns) for (const c of r.caps) count[c] = (count[c] ?? 0) + 1;
    const caps = Object.entries(count).map(([c, n]) => `${c} ${n}`).join(', ') || '-';
    lines.push(`| ${key} | ${fns.length} | ${caps} | ${fns.filter(([, r]) => r.caps.some((c) => WIDE.has(c))).length} | ${fns.filter(([, r]) => r.unknown).length} |`);
  }
  return lines.join('\n');
}
