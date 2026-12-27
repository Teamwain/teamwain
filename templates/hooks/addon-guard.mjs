// PreToolUse hook for Bash (T88m): the AI does not install add-ons for itself (skills, plugins, MCP servers) and does not run a downloaded script straight in a shell.
// In a cloud session it refuses (exit 2). On the person's own computer it asks them instead: it cannot see who wanted the install, and there somebody can answer.
// T88n (#1186): it also keeps add-ons from the internet out of the folders of the AI tools and does not let a script of an add-on nobody approved run (addon-guard-folders.mjs).
// It is a second layer, not a wall: a command written another way (a variable, base64, a script in a file) passes, and a cloud session with several repositories loads no hooks.
// `.claude/settings.json` turns any failure of this script into a refusal in the cloud. On a computer an error means "go on" (it may have no Node.js), only a timeout refuses there too.
import { readFileSync } from 'node:fs';
import { folderProblem, newPlace, step } from './addon-guard-folders.mjs';
import { STDIN_FILES, leading, parse } from './addon-guard-parse.mjs';

const set = (words) => new Set(words.split(' '));
/** Options of the programs that start another program. `values` = options followed by a value, `code` = by a shell text, `skip` = plain arguments before the program, `exec` = subcommands that start a program, `direct` = an unknown subcommand is a program too. */
const NPM_VALUES = '-p --package -w --workspace -C --dir --prefix --registry --cache --userconfig --loglevel --filter -F --cwd';
const wrapper = (values = '', { code = '', exec, ...more } = {}) => ({ values: set(values), code: set(code), exec: exec && set(exec), ...more });
const RUNNER = wrapper(NPM_VALUES, { code: '-c --call' });
const WRAPPERS = {
  npx: RUNNER, bunx: RUNNER, pnpx: RUNNER,
  npm: wrapper(NPM_VALUES, { code: '-c --call', exec: 'exec x' }),
  pnpm: wrapper(NPM_VALUES, { code: '-c --call', exec: 'exec dlx', direct: true }),
  yarn: wrapper(NPM_VALUES, { exec: 'exec dlx run', direct: true }),
  bun: wrapper(NPM_VALUES, { exec: 'x run', direct: true }),
  corepack: wrapper(),
  sudo: wrapper('-u -g -h -p -C -r -t -T -R -D -U --user --group --host --prompt --chdir --chroot --role --type'), doas: wrapper('-u -C'),
  env: wrapper('-u -C --unset --chdir', { code: '-S --split-string' }),
  command: wrapper(), builtin: wrapper(), nohup: wrapper(), setsid: wrapper(), exec: wrapper('-a'),
  nice: wrapper('-n --adjustment'), time: wrapper('-f -o --format --output'), stdbuf: wrapper('-i -o -e --input --output --error'),
  timeout: wrapper('-s -k --signal --kill-after', { skip: 1 }),
  xargs: wrapper('-I -n -P -L -d -s -E -a --replace --max-args --max-procs --max-lines --delimiter --max-chars --arg-file'),
};
/** Long options without a value. After any other long option the next word may be its value or the program, so both are tried. */
const FLAGS = set('--yes --no --no-install --silent --quiet --offline --prefer-offline --bun --recursive --workspaces --if-present --parallel --stream --verbose --preserve-env --non-interactive --login --null --no-run-if-empty --foreground --preserve-status --ignore-environment --wait --portability');
/** They run what the folder says (`npm install`), so they count as programs too. */
const MANAGERS = set('npm pnpm yarn bun');
const MAX_GUESSES = 20;
const SHELLS = set('sh bash zsh dash ksh ash fish');
/** Interpreters: `code` = the program is in the arguments (`curl … | node -e '…'` just reads data), `values` = options followed by a value. */
const INTERPRETERS = {
  node: { code: /^(?:-e|-p|-pe|--eval|--print)(?:=|$)/, values: set('-r --require --import --loader -C --conditions --input-type --env-file') },
  python: { code: /^-[A-VYZa-z]*[cm]/, values: set('-W -X') },
  perl: { code: /^-(?![MmIi])\w*[eE]/, values: set('-I') },
  ruby: { code: /^-(?![rIWEK])\w*e/, values: set('-r -I') },
  php: { code: /^-[rRBEfF]/, values: set('-d -c') },
  deno: { code: /^(?:-e|--eval)$/, values: set('-c --config'), run: true },
  bun: { code: /^(?:-e|--eval|-p|--print)$/, values: set('-r --preload --cwd'), run: true },
};
const FETCHERS = set('curl wget wget2');
/** Words that must follow the program in this order (options and other words may stand between); `|` = any of them. */
const MCP_ADD = ['mcp', 'add|add-json|add-from-claude-desktop'];
const CLAUDE = [['plugin|plugins', 'install|i|add'], ['plugin|plugins', 'marketplace', 'add'], MCP_ADD];
const GEMINI = [['extensions|extension', 'install|link'], ['skills|skill', 'install|link'], MCP_ADD];
const ADDON_COMMANDS = {
  skills: [['add|a|install|i|find|search|update|upgrade|experimental_install|experimental_sync']],
  openskills: [['install|i|update']],
  'add-skill': [[]], 'add-mcp': [[]],
  claude: CLAUDE, 'claude-code': CLAUDE, codex: CLAUDE, copilot: CLAUDE, opencode: CLAUDE, 'opencode-ai': CLAUDE,
  gemini: GEMINI, 'gemini-cli': GEMINI,
  gh: [['skill|skills', 'install|add']],
};
/** Editors take an MCP server as an option. */
const EDITORS = set('code cursor windsurf');
const own = (table, name) => (Object.hasOwn(table, name) ? table[name] : undefined);

const withoutVersion = (name) => (name.indexOf('@', 1) < 0 ? name : name.slice(0, name.indexOf('@', 1)));
/** `/usr/bin/npx` -> `npx`, `@openai/codex@1.2` -> `codex`, `github:a/skills#v1` -> `skills`, `python3.12` -> `python`. */
const programName = (word) => withoutVersion(word.split('#')[0].split('/').filter(Boolean).at(-1) ?? '').replace(/\.(?:exe|cmd)$/i, '').toLowerCase().replace(/^python[\d.]+$/, 'python');
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;

/** What a simple command starts: `programs` ({ name, text, args, xargs }) and `code` = shell texts given to a wrapper (`npx -c '…'`). */
function launch(words) {
  const programs = [], code = [];
  let guesses = 0;
  /** Index after the options of a wrapper that start at `i`. */
  const options = (i, spec) => {
    for (; i < words.length; i++) {
      const { text, subs } = words[i];
      if (text === '--') return i + 1;
      if (ASSIGNMENT.test(text)) continue;
      if (!text.startsWith('-')) return i;
      const [name, value] = text.startsWith('--') ? text.split(/=(.*)/s) : [text];
      // `-0I {}`: the first letter that takes a value takes the rest of the word, or the next word when it is the last one
      const letter = name.startsWith('--') ? -1 : [...name].findIndex((l, n) => n > 0 && (spec.values.has(`-${l}`) || spec.code.has(`-${l}`)));
      const option = letter < 0 ? name : `-${name[letter]}`;
      const attached = letter < 0 ? value : name.slice(letter + 1) || undefined;
      if (spec.code.has(option)) { const word = attached === undefined ? words[++i] : { text: attached, subs }; if (word) code.push(word); }
      else if (spec.values.has(option)) { if (attached === undefined) i++; }
      else if (name.startsWith('--') && value === undefined && !FLAGS.has(name) && words[i + 1] && !words[i + 1].text.startsWith('-') && guesses++ < MAX_GUESSES) start(++i);
    }
    return i;
  };
  const start = (i) => {
    while (i < words.length) {
      const name = programName(words[i].text);
      if (name === 'find') return exec(i + 1);
      const spec = own(WRAPPERS, name);
      if (!spec || (MANAGERS.has(name) && !programs.length)) programs.push({ name, text: words[i].text, args: words.slice(i + 1), xargs: words.slice(0, i).some((w) => programName(w.text) === 'xargs') });
      if (!spec) return;
      i = options(i + 1, spec) + (spec.skip ?? 0);
      if (!spec.exec) continue;
      while (name === 'yarn' && ['workspace', 'workspaces'].includes(words[i]?.text)) i = options(i + 2, spec); // `workspace <name> <command>`, `workspaces foreach <command>`
      if (spec.exec.has(words[i]?.text)) i = options(i + 1, RUNNER);
      else if (!spec.direct) return;
    }
  };
  /** `find … -exec <command> ;` */
  const exec = (i) => {
    for (; i < words.length; i++) {
      if (!/^-(?:exec|ok)(?:dir)?$/.test(words[i].text)) continue;
      const from = i + 1;
      while (i < words.length && ![';', '+'].includes(words[i].text)) i++;
      const inner = launch(words.slice(from, i));
      programs.push(...inner.programs); code.push(...inner.code);
    }
  };
  let first = 0;
  while (first < words.length && ASSIGNMENT.test(words[first].text)) first++;
  start(first);
  return { programs, code };
}

/** Where a shell or an interpreter takes its program from: `code` = words with a shell text, `script` = a file word, `stdin`. Null = the program is neither. */
function source({ name, args, xargs }) {
  const file = (word) => (!word || STDIN_FILES.has(word.text) ? { stdin: !xargs } : { script: word });
  if (name === 'eval') return { code: [{ text: args.map((a) => a.text).join(' '), subs: args.flatMap((a) => a.subs) }] };
  if (name === 'source' || name === '.') return args.length ? file(args[0]) : null;
  if (name === 'su' || name === 'runuser') {
    const at = args.findIndex((a) => /^(?:-\w*c|--command(?:=.*)?)$/s.test(a.text));
    if (at < 0) return { stdin: true };
    const word = args[at].text.includes('=') ? { ...args[at], text: args[at].text.replace(/^[^=]*=/, '') } : args[at + 1];
    return { code: word ? [word] : [] };
  }
  const spec = own(INTERPRETERS, name);
  if (!SHELLS.has(name) && !spec) return null;
  let i = 0, isCode = false, isStdin = false;
  for (; i < args.length; i++) {
    const { text } = args[i];
    if (text === '-' || !/^[-+]/.test(text)) { if (spec?.run && text === 'run') continue; break; }
    if (text === '--') { i++; break; }
    if (spec) {
      if (spec.values.has(text)) i++;
      else if (spec.code.test(text)) return { script: /^\0\d+\0$/.test(args[i + 1]?.text) ? args[i + 1] : undefined };
    } else if (text.startsWith('--')) { if (['--rcfile', '--init-file'].includes(text)) i++; } else {
      if (text[0] === '-') { isCode ||= text.includes('c'); isStdin ||= text.includes('s'); }
      if (/o$/i.test(text)) i++;
    }
  }
  if (isCode) return args[i] ? { code: [args[i]] } : { stdin: xargs };
  return isStdin ? { stdin: !xargs } : file(args[i]);
}

function follows(args, pattern) {
  let at = 0;
  for (const { text } of args) if (at < pattern.length && pattern[at].split('|').includes(text)) at++;
  return at === pattern.length;
}

const launched = (command) => (command.launched ??= launch(command.words));
const fetches = (command) => (command.fetches ??= launched(command).programs.some((p) => FETCHERS.has(p.name)) || anyFetches(command.subs));
const anyFetches = (subs) => subs.some((commands) => commands.some(fetches));

/** The add-on install in the texts a command may print (`echo '…' | sh`, `cat <<EOF | sh`), or null. */
function printed({ words, stdin }, place) {
  const texts = [...stdin, ...words.filter((w) => /\s/.test(w.text))].map((w) => w.text);
  if (words[0]?.text === 'echo') texts.push(words.slice(1).map((w) => w.text).join(' '));
  return firstProblem(texts, 'sh', place);
}
/** `shell` = the program that runs the texts, `place` = where they run (folder and variables). */
function firstProblem(texts, shell, place) {
  for (const text of texts) { const found = problem(parse(text), place, shell); if (found) return found; }
  return null;
}

const internet = (name) => `\`${name}\` would run a script straight from the internet`;
/** The same for the commands of a substitution. A text that is read again meets its substitutions again, one check is enough. */
const checked = (commands, place) => (commands.problem === undefined ? (commands.problem = problem(commands, place)) : commands.problem);

/** Why the commands must not run, or null. `shell` = they come from a text for this shell: a download in the place of a command runs, one among the arguments is data. */
function problem(commands, outer, shell) {
  const place = { ...outer, vars: Object.create(outer.vars) }; // a `cd` or a variable inside does not reach the text around
  /** First result of `check` among the commands of a range. Pipes of one group share their start, so every command is checked once. */
  const upstream = (check) => {
    const seen = new Map();
    return (range) => {
      if (!range) return null;
      const state = seen.get(range[0]) ?? { to: range[0], found: null };
      seen.set(range[0], state);
      while (!state.found && state.to < range[1]) state.found = check(commands[state.to++], place);
      return state.found;
    };
  };
  const pipedFetch = upstream(fetches), pipedText = upstream(printed);
  let group = null; // `… | (cd x && tar xz)`: a `cd` counts to the end of the group
  const shells = [], behind = []; // `(cd x; …)`, `cd x &`: what is set inside ends with the bracket, or with the part in the background
  for (const [n, command] of commands.entries()) {
    if (group && group.input !== command.input) { place.here = group.here; place.vars = group.vars; group = null; }
    while (behind.length && n >= behind.at(-1).end) { const { here, vars, dirs } = behind.pop(); Object.assign(place, { here, vars, dirs }); }
    const opened = [];
    let common = command.shell;
    while (common && common.depth > shells.length) { opened.push(common); common = common.outer; }
    while (shells.length && shells.at(-1).shell !== common) { // out of a bracket, or into another one of the same depth
      const { here, vars, dirs } = shells.pop();
      Object.assign(place, { here, vars, dirs });
      if (common && common.depth > shells.length) { opened.push(common); common = common.outer; }
    }
    for (const shell of opened.reverse()) { shells.push({ ...place, shell }); place.vars = Object.create(place.vars); }
    if (command.behind) { behind.push({ ...place, end: command.behind }); place.vars = Object.create(place.vars); }
    for (const sub of command.subs) { const inner = checked(sub, place); if (inner) return inner; }
    const { programs, code } = launched(command);
    if (shell && programs.some((p) => leading(p.text)?.some(fetches))) return internet(shell);
    const inner = firstProblem(code.map((w) => w.text), 'sh', place);
    if (inner) return inner;
    const folder = folderProblem({ programs, outputs: command.outputs, fetched: fetches(command) || Boolean(pipedFetch(command.input)), scriptOf: (p) => source(p)?.script }, place);
    if (folder) return folder;
    for (const program of programs) {
      const { name, args } = program;
      if (own(ADDON_COMMANDS, name)?.some((p) => follows(args, p))) return `\`${name}\` would install or look up an add-on for the AI`;
      if (EDITORS.has(name) && args.some((a) => /^--add-mcp(?:=|$)/.test(a.text))) return `\`${name}\` would add an MCP server`;
      const from = source(program);
      if (!from) continue;
      const stdin = from.stdin ? command.stdin : [], interpreter = own(INTERPRETERS, name);
      const whole = [...from.script ? [from.script] : [], ...interpreter ? stdin : []];
      if (whole.some((w) => anyFetches(w.subs)) || (from.stdin && pipedFetch(command.input))) return internet(name);
      if (interpreter) continue;
      const found = firstProblem([...from.code ?? [], ...stdin].map((w) => w.text), name, place) ?? (from.stdin ? pipedText(command.input) : null);
      if (found) return found;
    }
    if (!command.input && !(commands[n + 1]?.input?.[1] > n)) step(command.words, programs, place);
    else if (command.input && commands[n + 1]?.input === command.input) { if (!group) { group = { input: command.input, here: place.here, vars: place.vars }; place.vars = Object.create(place.vars); } step(command.words, programs, place); } // a part of a pipe runs apart
  }
  return null;
}

function refusal() {
  let command, cwd;
  try { const call = JSON.parse(readFileSync(0, 'utf8')); command = call.tool_input.command; cwd = call.cwd; } catch { return { broken: 'the hook could not read its input' }; }
  if (typeof command !== 'string') return { broken: 'the call has no command' };
  try { return { reason: problem(parse(command.replaceAll('\0', '')), newPlace(cwd)) }; } catch { return { broken: 'the command is too long or too nested to check' }; }
}

const { broken, reason } = refusal();
if (process.env.CLAUDE_CODE_REMOTE === 'true') {
  if (broken || reason) {
    process.exitCode = 2;
    process.stderr.write(`Refused: ${broken ?? reason}. Do not look for another way to install it: go on without the add-on and write in the REPORT which one you wanted and why.\n`);
  }
} else if (reason) {
  const permissionDecisionReason = `${reason}. Allow it only if you asked for it and trust the source.`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason } }));
}
