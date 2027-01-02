// core/init/node-project.mjs — T9e (#244): a target repository WITHOUT `package.json` must not get a red CI right after the install.
// The factory writes `install: npm ci --ignore-scripts` and `npm run check` / `check:full` / `build` into the config; an empty repository has no package.json, so
// `npm ci` fails. This module renders the MINIMAL package.json (+ package-lock.json, so `npm ci` keeps working and the config default stays untouched)
// and reports the scripts an EXISTING package.json lacks. An existing package.json is never changed.
import { NO_CHECKS_MESSAGE } from '#core/checks/lib/no-checks.mjs';
import { readText, stateOf } from './fs-safe.mjs';

export const PACKAGE_FILE = 'package.json';
export const LOCK_FILE = 'package-lock.json';
/** What the placeholder scripts print (one constant, shared with the runner). It must never read like passed tests (T25-0, #798). */
export { NO_CHECKS_MESSAGE };
/** The npm scripts the factory commands call (`commands.build|check|checkFull` default to `npm run <name>`). */
export const PLACEHOLDER_SCRIPTS = Object.freeze(['build', 'check', 'check:full']);
/** `packageJson` answer / option values: `create` = write the minimal files when missing; `own` = the project has another stack, commands are given by the person. */
export const PACKAGE_MODES = Object.freeze(['create', 'own']);
/** The command names the person may override (keys of `config.commands`). */
export const COMMAND_KEYS = Object.freeze(['install', 'build', 'check', 'checkFull']);

/** npm package name from `owner/name`: lower case, only `a-z 0-9 - _ .`, never empty. */
export const packageNameOf = (repo) => (String(repo ?? '').split('/').pop().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+/, '') || 'project');

const jsonText = (o) => `${JSON.stringify(o, null, 2)}\n`;

/** The minimal package.json: private, no dependencies, the placeholder scripts only print the message and exit 0 (on GitHub also as a warning on the run). */
export function minimalPackageJson(repo) {
  const echo = `node -e "console.log((process.env.GITHUB_ACTIONS ? '::warning::' : '') + '${NO_CHECKS_MESSAGE}')"`;
  return jsonText({ name: packageNameOf(repo), version: '0.0.0', private: true, scripts: Object.fromEntries(PLACEHOLDER_SCRIPTS.map((s) => [s, echo])) });
}

/** The matching lockfile of a project without dependencies (lockfileVersion 3): `npm ci` accepts it and installs nothing. */
export function minimalLockfile(repo) {
  const name = packageNameOf(repo);
  return jsonText({ name, version: '0.0.0', lockfileVersion: 3, requires: true, packages: { '': { name, version: '0.0.0' } } });
}

/** `true` when the project has no package.json (a symlink or directory of that name throws, as everywhere in init). */
export const lacksPackageJson = (root) => stateOf(root, PACKAGE_FILE) === 'missing';

/** `npm run <script>` -> `<script>`; anything else (another tool, `npm test`) -> undefined (nothing to verify). */
export const npmScriptOf = (command) => /^npm run ([A-Za-z0-9:_-]+)(?:\s|$)/.exec(String(command ?? '').trim())?.[1];

/**
 * The scripts the factory commands call that the project's package.json lacks. Never throws: no / unreadable package.json -> `[]` (the caller decides).
 * @param {string} root project root
 * @param {Record<string,string>} commands `config.commands` (build, check, checkFull)
 * @returns {string[]} script names, in the order of the commands
 */
export function missingScripts(root, commands) {
  let scripts;
  try { if (stateOf(root, PACKAGE_FILE) !== 'file') return []; scripts = JSON.parse(readText(root, PACKAGE_FILE)).scripts ?? {}; } catch { return []; }
  const wanted = ['build', 'check', 'checkFull'].map((k) => npmScriptOf(commands?.[k])).filter(Boolean);
  return [...new Set(wanted)].filter((s) => typeof scripts[s] !== 'string');
}

/** A command line -> argv (the checks file runs without a shell: one element per argument). Quotes are not supported on purpose: a command that needs them belongs into an npm script. */
export const splitArgv = (command) => String(command ?? '').trim().split(/\s+/).filter(Boolean);
