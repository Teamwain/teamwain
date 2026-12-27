// The folders of AI add-ons for addon-guard.mjs (T88n, #1186). Not a hook of its own: `.claude/settings.json` does not call it, addon-guard.mjs imports it.
// Two rules: nothing goes from the internet straight into a folder an AI tool loads from (and no add-on is copied or unpacked there), and no script of an add-on runs that is not the same as in the default branch.
// It reads names of files and asks git, it opens no file of an add-on and runs nothing from it.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix } from 'node:path';

const set = (words) => new Set(words.split(' '));
/** Folders of the AI tools (a test keeps the ones of core/risk/risk.mjs in here) and where some of them look in the home folder. Written without the dot: whoever removes Teamwain from a project looks for files that name the folder of the hooks. */
export const TOOL_DIRS = 'claude codex gemini agents cursor windsurf opencode copilot config/opencode'.split(' ').map((name) => `.${name}`);
const TOOLS = `(?:^|/)(?:${TOOL_DIRS.join('|').replaceAll('.', '\\.')})`;
const GITHUB = '(?:^|/)\\.github/skills(?:/|$)';
/** Where add-ons live. */
const ADDONS = new RegExp(`${TOOLS}/(?:skills|plugins|extensions)(?:/|$)|${GITHUB}`, 'i');
/** Everything a tool loads by itself: add-ons, commands, hooks, settings. The folder of the tool itself counts, its other parts (worktrees, notes) do not. */
const LOADED = new RegExp(`${TOOLS}(?:$|/(?:skills|plugins|extensions|agents|commands|hooks|rules|routines|prompts)(?:/|$)|/(?:settings(?:\\.local)?\\.json|mcp\\.json|hooks\\.json|config\\.toml)$)|${GITHUB}`, 'i');
const TOOL_ITSELF = new RegExp(`${TOOLS}$`, 'i');
/** A folder of one add-on: `.claude/skills/<name>`. */
const ONE_ADDON = new RegExp(`^.*?(?:${TOOLS}/(?:skills|plugins|extensions)|(?:^|/)\\.github/skills)/[^/]+`, 'i');
/** Relative to the project: its own add-ons, not the ones of a repository cloned into it. */
const OWN_ADDON = new RegExp(`^(?:${TOOL_DIRS.join('|').replaceAll('.', '\\.')})/(?:skills|plugins|extensions)(?:/|$)|^\\.github/skills(?:/|$)`, 'i');
const PLATFORM = /^\/mnt\/skills\//;
/** A worktree of Claude Code is a project of its own, also when CLAUDE_PROJECT_DIR names the main folder. */
const WORKTREE = /^.*\/\.(?:claude)\/worktrees\/[^/]+(?=\/|$)/i;
const HOME = slashes(homedir());
const URL_LIKE = /^(?:[a-z][a-z\d+.-]+:\/\/|[\w.-]+@[\w.-]+:)/i;
const MAX_TEXT = 4096, MAX_ENTRIES = 3000, MAX_DEPTH = 5, GIT_TIMEOUT = 2500;

/** One notation of a path; Git Bash on Windows writes `/c/Users` for `C:\Users`. */
function slashes(path) {
  const p = path.replaceAll('\\', '/');
  return process.platform === 'win32' ? p.replace(/^\/([a-z])(?=\/|$)/i, '$1:') : p;
}

/** Where a command runs: the folder and the variables the text has set so far. */
export function newPlace(cwd) {
  const here = slashes(typeof cwd === 'string' && cwd ? cwd : process.cwd());
  const project = slashes(process.env.CLAUDE_PROJECT_DIR || here);
  return { here, project, vars: Object.assign(Object.create(null), { HOME, CLAUDE_PROJECT_DIR: project }) };
}
const expand = (text, { here, vars }) => text.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => { const name = a ?? b; return name === 'PWD' ? here : vars[name] ?? all; }).slice(0, MAX_TEXT);
const noSlash = (path) => (path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path);
/** The full path of a word. A beginning only the shell knows (`$(git rev-parse --show-toplevel)/…`, `$X/…`) is taken for the project. */
function pathOf(text, place) {
  const p = slashes(expand(text, place)).replace(/^~(?=\/|$)/, HOME).replace(/^(?:\0\d+\0|\$\{?\w+\}?)(?=\/|$)/, place.project);
  if (/^\w[\w.-]*$/.test(p) && !place.here.endsWith('/')) return `${place.here}/${p}`; // an ordinary name, by far the most common
  return noSlash(/^(?:\/|[a-z]:\/)/i.test(p) ? posix.normalize(p) : posix.join(place.here, p));
}
/** An unknown variable alone (`$f` of a loop) may be a name in this folder as well as a whole path from elsewhere, so in a folder of an AI tool both are judged. */
const ALONE = /^(?:\0\d+\0|\$\{?\w+\}?)\/?$/;
const isAlone = (text, place) => ALONE.test(slashes(expand(text, place)));
const insideOf = (place) => posix.join(place.here, 'unknown');
const pathsOf = (text, place) => (LOADED.test(insideOf(place)) && isAlone(text, place) ? [pathOf(text, place), insideOf(place)] : [pathOf(text, place)]);
/** The name alone proves nothing, a cloned repository may have such a folder: git writes the file `.git` into a real worktree, and the one of a submodule points among the modules. */
function isWorktree(dir) { try { return /^gitdir: .*[\\/]\.git[\\/]worktrees[\\/][^\\/]+\s*$/.test(readFileSync(posix.join(dir, '.git'), 'utf8')); } catch { return false; } }
const projectOf = (path, place) => { const dir = WORKTREE.exec(path)?.[0]; return dir && isWorktree(dir) ? dir : place.project; };
const isLoaded = (path) => LOADED.test(path);
const isAddon = (path) => ADDONS.test(path);
const plain = (args) => args.map((a) => a.text).filter((t) => !t.startsWith('-') && !URL_LIKE.test(t));

/** After a command: `cd`, `A=b` and `$_` for the next ones. */
export function step(words, programs, place) {
  const first = programs[0];
  const settings = first ? (set('export declare typeset local readonly').has(first.name) ? first.args : []) : words;
  for (const { text } of settings) { const found = /^([A-Za-z_]\w*)=(.*)$/s.exec(text); if (found) place.vars[found[1]] = expand(found[2], place); }
  if (first && ['cd', 'pushd'].includes(first.name)) {
    const to = first.args.find((a) => !a.text.startsWith('-')), back = first.args.some((a) => a.text === '-') ? place.vars.OLDPWD : undefined, was = place.here;
    if (first.name === 'pushd' && to) place.dirs = { here: was, under: place.dirs };
    const made = to && place.made?.has(expand(to.text, place)) && isAlone(to.text, place) ? insideOf(place) : undefined; // `mkdir "$NAME" && cd "$NAME"`; without the mkdir it is the way back to the project
    if (to || back || !first.args.length) { place.here = back ?? made ?? noSlash(pathOf(to?.text ?? '~', place).slice(0, MAX_TEXT)); place.vars.OLDPWD = was; }
  }
  if (first?.name === 'mkdir') place.made = new Set([...place.made ?? [], ...first.args.filter((a) => isAlone(a.text, place)).map((a) => expand(a.text, place))]);
  if (first?.name === 'popd' && place.dirs) { place.vars.OLDPWD = place.here; place.here = place.dirs.here; place.dirs = place.dirs.under; }
  if (words.length) place.vars._ = expand(words.at(-1).text, place);
}

/** Values of an option in all its notations: `-o x`, `-fsSLo x`, `-ox`, `--output x`, `--output=x`. */
const values = (args, letter, longs = []) => args.flatMap(({ text }, n) => {
  const [name, value] = text.split(/=(.*)/s), next = args[n + 1] ? [args[n + 1].text] : [];
  if (longs.includes(name)) return value === undefined ? next : [value];
  const at = letter && /^-\w/.test(text) ? text.indexOf(letter) : -1;
  if (at < 1) return [];
  return text.length > at + 1 ? [text.slice(at + 1)] : next;
});
const some = (args, letters, longs = []) => args.some(({ text }) => longs.includes(text) || (/^-\w/.test(text) && [...letters].some((l) => text.includes(l))));

const CLONERS = set('degit tiged giget gitpick svn aria2c');
/** Folders and files a command fills from the internet by itself. */
function downloads({ name, args }, place) {
  const at = (texts, from = place) => texts.flatMap((t) => pathsOf(t, from));
  if (name === 'curl') return at([...values(args, 'o', ['--output', '--output-dir']), ...some(args, 'O', ['--remote-name', '--remote-name-all']) ? ['.'] : []]);
  if (name === 'wget' || name === 'wget2') { const files = values(args, 'O', ['--output-document']); return at([...files, ...values(args, 'P', ['--directory-prefix']), ...files.length ? [] : ['.']]); }
  if (CLONERS.has(name)) return at(['.', ...plain(args), ...values(args, 'd', ['--dir']), ...values(args, 'o', ['--out'])]);
  if (name === 'gh') {
    const [what, action] = plain(args);
    return (['repo', 'gist'].includes(what) && action === 'clone') || (['release', 'run'].includes(what) && action === 'download') ? at(['.', ...plain(args), ...values(args, 'D', ['--dir'])]) : [];
  }
  if (name !== 'git') return [];
  let i = 0, from = place;
  for (; args[i]?.text.startsWith('-'); i++) {
    if (args[i].text === '-C' && args[i + 1]) from = { ...place, here: pathOf(args[++i].text, from) };
    else if (['-c', '--git-dir', '--work-tree', '--namespace'].includes(args[i].text)) i++;
  }
  const rest = args.slice(i + 1), words = plain(rest);
  const fetches = { clone: true, submodule: words[0] === 'add', subtree: ['add', 'pull', 'merge'].includes(words[0]) };
  return fetches[args[i]?.text] === true ? at(['.', ...words, ...values(rest, 'P', ['--prefix'])], from) : [];
}

/** Where an archive is unpacked; an empty list = nothing is unpacked. */
function unpacks({ name, args }, place) {
  const to = (texts) => (texts.length ? texts : ['.']).flatMap((t) => pathsOf(t, place));
  if (/^(?:bsd|g)?tar$/.test(name)) return /^-?[A-Za-z]*x/.test(args[0]?.text ?? '') || some(args, 'x', ['--extract', '--get']) ? to(values(args, 'C', ['--directory'])) : [];
  if (name === 'unzip') return some(args, 'lptZz') ? [] : to(values(args, 'd'));
  if (/^7z[ar]?$/.test(name)) return ['x', 'e'].includes(args[0]?.text) ? to(values(args, 'o')) : [];
  return name === 'cpio' && some(args, 'i', ['--extract']) ? to([]) : [];
}

const COPIERS = set('cp mv ln install rsync scp ditto');
/** Is an add-on copied, moved or linked into a folder of add-ons? What the project has already may move. */
function copies({ name, args }, place) {
  if (!COPIERS.has(name)) return false;
  const words = args.map((a) => a.text).filter((t) => !t.startsWith('-'));
  const named = ['rsync', 'scp', 'ditto'].includes(name) ? [] : values(args, 't', ['--target-directory']);
  const targets = pathsOf(named[0] ?? (words.length > 1 ? words.at(-1) : '.'), place);
  const from = words.filter((w) => w !== named[0]).slice(0, named.length || words.length < 2 ? undefined : -1);
  return targets.some((to) => from.some((w) => {
    const source = pathOf(w, place), inside = posix.join(to, posix.basename(source)), project = projectOf(source, place);
    // `cp -r x/.claude .` brings the whole folder; a copy out of the project is a backup
    const used = (dir) => TOOL_ITSELF.test(dir) && (dir.startsWith(`${projectOf(dir, place)}/`) || TOOL_DIRS.some((d) => dir === `${HOME}/${d}`));
    const whole = used(inside), all = used(to) && /^(?:\*|\{.*)$/.test(posix.basename(source));
    if (source === inside) return false; // onto itself: the target is a folder only the shell knows (`$(mktemp -d)`), a backup
    if (!isAddon(to) && !isAddon(inside) && !whole && !all) return false;
    return !(source.startsWith(`${project}/`) && (OWN_ADDON.test(source.slice(project.length + 1)) || sameAsDefault(source.replace(/\/[^/]*[*?[{].*$/s, ''), project)));
  }));
}

const bases = new Map();
/** The commit the work started from in the default branch, or null. */
function defaultCommit(git, project) {
  if (bases.has(project)) return bases.get(project);
  const tip = ['origin/HEAD', 'origin/main', 'origin/master'].map((ref) => git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`)).find((r) => r.status === 0)?.stdout.trim();
  const commit = tip ? git('merge-base', 'HEAD', tip).stdout?.trim() || tip : null;
  bases.set(project, commit);
  return commit;
}
const known = new Map();
/** Is a part of the project the same as in its default branch, with nothing added (also nothing git ignores, such as node_modules)? Only what a person let through gets into that branch. */
function sameAsDefault(path, project) {
  if (known.has(path)) return known.get(path);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => spawnSync('git', ['-C', project, '-c', 'core.fsmonitor=false', ...args], { env: { ...env, GIT_LITERAL_PATHSPECS: '1', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' }, encoding: 'utf8', timeout: GIT_TIMEOUT, maxBuffer: 1e8 });
  const commit = defaultCommit(git, project), inside = path === project ? '.' : path.slice(project.length + 1);
  const added = () => git('status', '--porcelain', '--ignored', '--untracked-files=all', '--', inside);
  const same = commit !== null && git('cat-file', '-e', `${commit}:./${inside}`).status === 0
    && git('diff', '--quiet', '--no-ext-diff', '--no-textconv', commit, '--', inside).status === 0
    && ((r) => r.status === 0 && !/^(?:\?\?|!!)(?! "?(?:.*\/)?(?:__pycache__\/(?:[\w.-]+\.pyc)?|\.DS_Store)"?$)/m.test(r.stdout))(added());
  known.set(path, same);
  return same;
}

/** The folder of the add-on a file belongs to: the nearest one with SKILL.md, or the one right under `skills`. Null = it is no add-on. */
function addonOf(path, project) {
  for (let dir = path; ![project, HOME, posix.dirname(dir)].includes(dir); dir = posix.dirname(dir)) if (existsSync(posix.join(dir, 'SKILL.md'))) return dir;
  return isAddon(path) ? ONE_ADDON.exec(path)?.[0] ?? null : null;
}
/** Does the folder bring its own libraries? No add-on needs them and nobody reads them; the attack of December 2026 hid there. A folder too big to look through counts too. */
function ownLibraries(root) {
  let left = MAX_ENTRIES;
  for (const queue = [[root, 0]]; queue.length;) {
    const [dir, depth] = queue.shift();
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    if ((left -= entries.length) < 0) return true;
    for (const e of entries) {
      if (e.name.toLowerCase() === 'node_modules') return true;
      if (e.isDirectory() && depth < MAX_DEPTH) queue.push([posix.join(dir, e.name), depth + 1]);
    }
  }
  return false;
}
function mayRun(path, place) {
  let real = path;
  try { real = slashes(realpathSync(path)); } catch { /* it does not exist: judged by its name */ }
  return [...new Set([path, real])].every((p) => {
    const project = projectOf(p, place), addon = addonOf(p, project);
    if (addon === null) return true;
    if (addon.startsWith(`${project}/`)) return sameAsDefault(addon, project);
    return (isAddon(addon) || PLATFORM.test(addon)) && !ownLibraries(addon); // the person or the platform put it there
  });
}

/** Programs that run a file given as an argument, and ones that run what the folder says (`npm install`, `make`). */
const RUNNERS = set('tsx ts-node ts-node-esm esno jiti vite-node electron uv pipx pwsh powershell java go dotnet osascript');
const MANAGERS = set('npm pnpm yarn bun make gmake pip pip3 uv poetry cargo bundle composer just');
const PRELOAD = ['--require', '--import', '--loader', '--experimental-loader', '--preload'];
function runs({ name, text, args }, script, place) {
  const words = [...text.includes('/') && !URL_LIKE.test(text) ? [text] : [], ...script ? [script.text] : []];
  if (/^(?:node|bun|ruby|tsx|ts-node)$/.test(name)) words.push(...values(args, 'r', PRELOAD));
  if (RUNNERS.has(name) || MANAGERS.has(name)) words.push(...plain(args));
  if (MANAGERS.has(name)) words.push('.', ...values(args, 'C', ['--prefix', '--dir', '--cwd', '--directory', '--requirement', '--project', '--manifest-path']), ...values(args, 'r'), ...values(args, 'f', ['--file']));
  return words.flatMap((w) => pathsOf(w.replace(/^file:\/\//, ''), place));
}

/**
 * Why a command must not touch the folders of the AI tools, or null.
 * `outputs` = the files it writes with `>`, `fetched` = it gets something from the internet through a pipe or `$(…)`, `scriptOf` = the file a shell or an interpreter runs.
 */
export function folderProblem({ programs, outputs, fetched, scriptOf }, place) {
  const download = (name) => `\`${name}\` would put something from the internet straight into a folder of an AI tool`;
  if (fetched && outputs.some((o) => pathsOf(o.text, place).some(isLoaded))) return download(programs[0]?.name ?? '>');
  for (const program of programs) {
    const { name, args } = program;
    if (downloads(program, place).some(isLoaded)) return download(name);
    const unpacked = unpacks(program, place);
    const written = name === 'tee' || name === 'sponge' ? plain(args).flatMap((t) => pathsOf(t, place)) : name === 'dd' ? args.filter((a) => a.text.startsWith('of=')).flatMap((a) => pathsOf(a.text.slice(3), place)) : unpacked;
    if (fetched && written.some(isLoaded)) return download(name);
    if (unpacked.some((p) => isAddon(p) || TOOL_ITSELF.test(p)) || copies(program, place)) return `\`${name}\` would put an add-on into a folder of an AI tool`;
    if (!runs(program, scriptOf(program), place).every((path) => mayRun(path, place))) return `\`${name}\` would run a script of an AI add-on that is not in the default branch of the project or brings its own libraries${[...bases.values()].includes(null) ? ' (this copy has no default branch to compare with; `git fetch origin` brings it)' : ''}`;
  }
  return null;
}
