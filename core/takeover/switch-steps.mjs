// core/takeover/switch-steps.mjs — T94l (#967): is there a step in a workflow whose work we do not know? One known purpose says nothing about the other steps. PURE, text only.
// The list names what certainly neither merges nor deploys; everything else is a question for a person.
import { harmlessCommands } from './switch-commands.mjs';

const HARMLESS_ACTION = /^(?:actions\/(?:checkout|cache|cache\/(?:save|restore)|upload-artifact|download-artifact|setup-(?:node|python|java|go|dotnet))|pnpm\/action-setup|oven-sh\/setup-bun|subosito\/flutter-action)@[\w./-]+$/;
const KEY = /^(\s*)((?:- +)?)([\w.-]+):(?: +(.*))?$/;
/** Shapes of YAML that say the same in another way (quoted keys, a space before the colon, braces, anchors, merged or explicit keys): we do not read them, so we do not claim to know them. */
const ODD = [/^\s*(?:- +)*[\w.-]+\s+:(?:\s|$)/, /^\s*(?:- +)*(?:"[^"]*"|'[^']*')\s*:/, /^\s*(?:- +)?(?:<<|\? |\{)/, /^\s*- +- /, /(?::|-) +[&*!][\w-]/, /[{,]\s*["']?(?:uses|run|steps|jobs|shell|working-directory)["']?\s*:/, /^\s*(?:steps|jobs)\s*:\s*[^\s#]/, /\t/];
const isBlock = (value) => /^[|>][-+\d]*(?:\s+#.*)?$/.test(value);
/** A value on one line; null = a shape we do not read. */
function plain(value) {
  const quoted = /^(?:"([^"\\]*)"|'([^']*)')\s*(?:#.*)?$/.exec(value);
  if (quoted) return quoted[1] ?? quoted[2];
  const text = value.replace(/(?:^|\s+)#.*$/, '').trim();
  return !text || /^["'[{&*!|>%@`]/.test(text) ? null : text;
}

/** Lines without empty ones and comments; a text block is one entry with its body. null = something we do not read. */
function entriesOf(text) {
  const lines = text.split(/\r?\n/);
  const depthOf = (line) => line.search(/\S/);
  const entries = [];
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (ODD.some((re) => re.test(line))) return null;
    const m = KEY.exec(line);
    const entry = { depth: depthOf(line), column: m ? m[1].length + m[2].length : depthOf(line), item: /^\s*-(?: |$)/.test(line), key: m?.[3] ?? null, value: m?.[4]?.trim() ?? '', body: null };
    const deeper = () => at + 1 < lines.length && (!lines[at + 1].trim() || depthOf(lines[at + 1]) > entry.column);
    if (m && isBlock(entry.value)) { const body = []; while (deeper()) { at += 1; body.push(lines[at].trim()); } entry.body = body.join('\n'); }
    entries.push(entry);
  }
  return entries;
}

/** The steps of every job, each with its keys; null = the workflow has a part we do not read. `folder` = where commands run unless a step says otherwise. */
function stepsOf(text) {
  const entries = entriesOf(text);
  if (!entries) return null;
  const steps = []; const folders = [];
  let list = null; // the list of steps we are in: `depth` of its dashes
  let step = null;
  for (const [at, e] of entries.entries()) {
    const next = entries[at + 1];
    if (['uses', 'run', 'shell', 'working-directory'].includes(e.key) && e.value && e.body === null && (plain(e.value) === null || next?.depth > e.column)) return null; // a value that goes on below, or in a shape we do not read
    if (list && (e.depth < list.depth || (e.depth === list.depth && !e.item))) { list = null; step = null; }
    if (e.key === 'steps') { if (list || !next?.item || next.depth < e.depth) return null; list = { depth: next.depth }; continue; }
    if (!list) {
      if (e.key === 'uses' || (e.key === 'run' && e.value)) return null;
      if (e.key === 'shell' && !['bash', 'sh'].includes(plain(e.value))) return null;
      if (e.key === 'working-directory') folders.push(plain(e.value));
      continue;
    }
    if (e.depth === list.depth) { step = { column: e.column, keys: new Map() }; steps.push(step); }
    if (e.column === step.column && e.key) { if (step.keys.has(e.key)) return null; step.keys.set(e.key, e.body ?? (e.value ? plain(e.value) : null)); } else if (['uses', 'run'].includes(e.key)) return null;
  }
  return folders.length > 1 ? null : { steps, folder: folders[0] ?? '' };
}

/** @param {(path: string) => string | undefined} read of the project: a script of package.json is judged by what it runs @returns {boolean} true = something in it is not on the list, or cannot be read */
export function hasUnknownStep(text, read) {
  const found = stepsOf(text);
  if (!found?.steps.length) return true;
  return found.steps.some(({ keys }) => {
    if (keys.has('uses') === keys.has('run')) return true;
    if (keys.has('uses')) return !HARMLESS_ACTION.test(keys.get('uses') ?? '');
    const run = keys.get('run');
    if (!run?.trim() || (keys.has('shell') && !['bash', 'sh'].includes(keys.get('shell')))) return true;
    const dir = keys.has('working-directory') ? keys.get('working-directory') : found.folder;
    return dir === null || (dir !== '' && !/^(?:\.\/)?[\w-][\w./-]*$/.test(dir)) || dir.includes('..') || !harmlessCommands(run, { dir: dir.replace(/^\.\/|\/$/g, ''), read });
  });
}

/** Settings of services outside GitHub Actions that merge or deploy by themselves; we cannot switch them off. A build service may only test: that is a question for a person too. */
export const SERVICES = Object.freeze({
  merge: /^(?:\.mergify\.ya?ml|\.github\/mergify\.ya?ml|\.mergify\/config\.ya?ml|\.kodiak\.toml|\.github\/\.kodiak\.toml|bors\.toml|\.github\/bors\.toml|\.prow\.ya?ml|\.github\/auto-?merge\.ya?ml)$/,
  deploy: /(?:^|\/)(?:vercel\.json|now\.json|netlify\.toml|render\.yaml|fly\.toml|railway\.(?:json|toml)|amplify\.yml|app\.yaml|Procfile|wrangler\.(?:toml|jsonc?)|\.circleci\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|\.?azure-pipelines[\w.-]*\.ya?ml|\.travis\.ya?ml|bitbucket-pipelines\.ya?ml|cloudbuild\.(?:ya?ml|json)|apphosting(?:\.[\w-]+)?\.ya?ml|codemagic\.ya?ml)$/,
});
const RENOVATE = /^(?:(?:\.github\/|\.gitlab\/)?renovate\.json5?|\.renovaterc(?:\.json5?)?|package\.json)$/;
/** Automerge that is on, also by a preset of Renovate (`:automergeMinor`). The words around it (its type, its schedule) switch nothing on. */
const AUTOMERGE = /(?<!platform)automerge(?!Type|Strategy|Schedule)(?!["']?\s*:\s*false\b)/i;
/** Settings kept in another repository (`local>acme/config`): they may merge too and we do not see them. */
const ELSEWHERE = /["'](?:local|github|gitlab|gitea|forgejo|bitbucket)>|["']https?:\/\/[^"']+\.json5?["']/;
/** Presets that come with Renovate; its names without one of these are packages of npm (`@acme/renovate-config`, `acme`), so settings kept elsewhere too. */
const BUILT_IN = /^(?:abandonments|compatibility|config|customManagers|default|docker|global|group|helpers|mergeConfidence|monorepo|npm|packages|preview|regexManagers|replacements|schedule|security|workarounds)?:/;
const foreignPreset = (text) => [...text.matchAll(/\bextends["']?\s*:\s*(\[[^\]]*|"[^"\n]*"|'[^'\n]*')/g)].some(([, list]) => [...list.matchAll(/"([^"\n]*)"|'([^'\n]*)'/g)].some((m) => !BUILT_IN.test(m[1] ?? m[2])));
function renovateMerges(path, text) {
  if (path !== 'package.json') return text === undefined || AUTOMERGE.test(text) || foreignPreset(text) || ELSEWHERE.test(text.replace(/["']\$schema["']\s*:\s*["'][^"']*["']/g, ''));
  try { const own = JSON.parse(text).renovate; return own !== undefined && renovateMerges('', JSON.stringify(own)); } catch { return false; }
}
/** Is the file a setting of a service that does the part? @param {(path: string) => string | undefined} read */
export const isService = (part, path, read) => SERVICES[part]?.test(path) === true || (part === 'merge' && RENOVATE.test(path) && renovateMerges(path, read(path)));
