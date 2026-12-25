// Hosting targets of the project (T2g4b2, #104). Generalises the inline script of the upstream hosting deploy workflow (a fixed `{ admin, web }` map of
// site ids and a hand-made firebase.hosting.json): the targets are PROJECT DATA (`adapterOptions.deploy-firebase.hostingTargets`), nothing is hard-coded.
// Pure functions + one validator; the CLI (bin/hosting-config.mjs) does the file work.
//
// Why a separate config for the deploy: the predeploy hooks of hosting are filtered by `target`, not by `site` (upstream, verified in firebase-tools), so a
// plain `--only hosting:<site>` would run the build of EVERY hosting block. The deploy therefore uses a config that holds only the blocks of the selected targets.

export const TARGET_NAME_RE = /^[a-z][a-z0-9-]{0,30}$/;
export const SITE_ID_RE = /^[a-z][a-z0-9-]{0,62}$/;
const DIR_RE = /^(?!\/)(?!\.{1,2}(\/|$))(?!.*(^|\/)\.\.(\/|$))[A-Za-z0-9._][A-Za-z0-9._/-]{0,199}$/;
export const WEB_PREFIX_RE = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[A-Za-z0-9._][A-Za-z0-9._/-]{0,198}\/$/;
export const MAX_TARGETS = 10;

/**
 * Normalises `hostingTargets`: `{ "<target>": "<dir>" }` or `{ "<target>": { "dir": "<dir>", "site": "<hosting site id>" } }`.
 * A target name is also the default site id; a differing site id goes into the object form.
 * @returns `{ [name]: { dir, site } }`; throws on anything else (fail closed). `{}` / null / undefined = no hosting.
 */
export function normalizeTargets(raw, at = 'adapterOptions.deploy-firebase.hostingTargets') {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${at}: an object { target: directory }`);
  const names = Object.keys(raw);
  if (names.length > MAX_TARGETS) throw new Error(`${at}: at most ${MAX_TARGETS} targets`);
  const out = {};
  for (const name of names) {
    if (!TARGET_NAME_RE.test(name)) throw new Error(`${at}["${name}"]: the target name is lower-case letters, digits and dashes (starts with a letter, at most 31 characters)`);
    const v = raw[name];
    const dir = typeof v === 'string' ? v : v?.dir;
    const site = typeof v === 'string' ? name : (v?.site ?? name);
    if (typeof v !== 'string' && (typeof v !== 'object' || v === null || Array.isArray(v) || Object.keys(v).some((k) => !['dir', 'site'].includes(k)))) throw new Error(`${at}["${name}"]: a directory or { dir, site }`);
    if (typeof dir !== 'string' || !DIR_RE.test(dir)) throw new Error(`${at}["${name}"]: the directory is a relative project path (no "..", no absolute path)`);
    if (typeof site !== 'string' || !SITE_ID_RE.test(site)) throw new Error(`${at}["${name}"]: the site id is lower-case letters, digits and dashes`);
    out[name] = { dir: dir.replace(/\/+$/, '') || '.', site };
  }
  return out;
}

/** `webPrefix`: null or a relative path ending with `/` (the source prefix of `extraInputs` that feed the SSR bundle). */
export function validateWebPrefix(value, at = 'adapterOptions.deploy-firebase.webPrefix') {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !WEB_PREFIX_RE.test(value)) throw new Error(`${at}: a relative project path ending with "/" (no "..", no absolute path) or null`);
  return value;
}

/** The selected target names in the order of the config. An empty selection = every configured target; an unknown or repeated name is an error. */
export function selectTargets(targets, sites) {
  const all = Object.keys(targets);
  if (!all.length) throw new Error('no hosting target is configured (adapterOptions.deploy-firebase.hostingTargets)');
  const wanted = String(sites ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!wanted.length) return all;
  const bad = wanted.filter((s) => !Object.hasOwn(targets, s));
  if (bad.length) throw new Error(`unknown hosting target ${JSON.stringify(bad[0])} (configured: ${all.join(', ')})`);
  if (new Set(wanted).size !== wanted.length) throw new Error('a hosting target is listed twice');
  return all.filter((n) => wanted.includes(n));
}

/** The Firebase config holding only the hosting blocks of the selected targets; exactly one block per target site (fail closed). */
export function hostingConfigFor(firebaseJson, targets, names) {
  const all = Array.isArray(firebaseJson?.hosting) ? firebaseJson.hosting : (firebaseJson?.hosting ? [firebaseJson.hosting] : []);
  const blocks = names.map((name) => {
    const found = all.filter((h) => h?.site === targets[name].site);
    if (found.length !== 1) throw new Error(`firebase.json must hold exactly one hosting block with site ${targets[name].site} (target ${name}), found ${found.length}`);
    return found[0];
  });
  return { hosting: blocks };
}

/** `hosting:<site>,...` for the `--only` filter of the deploy command. */
export const onlyOf = (targets, names) => names.map((n) => `hosting:${targets[n].site}`).join(',');

/** The `{ target: site id }` map the rollback library takes. */
export const sitesMapOf = (targets) => Object.fromEntries(Object.entries(targets).map(([n, t]) => [n, t.site]));
