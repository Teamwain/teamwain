// T88f (#825): one internal app of a company must not reach the data of another. Runs as the FIRST part of the deploy command that is written in Cloudflare
// (never in the repository of the app), from a pinned Teamwain version. Whoever controls that repository is the attacker here:
// - The approved card = the arguments of the command: own name, team, app number, databases, storage. Nothing in the repository can add to it.
// - Deny by default: the app's wrangler.toml may differ from the template of THIS version only in what the card allows. An unknown key, table or spelling stops the deploy.
// - Wrangler never sees the repository. A clean folder gets the checked files and a configuration made here, so a second configuration file, a redirect,
//   a symbolic link or a file that two parsers read differently has nothing to act on.
// - `no_bundle`: the bundler of wrangler obeys package.json (`browser` can swap a lock file for another) and can import any file of the build machine, the deploy key included.
// No code of the app is run. No dependency: this file must work without `npm ci`.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const TEMPLATE = fileURLToPath(new URL('../../templates/starter-app/web-internal', import.meta.url));
const CONFIG = 'wrangler.toml';
const OWN_CODE = 'app.mjs'; // the only file of the template's src/ that belongs to the app; the rest is the lock
/** The build variable of Cloudflare that holds the card (T112, #1236): a deploy command may have 512 characters at most and databases would not fit in. Like SKIP_DEPENDENCY_INSTALL it is set by the owner in Cloudflare, the repository cannot change it. */
export const CARD = 'TEAMWAIN_CARD';
const CARD_KEYS = ['name', 'team', 'aud', 'watch', 'd1', 'r2', 'branch']; // never where the app is and where the checked files go
const RESERVED = ['people-gate', 'people-admin', 'company-desk', 'company-core'];
const NO_AUD_YET = 'SET_ACCESS_AUD'; // allowed on the card before Cloudflare gives the app its number: the app stays locked
const FORMS = {
  name: /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
  team: /^[a-z0-9][a-z0-9-]{0,62}\.cloudflareaccess\.com$/,
  aud: /^(?:[0-9a-f]{64}|SET_ACCESS_AUD)$/,
  watch: /^[0-9a-f]{32}\.access$/, // the machine sign-in by which the office of the company asks "are you all right?"
  d1: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
  r2: /^(?:(?:eu|fedramp)\/)?[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/,
};
/** Scripts that Cloudflare or npm never start by themselves. `build` is allowed only as the placeholder that Teamwain writes. */
const HARMLESS_SCRIPTS = ['check', 'check:full', 'test'];
const PACKAGE_KEYS = ['name', 'version', 'private', 'type', 'description', 'license', 'scripts'];
const PLACEHOLDER_BUILD = /^node -e "console\.log\(\(process\.env\.GITHUB_ACTIONS \? '::warning::' : ''\) \+ '[^'"\\$`]*'\)"$/;

/**
 * Files by which Cloudflare picks and installs versions of tools BEFORE the deploy command, so before this guard, even with SKIP_DEPENDENCY_INSTALL.
 * The guard cannot undo that; it only makes sure that an app with such a file is never deployed. Lower case, compared without regard to case.
 * Source: "Build image", Overriding default versions, https://developers.cloudflare.com/workers/ci-cd/builds/build-image/ + the settings files of package managers.
 */
const TOOL_VERSION_FILES = [
  '.tool-versions', '.nvmrc', '.node-version', '.python-version', 'runtime.txt', '.ruby-version', '.go-version', '.bun-version',
  '.yarnrc.yml', '.yarnrc', '.npmrc', 'bunfig.toml',
];

const stop = (message) => { throw new Error(message); };
const show = (value) => JSON.stringify(value);
/** One line of the log. What comes from the repository must not start a line of its own that looks like an answer of the guard, nor turn the text around. */
const oneLine = (text) => String(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?').slice(0, 500);

/** The words of the card. No shell reads it, so there are no quotation marks in it; the values themselves are checked by `readCard`. */
export function cardWords(text = '') {
  const words = text.split(/\s+/).filter(Boolean);
  for (const w of words) if (w.startsWith('--') ? !CARD_KEYS.includes(/^--([^=]*)/.exec(w)[1]) : !/^[\w./-]+$/.test(w)) stop(`${CARD}: ${show(w)} is not allowed`);
  return words;
}

/** The card and the two folders from the command line. A repeated single value is refused: only one of the two would count. */
export function readCard(argv) {
  const text = { type: 'string' };
  const many = { type: 'string', multiple: true, default: [] };
  const { values, tokens } = parseArgs({ args: argv, tokens: true, options: { app: text, out: text, branch: { ...text, default: 'main' }, name: text, team: text, aud: text, watch: text, d1: many, r2: many } });
  const seen = new Set();
  for (const { name } of tokens) {
    if (seen.has(name) && !['d1', 'r2'].includes(name)) stop(`the deploy command${CARD_KEYS.includes(name) ? ` and ${CARD}` : ''} holds --${name} twice`);
    seen.add(name);
  }
  for (const key of ['app', 'out', 'name', 'team', 'aud']) if (!values[key]) stop(`the deploy command ${CARD_KEYS.includes(key) ? `and ${CARD} have` : 'has'} no --${key}`);
  for (const [key, form] of Object.entries(FORMS)) for (const v of [values[key] ?? []].flat()) if (!form.test(v)) stop(`--${key} ${show(v)} in the deploy command is not valid`);
  if (RESERVED.includes(values.name)) stop(`--name ${values.name} belongs to the administration of the company, not to an app`);
  return values;
}

/** The build as the owner set it in Cloudflare; the repository cannot change these variables. */
function checkBuild(env, branch) {
  if (!['1', 'true'].includes(env.SKIP_DEPENDENCY_INSTALL)) stop('the build variable SKIP_DEPENDENCY_INSTALL = 1 is missing in Cloudflare: without it code from the repository runs before this check');
  if (env.WORKERS_CI_BRANCH !== branch) stop(`only the branch ${show(branch)} may be deployed, this is ${show(env.WORKERS_CI_BRANCH ?? 'not a Cloudflare build')}`);
}

/** Bytes of a regular file. A symbolic link is not followed. */
function readPlain(file, label) {
  let fd;
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) { return stop(`${show(label)} cannot be read as an ordinary file (${e.code})`); }
  try { return fstatSync(fd).isFile() ? readFileSync(fd) : stop(`${show(label)} is not an ordinary file`); } finally { closeSync(fd); }
}

/** Every file under `root/top` as Map(path -> bytes); anything but folders and ordinary files stops the deploy. */
function readTree(root, top) {
  const files = new Map();
  const walk = (rel) => {
    if (!lstatSync(join(root, rel), { throwIfNoEntry: false })?.isDirectory()) stop(`${show(rel)} is missing or is not an ordinary folder`);
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(path); else files.set(path, readPlain(join(root, path), path));
    }
  };
  walk(top);
  return files;
}

/** Strict reader of the few TOML spellings the template uses: `[table]`, `[[list]]`, `key = "text" | true | false`. Everything else stops. -> { '': {}, table: {}, list: [{}] } */
export function readToml(text) {
  const doc = Object.assign(Object.create(null), { '': Object.create(null) });
  let into = doc[''];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '').trim();
    const where = `${CONFIG} line ${i + 1}`;
    if (line === '' || line.startsWith('#')) return;
    const list = /^\[\[([a-z0-9_]+)\]\]\s*(?:#.*)?$/.exec(line)?.[1];
    const table = /^\[([a-z0-9_]+)\]\s*(?:#.*)?$/.exec(line)?.[1];
    if (list ?? table) {
      into = Object.create(null);
      if (table && table in doc) stop(`${where}: ${table} is there twice`);
      if (table) doc[table] = into;
      else if (Array.isArray(doc[list] ??= [])) doc[list].push(into);
      else stop(`${where}: ${list} is there twice`);
      return;
    }
    const pair = /^([A-Za-z0-9_]+)\s*=\s*(?:"([ !#-[\]-~]*)"|(true|false))\s*(?:#.*)?$/.exec(line) ?? stop(`${where} is not allowed: ${show(line.slice(0, 80))}`);
    const [, key, string, bool] = pair;
    if (key in into) stop(`${where}: ${key} is there twice`);
    into[key] = string ?? bool === 'true';
  });
  return doc;
}

/** The two objects must have the same keys and values; `card[key]` may stand in place of the template's `SET_...`. */
function sameTable(actual, expected, card, where) {
  if (!actual || Array.isArray(actual)) stop(`${where} is missing or has another shape`);
  for (const key of Object.keys(actual)) if (!(key in expected)) stop(`${where}: ${show(key)} is not allowed`);
  for (const [key, value] of Object.entries(expected)) {
    if (!(key in actual)) stop(`${where}: ${key} is missing`);
    if (actual[key] !== value && !(Object.hasOwn(card, key) && actual[key] === card[key])) stop(`${where}: ${key} = ${show(actual[key])} is not ${Object.hasOwn(card, key) ? 'the value approved in the deploy command' : `${show(value)} as in the template`}`);
  }
}

/** Databases or storage of the app: only what the card names, only the known keys. */
function approvedList(entries = [], { keys, optional = [], id, card, what }) {
  if (!Array.isArray(entries)) stop(`${what} has another shape`);
  return entries.map((entry) => {
    for (const key of Object.keys(entry)) if (![...keys, ...optional].includes(key)) stop(`${what}: ${show(key)} is not allowed`);
    for (const key of keys) if (typeof entry[key] !== 'string') stop(`${what}: ${key} is missing`);
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(entry.binding)) stop(`${what}: binding ${show(entry.binding)} must be capital letters`);
    if (entry.bucket_name?.includes('/')) stop(`${what}: bucket_name ${show(entry.bucket_name)} may not hold a slash; the place belongs to jurisdiction`);
    if (!card.includes(id(entry))) stop(`${what}: ${show(id(entry))} is not approved for this app in the deploy command`);
    return { ...entry };
  });
}

/** The configuration that is really deployed: the template + the card + the approved databases and storage. */
export function deployConfig(actual, template, card) {
  const { d1_databases, r2_buckets, ...rest } = actual;
  const vars = { TEAM_DOMAIN: card.team, ACCESS_AUD: card.aud };
  for (const part of Object.keys(rest)) if (!(part in template)) stop(`${CONFIG}: the part ${show(part)} is not allowed`);
  sameTable(rest[''], template[''], { name: card.name }, CONFIG);
  sameTable(rest.assets, template.assets, {}, '[assets]');
  sameTable(rest.vars, template.vars, vars, '[vars]');
  if (rest.services?.length !== template.services.length) stop('[[services]]: exactly one connection is allowed, the list of people');
  sameTable(rest.services[0], template.services[0], {}, '[[services]]');
  const d1 = approvedList(d1_databases, { keys: ['binding', 'database_name', 'database_id'], id: (e) => e.database_id, card: card.d1, what: '[[d1_databases]]' });
  const r2 = approvedList(r2_buckets, { keys: ['binding', 'bucket_name'], optional: ['jurisdiction'], id: (e) => ('jurisdiction' in e ? `${e.jurisdiction}/` : '') + e.bucket_name, card: card.r2, what: '[[r2_buckets]]' });
  // The office of the company (#1203): the app cannot ask for this connection and cannot say in it who it is, both come only from the approved card.
  const office = card.watch ? { vars: { WATCH_ID: card.watch }, services: card.aud === NO_AUD_YET ? [] : [{ binding: 'COMPANY', service: 'company-core', entrypoint: 'ForApps', props: { aud: card.aud } }], own: { version_metadata: { binding: 'VERSION' } } } : { vars: {}, services: [], own: {} };
  const names = [...Object.keys(vars), ...(card.watch ? ['WATCH_ID', 'COMPANY', 'VERSION'] : []), template.assets.binding, template.services[0].binding, ...d1.map((e) => e.binding), ...r2.map((e) => e.binding)];
  if (new Set(names).size !== names.length) stop(`${CONFIG}: two things have the same binding name`);
  return {
    ...template[''], name: card.name, no_bundle: true, rules: [{ type: 'ESModule', globs: ['**/*.mjs'] }],
    assets: template.assets, vars: { ...vars, ...office.vars }, services: [...template.services, ...office.services], ...office.own, d1_databases: d1, r2_buckets: r2,
  };
}

/** Nothing of the app is built: no package, no script that an install or a build would start. */
function checkPackage(text) {
  let pkg;
  try { pkg = JSON.parse(text); } catch { stop('package.json is not valid JSON'); } // the message of JSON.parse would quote the file
  for (const key of Object.keys(pkg)) if (!PACKAGE_KEYS.includes(key)) stop(`package.json: ${show(key)} is not allowed, the app has no packages and no build`);
  for (const [name, command] of Object.entries(pkg.scripts ?? {})) {
    if (!HARMLESS_SCRIPTS.includes(name) && !(name === 'build' && PLACEHOLDER_BUILD.test(command))) stop(`package.json: the script ${show(name)} is not allowed, the app has no build of its own`);
  }
}

/** Checks the app and writes the clean folder `card.out`. Throws before anything is written when something is wrong. */
export function guardApp(card, env) {
  checkBuild(env, card.branch);
  const app = resolve(card.app);
  const out = resolve(card.out);
  if (!relative(app, out).startsWith(`..${sep}`)) stop('--out must be outside the app');
  for (const name of readdirSync(app)) {
    if (/^\.?(?:wrangler|cloudflare\.config)/i.test(name) && name !== CONFIG) stop(`${show(name)}: the only settings file of the app is ${CONFIG}`);
    if (TOOL_VERSION_FILES.includes(name.toLowerCase())) stop(`${show(name)}: podle tohoto souboru nebo složky si Cloudflare vybírá nástroje ještě před touto bezpečnostní kontrolou, a tím ji obchází; smaž ho z projektu a nasaď znovu`);
    if (name === 'package.json') checkPackage(readPlain(join(app, name), name).toString('utf8'));
  }
  const config = deployConfig(readToml(readPlain(join(app, CONFIG), CONFIG).toString('utf8')), readToml(readFileSync(join(TEMPLATE, CONFIG), 'utf8')), card);
  const code = readTree(app, 'src');
  for (const path of code.keys()) if (!/^src(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)+\.mjs$/.test(path)) stop(`${show(path)}: src/ may hold only .mjs files with plain names`);
  for (const [path, bytes] of readTree(TEMPLATE, 'src')) {
    if (path !== `src/${OWN_CODE}` && !code.get(path)?.equals(bytes)) stop(`${path}: the lock is changed or missing; put back the file of this Teamwain version`);
  }
  const files = new Map([...code, ...readTree(app, 'public'), ['wrangler.json', JSON.stringify(config, null, 2)]]);
  mkdirSync(out); // fails when it exists: nobody may prepare the folder in advance
  for (const [path, bytes] of files) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), bytes, { flag: 'wx' });
  }
  return config;
}

/** CLI body; returns the exit code. Whatever goes wrong = 1, so the `&&` of the deploy command never reaches the deploy. */
export function main(argv = process.argv.slice(2), { env = process.env, out = console.log, err = console.error } = {}) {
  try {
    const card = readCard([...argv, ...cardWords(env[CARD])]);
    const config = guardApp(card, env);
    out(`✅ internal-guard: ${card.name} may be deployed (databases ${config.d1_databases.length}, storage ${config.r2_buckets.length})`);
    if (card.aud === NO_AUD_YET) out('   --aud is not filled in yet: the app stays locked for everybody.');
    return 0;
  } catch (e) {
    err(`❌ internal-guard: ${oneLine(e.message)}\n   Nothing was deployed, the version before keeps running.`);
    return 1;
  }
}
