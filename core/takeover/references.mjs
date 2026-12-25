// core/takeover/references.mjs — which files a file that stays still needs, so that the removal (remove.mjs) never leaves something that starts or loads a deleted file: a hook in `.claude/settings.json`
// that points to a missing script refuses every command of the AI in a cloud session. A file that starts or loads others (`loadsOthers`) holds what it names; any other file holds the hooks and scripts
// whose whole path it names, because no list of names knows every tool. Only a text for people (.md, .txt) and a comment on a line of its own in code are a mention: it breaks nothing and is only named. A link is `sure` (the path stands in the
// code of a file that starts others) or `maybe` (everything less certain: a comment behind the code, a list of paths, a folder, a pattern, the bare name, other letter case): both hold the file, the report words them differently. Not recognised: a workflow named without its folder (`gh workflow run x.yml`), a script whose own name the code puts together from variables or writes without its extension behind one (`require(dir + '/x')`).
import { posix } from 'node:path';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { BLOCKS_TARGET, INDEX_FILE } from '#core/blocks/blocks.mjs';
import { UPSTREAM_REPO } from '#core/update/constants.mjs';

/** Files that start or load other files: scripts, pages, workflows, package.json, git hooks, the settings of the AI tools and the index of the building blocks (the AI opens what it names). */
const LOADS = /(?:^|\/)(?:package\.json|Makefile|Dockerfile|justfile)$|\.(?:[cm]?[jt]sx?|vue|html|sh|bash|ps1|cmd|bat|py|rb|ya?ml|toml)$|^\.(?:claude|codex|gemini|cursor|windsurf|opencode|agents|vscode)\/.*\.json$|^\.(?:husky|githooks)\//i;
/** Commands, prompts, skills and helpers of the AI tools: a text, but the AI does what it says. */
const AI_COMMANDS = /(?:^|\/)\.(?:claude|codex|gemini|cursor|windsurf|opencode|agents|github)\/(?:.*\/)?(?:commands?|prompts|skills|agents|workflows|chatmodes)\/.*\.(?:md|mdc|txt|toml)$/i;
/** A text for people. */
const PROSE = /\.(?:md|txt)$/i;
const BLOCKS_INDEX = `${BLOCKS_TARGET}/${INDEX_FILE}`;
/** By its name, or by its first line (`#!`): a script needs no extension. */
export const loadsOthers = (path, text = '') => LOADS.test(path) || AI_COMMANDS.test(path) || path === BLOCKS_INDEX || path === CONFIG_FILE || text.startsWith('#!');
/** Settings of tools, which may name a command: `.lintstagedrc`, any `.json` in the root of the project, elsewhere one with a name of settings. Not large data in `.json`. */
const SETTINGS = /(?:^|\/)\.[^./]+$|^[^/]+\.json[c5]?$|(?:^|\/)(?:\.[^/]+|turbo|composer|deno|nx|project|lerna|tasks|launch|[^/]*(?:config|settings|rc))\.json[c5]?$/i;
/** They look like settings, but a program writes them, they are often binary or large and start nothing. */
const GENERATED = /(?:^|\/)(?:\.(?:DS_Store|localized|coverage|[\w-]*(?:cache|history|buildinfo))|package-lock\.json|npm-shrinkwrap\.json)$/i;
/** What by its name may start others, although nobody could read it: a script or settings. */
export const loadsByName = (path) => loadsOthers(path) || (SETTINGS.test(path) && !GENERATED.test(path));
/** A file nobody could read may be a script also because it has no extension. */
export const mayLoad = (path) => loadsByName(path) || !posix.basename(path).includes('.');
/** Hooks and scripts: what something else starts. A mention of their folder holds them; the other files of a folder it does not. */
export const isStarted = (path) => /\.(?:[cm]?[jt]s|sh|bash|ps1|cmd|bat|py|rb)$/i.test(path);

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The path as a whole: not a part of a longer name (`risk.json` in `gate-risk.json`). A folder may stand before it (`$CLAUDE_PROJECT_DIR/.claude/…`). */
const has = (text, path) => text.includes(path) && new RegExp(`(?<![\\w.-])${escaped(path)}(?![\\w-]|\\.\\w)`).test(text);
/** The text as it is and, when it has any, with the paths of Windows (`\`, in JSON `\\`; `%~dp0` = the folder of the script) written with `/` and without the empty step `/./`. */
const spellings = (text) => (/\\|\/\.\/|%~dp0/i.test(text) ? [text, text.replace(/%~dp0/gi, './').replace(/\\+\/?/g, '/').replace(/(?:\/\.)+(?=\/)/g, '')] : [text]);
/** `join('.claude', 'hooks', 'x.mjs')` as one path. */
const joined = (text) => text.replace(/(['"`])\s*,\s*(['"`])/g, '/');

function written(from, text, path) {
  if (has(text, path)) return true;
  const near = posix.relative(posix.dirname(from), path);
  return near.includes('/') ? has(text, near) : has(text, `./${near}`);
}
/** Is `path` written in the text of `from`: from the root of the project, or from the folder of that file (`./x.mjs`, `sub/x.md`)? */
export const mentions = (from, text, path) => spellings(text).some((t) => written(from, t, path));

/** The folder itself or a pattern in it (`.claude/hooks`, `.claude/hooks/.`, `.claude/hooks/*.mjs`), not one certain file of it. A plain word (`deploy`) is a folder only with `/` behind it. */
function hasFolder(text, folder) {
  if (!text.includes(folder)) return false;
  const pattern = `/[^\\s'"\`/]*[*?{$%[]`;
  const plain = !/[/.]/.test(folder);
  return new RegExp(plain ? `(?<![\\w.-]|\\w/)${folder}(?:/\\.?(?![\\w.-])|${pattern})` : `(?<![\\w.-])${escaped(folder)}(?:(?:/\\.?)?(?![\\w./-])|${pattern})`).test(text);
}
const foldersAbove = (path) => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'));
/** `path` => does the text name a folder it is in? Every folder is looked for once. */
function folderFinder(from, texts) {
  const found = new Map();
  const look = (folder) => {
    const near = posix.relative(posix.dirname(from), folder);
    // from another top folder the way there ends with the whole path, which is looked for anyway
    const forms = from.split('/')[0] !== folder.split('/')[0] || /^[./]*$/.test(near) ? [folder] : [folder, near, `./${near}`];
    return texts.some((t) => forms.some((form) => hasFolder(t, form)));
  };
  return (path) => foldersAbove(path).some((folder) => { if (!found.has(folder)) found.set(folder, look(folder)); return found.get(folder); });
}

const stemOf = (path) => posix.basename(path).replace(/\.\w+$/, '');
/** Which of `paths` can be written in the text at all, in any letter case: a cheap look for the bare names, so that a project of thousands of files is gone through in seconds. */
export function candidates(paths) {
  const any = new RegExp(paths.map((p) => escaped(stemOf(p))).join('|') || '(?!)', 'i');
  return (text) => {
    if (!any.test(text)) return new Set();
    const low = text.toLowerCase();
    return new Set(paths.filter((p) => low.includes(stemOf(p).toLowerCase())));
  };
}

const JS = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html)$/i;
/** `import '../.claude/hooks/x'`: the bundler adds the extension. */
const withoutExtension = (from, texts, path) => JS.test(from) && JS.test(path) && texts.some((t) => written(from, t, path.replace(/\.\w+$/, '')));

/** A folder only the running code knows, up to its `/`: `$DIR/`, `${dir}/`, `$(dirname "$0")/`, `%DIR%/`, `%s/`, or a text that begins with `/` (`__dirname + '/x.mjs'`). */
const UNKNOWN_FOLDER = '(?:[$%)}\\]][\\w.:-]*|[\'"`])/+(?:\\.{1,2}/)*';
/**
 * The script by its name alone (`cd .claude/hooks && node x.mjs`). `./x.mjs` too, but not in JavaScript: there it is the file beside.
 * Or behind an unknown folder, also with the end of its own path (`$ROOT/hooks/x.mjs`); a certain other folder (`other/x.mjs`, `$ROOT/other/x.mjs`) is another file.
 */
function byName(from, text, path) {
  const own = path.split('/').slice(0, -1).reduce((above, folder) => `(?:${above}${escaped(folder)}/)?`, '');
  return new RegExp(`(?:(?<![\\w./$-])${JS.test(from) ? '' : '(?:\\./)?'}|${UNKNOWN_FOLDER}${own})${escaped(posix.basename(path))}(?![\\w-]|\\.\\w)`).test(text);
}

/** The words with `**\/` in them. Looked for from the stars outwards and not far, so a file of one long line costs nothing. */
const REACH = 200;
const globWords = (text) => [...text.matchAll(/\*\*\//g)].map(({ index }) => text.slice(Math.max(0, index - REACH), index).split(/[^\w./@$*{}-]/).at(-1) + /^[^\s'"`;]*/.exec(text.slice(index, index + REACH))[0]);
const GLOB_PARTS = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]', '{': '(?:', '}': ')', ',': '|' };
/** A pattern over folders (`**\/*.{js,mjs}`) as an expression; null = it says nothing about a kind of file (`**\/*`) or is not a pattern. */
function globRegExp(glob) {
  const plain = glob.replace(/^(?:\.{1,2}\/|\$\{?\w+\}?\/)+/, '').replace(/([?*+@])\(([^()]*)\)/g, (_, sign, inner) => `{${inner.replaceAll('|', ',')}${/[?*]/.test(sign) ? ',' : ''}}`)
    .replace(/[)\],]+$/, '').replace(/(?:\*\*\/)+/g, '**/');
  if (/^[*/]*$/.test(plain)) return null;
  try { return new RegExp(`^${plain.replace(/\*\*\/|\*\*|[*?{},]|[^\w/]/g, (c) => GLOB_PARTS[c] ?? escaped(c))}$`); } catch { return null; }
}
/** The patterns of a text, from the root of the project or from the folder of that file. */
function globsIn(from, texts) {
  const found = texts.flatMap(globWords);
  const all = [...new Set(found)].map(globRegExp).filter(Boolean);
  const above = `${posix.dirname(from)}/`.toLowerCase();
  return (path) => all.some((re) => re.test(path) || (path.startsWith(above) && re.test(path.slice(above.length))));
}

const withoutComments = (text) => text.replace(/^\s*(?:#(?!!)|\/\/|\/\*|\*\s).*$/gm, '');
/** Keys whose list only names paths: filters of workflows and tools, permissions of the AI. */
const LIST = `["']?\\b(?:paths(?:-ignore)?|ignores?|ignorePatterns|globalIgnores|exclude|files|allow|deny|ask)["']?`;
const LISTS = new RegExp(`^([ \\t]*)${LIST}[ \\t]*:[ \\t]*(?:#.*)?\\r?\\n(?:\\1[ \\t]*(?:-[ \\t].*|#.*)?(?:\\r?\\n|$))+|${LIST}\\s*[:=(]\\s*\\[[^\\]]*\\]`, 'gm');
/** What surely runs: without the comments behind the code and without the lists of paths. It decides only about the words of the report, so a wrong guess never deletes a file. */
const surely = (code) => code.replace(LISTS, '').replace(/(?<=[\s;])(?:#(?!!)|\/\/).*$|\/\*.*?\*\/|<!--[\s\S]*?-->|^[ \t]*(?:@?rem\s|::).*$/gim, '');

/** The data files the settings name; Teamwain reads them in every run. */
const dataOf = (text) => { try { return Object.values(JSON.parse(text).files ?? {}).filter((v) => typeof v === 'string'); } catch { return []; } };

/**
 * Which of `paths` the file `from` needs, and how certain it is.
 * A file that is not known to start others holds only hooks and scripts, and only as `maybe`; a text for people holds nothing.
 * The settings hold their data files only while a workflow of Teamwain is left in the project (`runs`): without one nothing reads them.
 * @param {Set<string>} [near] result of `candidates` for this text
 * @returns {Map<string, 'sure'|'maybe'>}
 */
export function neededBy(from, text, paths, { runs, near = candidates(paths)(text) }) {
  const loads = loadsOthers(from, text);
  if (!loads && (PROSE.test(from) || text.includes('\0') || !(near.size || /\*\*[\\/]/.test(text)))) return new Map();
  if (from === CONFIG_FILE) { const data = runs ? dataOf(text) : []; return new Map(paths.filter((p) => data.includes(p)).map((p) => [p, 'sure'])); }
  // in a text `#` and `*` begin a heading and a point, in an unknown format they may begin a command (crontab)
  const code = loads && !AI_COMMANDS.test(from) ? withoutComments(text) : text;
  const plain = loads ? spellings(code) : [];
  const low = [...spellings(code), ...spellings(joined(code))].map((t) => t.toLowerCase());
  const calls = callsTeamwain(from, text);
  const inFolder = loads ? folderFinder(from.toLowerCase(), low) : () => false;
  const inGlob = globsIn(from, spellings(code.replace(LISTS, '')).map((t) => t.toLowerCase()));
  let certain;
  /** A hook or a script; `p` in small letters. */
  const mayStart = (p, isNear) => (isNear && (low.some((t) => written(from.toLowerCase(), t, p) || byName(from, t, p)) || withoutExtension(from.toLowerCase(), low, p))) || inFolder(p) || inGlob(p);
  const kind = (path) => {
    if (path === CONFIG_FILE && calls) return 'sure';
    const [p, isNear] = [path.toLowerCase(), near.has(path)];
    if (isNear && plain.some((t) => written(from, t, path))) return mentions(from, certain ??= surely(code), path) ? 'sure' : 'maybe';
    return (loads && isNear && low.some((t) => written(from.toLowerCase(), t, p))) || (isStarted(path) && mayStart(p, isNear)) ? 'maybe' : null;
  };
  return new Map(paths.filter((p) => p !== from).map((p) => [p, kind(p)]).filter(([, k]) => k));
}

/** Which of `paths` the text names by the whole path, also in a comment and in any letter case. A folder is not enough: a large project names `src` or `.github` in hundreds of files. */
export function namedIn(from, text, paths, near = candidates(paths)(text)) {
  if (!near.size) return [];
  const texts = [...spellings(text), ...spellings(joined(text))].map((t) => t.toLowerCase());
  return paths.filter((p) => p !== from && near.has(p) && texts.some((t) => written(from.toLowerCase(), t, p.toLowerCase())));
}

/** A workflow that runs Teamwain: it reads the settings of the project from the first step. */
export const callsTeamwain = (path, text) => path.startsWith('.github/workflows/') && withoutComments(text).includes(`${UPSTREAM_REPO}/`);
