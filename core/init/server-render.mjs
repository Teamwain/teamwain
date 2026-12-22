// core/init/server-render.mjs - renders the server templates of the Dispatcher (templates/server/dispatcher: systemd units, install.sh, update.sh, README)
// from `config.server` into `deploy/server/dispatcher/` of a project. Pure: reads only the template directory and the schema, never the project, never executes anything.
// The defaults of every value are in the schema (`x-default` of `properties.server.properties.*`), not in this code. Fail closed: an invalid value, a state file
// outside the mounted state directory or any placeholder left over (except @NODE@, which install.sh fills in on the server) = an error, nothing is rendered.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { CONFIG_FILE, loadSchema } from '#core/config/index.mjs';
import { BOT_ALIAS } from '#core/dispatch/cli-names.mjs';

const TEMPLATES_DIR = resolve(import.meta.dirname, '..', '..', 'templates');

export const SERVER_TEMPLATES = 'server/dispatcher';
export const SERVER_TARGET = 'deploy/server/dispatcher';
/** Placeholders that survive the render on purpose (install.sh substitutes them on the server). */
export const INSTALL_TIME = Object.freeze(['NODE']);
// CLI name of the bot poll subcommand of `teamwain dispatch` (one definition: core/dispatch/cli-names.mjs).
export const BOT_SUBCOMMAND = BOT_ALIAS;
/** The state files of the Dispatcher (`files.*`): they live in the run state, not in the snapshot. */
const STATE_FILES = ['dispatchLedger', 'dispatchMetrics', 'dispatchControl', 'dispatchSignState', 'dispatchVetoLog', 'dispatchWatch'];
const DEFAULT_VETO_NAME = 'veto.jsonl';
const CODE_DIRS = ['core', 'adapters', 'bin', 'schemas'];
const SAFE_WORD = /^[A-Za-z0-9._/-]+$/;
const LEFTOVER = /@([A-Z][A-Z0-9_]*)@/g;

/** The values of `server.*`: the project value, else the schema default (`x-default`); `timezone` falls back to `project.timezone`. Validated against the schema patterns. */
export function serverValues(config, schema = loadSchema()) {
  const props = schema.properties?.server?.properties ?? {};
  const given = config?.server;
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new Error('server: expected an object (use {} for all defaults)');
  const out = {};
  for (const key of Object.keys(given)) if (!(key in props)) throw new Error(`server.${key}: unknown key`);
  for (const [key, spec] of Object.entries(props)) {
    let v = given[key] ?? spec['x-default'];
    if (key === 'timezone') v ??= config.project?.timezone ?? 'UTC';
    if (v === undefined) continue; // optional without a default (onFailureUnit)
    if (typeof v !== 'string' || (spec.pattern && !new RegExp(spec.pattern).test(v)) || v.includes('..')) throw new Error(`server.${key}: invalid value ${JSON.stringify(v)}`);
    out[key] = v;
  }
  return out;
}

const join2 = (...p) => posix.normalize(posix.join(...p));
const under = (dir, rel) => (dir === '.' ? rel : join2(dir, rel));

/** All substitution values (placeholder name -> text) for one config. */
export function serverVars(config, { schema } = {}) {
  const s = serverValues(config, schema);
  const files = config.files ?? {};
  for (const k of STATE_FILES) if (files[k] && !files[k].startsWith(`${s.stateRel}/`)) throw new Error(`files.${k} (${files[k]}) must lie below server.stateRel (${s.stateRel}/), the writable state directory`);
  const vetoRel = files.dispatchVetoLog ? files.dispatchVetoLog.slice(s.stateRel.length + 1) : DEFAULT_VETO_NAME;
  const pkg = s.packageDir;
  const dataFiles = Object.entries(files).filter(([k]) => !STATE_FILES.includes(k)).map(([, p]) => p);
  const codeDirs = CODE_DIRS.map((d) => under(pkg, d));
  const codeFiles = [under(pkg, 'package.json')];
  const dataPaths = [...new Set([CONFIG_FILE, ...dataFiles])];
  const daemonRel = under(pkg, 'core/dispatch/recenzent-sign-daemon.mjs');
  const vars = {
    USER: s.user, SIGN_USER: s.signUser, USAGE_USER: s.usageUser, USAGE_HOME: s.usageHome, FORBIDDEN_USER: s.forbiddenUser, RUNNER_LABEL: s.runnerLabel,
    PREFIX: s.prefix, SIGN_PREFIX: s.signPrefix, STATE_DIR: s.stateDir, STATE_REL: s.stateRel, STATE_MOUNT: join2(s.prefix, s.stateRel), USAGE_DIR: s.usageDir, UPDATE_DIR: s.updateDir,
    CONFIG_DIR: s.configDir, SIGN_CONFIG_DIR: s.signConfigDir, UNIT_PREFIX: s.unitPrefix, TIMEZONE: s.timezone,
    REPO: config.project.repo, BRANCH: config.project.defaultBranch ?? 'main',
    BIN: join2(s.prefix, under(pkg, 'bin/teamwain.mjs')), BOT_SUBCOMMAND,
    SIGN_SOCKET: `/run/${s.unitPrefix}-recenzent-sign/sock`, SIGN_DAEMON_REL: daemonRel, SIGN_DAEMON: join2(s.signPrefix, 'current', daemonRel),
    SIGN_CLIENT_REL: under(pkg, 'core/dispatch/recenzent-sign-client.mjs'), VETO_LOG: join2(s.stateDir, vetoRel),
    CODE_DIRS: codeDirs.join(' '), CODE_FILES: codeFiles.join(' '), DATA_PATHS: dataPaths.join(' '),
    SNAPSHOT_PATHS: [...codeDirs, ...codeFiles, ...dataPaths, SERVER_TARGET].join(' '),
    ON_FAILURE: s.onFailureUnit ? `OnFailure=${s.onFailureUnit}%n.service` : null,
  };
  for (const [k, v] of Object.entries(vars)) {
    if (v === null) continue;
    if (k === 'ON_FAILURE' || k === 'TIMEZONE') continue; // already validated by pattern
    for (const w of String(v).split(' ')) if (!SAFE_WORD.test(w)) throw new Error(`server: value of ${k} contains an unsafe word ${JSON.stringify(w)}`);
  }
  return vars;
}

/** One template text -> rendered text. A line that is only `@ON_FAILURE@` becomes the OnFailure line or disappears. `installTime` = placeholders that survive (install.sh fills them in). */
export function renderText(text, vars, name, installTime = INSTALL_TIME) {
  const withoutLine = vars.ON_FAILURE === null ? text.replace(/^@ON_FAILURE@\n/gm, '') : text;
  const out = withoutLine.replace(LEFTOVER, (m, k) => {
    if (installTime.includes(k)) return m;
    if (!(k in vars) || vars[k] === null) throw new Error(`${name}: placeholder @${k}@ has no value`);
    return vars[k];
  });
  const left = [...out.matchAll(LEFTOVER)].map((m) => m[1]).filter((k) => !installTime.includes(k));
  if (left.length) throw new Error(`${name}: unresolved placeholder(s) ${[...new Set(left)].join(', ')}`);
  return out;
}

/**
 * @param {object} config validated config with a `server` object
 * @returns {{ files: { path: string, text: string, mode: number, template: string }[], errors: string[] }}
 */
export function renderServerTemplates(config, { templatesDir = TEMPLATES_DIR, schema } = {}) {
  const dir = join(templatesDir, SERVER_TEMPLATES);
  const files = [];
  const errors = [];
  let vars;
  try { vars = serverVars(config, { schema }); } catch (e) { return { files, errors: [e.message] }; }
  for (const name of readdirSync(dir).sort()) {
    const src = join(dir, name);
    const verbatim = name.endsWith('.mjs'); // helper scripts are copied as they are (no placeholders)
    try {
      const raw = readFileSync(src, 'utf8');
      const target = renderText(name, vars, `file name ${name}`);
      files.push({ path: `${SERVER_TARGET}/${target}`, text: verbatim ? raw : renderText(raw, vars, name), mode: statSync(src).mode & 0o111 ? 0o755 : 0o644, template: `${SERVER_TEMPLATES}/${name}` });
    } catch (e) { errors.push(e.message); }
  }
  return { files, errors };
}
