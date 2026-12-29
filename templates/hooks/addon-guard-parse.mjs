// Reads a shell command for addon-guard.mjs (T88m). Not a hook of its own: `.claude/settings.json` does not call it, addon-guard.mjs imports it.
const set = (words) => new Set(words.split(' '));
const own = (table, name) => (Object.hasOwn(table, name) ? table[name] : undefined);
/** Shell words that open a group -> the word that closes it. */
const OPENERS = { '{': '}', if: 'fi', while: 'done', until: 'done', for: 'done', select: 'done', case: 'esac' };
const CLOSERS = new Set(Object.values(OPENERS));
/** Names of the standard input. */
export const STDIN_FILES = set('- /dev/stdin /dev/fd/0 /proc/self/fd/0');
const KEYWORDS = set('then elif else do !');
/** Texts inside texts are read again; this many characters in total keep the check far below the time limit of the hook. */
const MAX_READ = 5_000_000;
let readSoFar = 0;
/**
 * A substitution leaves a mark in the text of its word: its number between two NUL characters (no command can contain one). A text that is read again (`bash -c "…$(curl …)"`)
 * finds the same substitution through the mark, so it is known where in the text the output lands.
 */
const MARK = /\0(\d+)\0/y;
const marked = [];
/** The commands of the substitution a text starts with, or null. */
export function leading(text) {
  MARK.lastIndex = 0;
  const found = MARK.exec(text);
  return found && marked[found[1]];
}
/**
 * Reads a shell text into a list of simple commands. A command: `words` ({ text without quotes, subs }), `subs` = the lists of all its `$(…)`, `<(…)` and backticks,
 * `stdin` = its heredocs, here-strings, `< <(…)` and `< file` (the name is in `file`), `outputs` = the files it writes with `>`, `input` = [from, to): the commands of the list whose output it reads through a pipe, or null (also when it has an input of its own),
 * `shell` = the `( … )` it stands in ({ outer, depth }), or null; `behind` = the commands up to this index run in the background together with it.
 */
export const parse = (src) => reader(src).list(null);
function reader(src) {
  readSoFar += src.length;
  if (readSoFar > MAX_READ) throw new Error('too long');
  const heredocs = [];
  let i = 0;

  /** Reads the mark of an earlier substitution at `i` into `subs` and returns it, or ''. */
  function mark(subs) {
    if (src[i] !== '\0') return '';
    MARK.lastIndex = i;
    const found = MARK.exec(src);
    if (!found) return '';
    i = MARK.lastIndex; subs.push(marked[found[1]]);
    return found[0];
  }
  // `$(mktemp -d)` is the one substitution whose place is known: a folder nobody loads from
  const temporary = ([{ words = [] } = {}, ...more]) => !more.length && words[0]?.text === 'mktemp' && words.slice(1).every((w) => /^(?:-[dqt]+|[\w.-]*X{3,}|\/tmp\/[\w./-]*)$/.test(w.text));
  const keep = (subs, commands) => { subs.push(commands); return temporary(commands) ? '/tmp/mktemp' : `\0${marked.push(commands) - 1}\0`; };
  /** Reads a substitution at `i` into `subs` and returns its mark; '' = there is none. */
  function substitution(subs, openers) {
    if (openers.some((o) => src.startsWith(o, i))) { i += 2; return keep(subs, list(')')); }
    if (src[i] !== '`') return mark(subs);
    let text = '';
    for (i++; i < src.length && src[i] !== '`'; i++) {
      if (src[i] === '\\' && '`\\$'.includes(src[i + 1] ?? ' ')) i++;
      text += src[i];
    }
    i++;
    return keep(subs, parse(text));
  }
  /** The text of a double-quoted string (or of a heredoc, `close` = null) from `i` on. */
  function quoted(subs, close) {
    let text = '';
    while (i < src.length && src[i] !== close) {
      const found = substitution(subs, ['$(']);
      if (found) text += found;
      else if (src[i] === '\\' && '"\\$`\n'.includes(src[i + 1] ?? ' ')) { if (src[i + 1] !== '\n') text += src[i + 1]; i += 2; } else text += src[i++];
    }
    i++;
    return text;
  }
  /** The text of `'…'`, or of `$'…'` (`escapes`), from `i` on. */
  function single(subs, escapes) {
    let text = '';
    for (; i < src.length && src[i] !== "'"; i++) {
      for (let found = mark(subs); found; found = mark(subs)) text += found;
      if (i >= src.length || src[i] === "'") break;
      if (escapes && src[i] === '\\') { i++; text += { n: '\n', t: '\t' }[src[i]] ?? src[i] ?? ''; } else text += src[i];
    }
    i++;
    return text;
  }
  /** The bodies of the heredocs that wait for this line break. An unquoted end word = the shell runs the substitutions in the body. */
  function bodies(inside) {
    for (const { command, end, literal, tabs } of heredocs.splice(0)) {
      const start = i;
      let stop = src.length;
      while (i < src.length) {
        const eol = src.indexOf('\n', i) < 0 ? src.length : src.indexOf('\n', i);
        const from = tabs ? i + /^\t*/.exec(src.slice(i, eol))[0].length : i;
        const line = src.slice(from, eol);
        if (line === end || (inside && line.startsWith(`${end})`))) { stop = i; i = line === end ? eol + 1 : from + end.length; break; }
        i = eol + 1;
      }
      const text = src.slice(start, stop);
      command.stdin.push({ text, subs: [] });
      if (!literal) reader(text).quoted(command.subs, null);
    }
  }

  function list(close) {
    const commands = [];
    const frames = [{ closer: null, stdin: null, input: null, start: 0, pattern: 0, shell: null, line: 0 }];
    const top = () => frames.at(-1);
    const fresh = () => ({ words: [], subs: [], stdin: [], outputs: [], input: null, redirected: false, test: false });
    let cur = fresh(), word = null, subs = [], literal = false, target = 'word', fd = '', afterPipe = false;
    const open = (closer) => { const { input, shell } = top(); frames.push({ closer, stdin: input, input, start: commands.length, pattern: 0, line: commands.length, shell: closer === ')' ? { outer: shell, depth: (shell?.depth ?? 0) + 1 } : shell }); afterPipe = false; };
    const shut = (closer) => { if (top().closer === closer) frames.pop(); };
    /** A word in the place of a command: true = shell syntax, not a program. */
    const keyword = () => {
      if (word === '{' && cur.words[0]?.text === 'function') cur.words = [];
      if (literal || cur.words.length) return false;
      if (CLOSERS.has(word)) { shut(word); return true; }
      const closer = own(OPENERS, word);
      if (closer) open(closer);
      return KEYWORDS.has(word) || (closer !== undefined && !['for', 'select', 'case'].includes(word));
    };
    /** `[[ … ]]`: `|`, `&`, `<`, `>` and brackets are a part of the test there, not shell syntax. */
    const inTest = () => cur.test && (literal || word !== ']]');
    const endWord = () => {
      if (word === null) return;
      afterPipe = false;
      cur.subs.push(...subs);
      if (target === 'word') {
        if (cur.test) cur.test = inTest(); else cur.test = word === '[[' && !literal && !cur.words.length;
        if (top().pattern ? literal || word !== 'esac' || !keyword() : !keyword()) cur.words.push({ text: word, subs });
        if (word === 'in' && !literal && cur.words.length === 3 && top().closer === 'esac' && cur.words[0].text === 'case') { word = null; subs = []; separate(); top().pattern = 1; }
      }
      else if (target === '<<' || target === '<<-') heredocs.push({ command: cur, end: word, literal, tabs: target === '<<-' });
      else if (target === '<<<') cur.stdin.push({ text: word, subs });
      else if (target === '<') cur.stdin.push({ text: subs.length ? word : '', subs, file: word });
      else if (target.includes('>') && target !== '<>') cur.outputs.push({ text: word, subs });
      // its own input wins over the pipe; `3< file` and `< /dev/stdin` are not one
      if (['<', '<<', '<<-', '<<<'].includes(target) && ['', '0'].includes(fd) && !STDIN_FILES.has(word)) cur.redirected = true;
      word = null; subs = []; literal = false; target = 'word';
    };
    const endCommand = () => {
      endWord();
      if (cur.words.length || cur.subs.length) { cur.input = cur.redirected ? null : top().input; cur.shell = top().shell; commands.push(cur); }
      cur = fresh();
    };
    const separate = () => { endCommand(); Object.assign(top(), { input: top().stdin, start: commands.length }); };
    const add = (text) => { word = (word ?? '') + text; };

    while (i < src.length) {
      const c = src[i];
      const found = substitution(subs, ['$(', '<(', '>(']);
      if (found) { add(found); continue; }
      if (c === '\\') { if (src[i + 1] !== '\n') { add(src[i + 1] ?? ''); literal = true; } i += 2; continue; }
      if (c === '$' && src[i + 1] === "'") { i += 2; add(single(subs, true)); literal = true; continue; }
      if (c === '$' && src[i + 1] === '"') { i++; continue; }
      if (c === "'") { i++; add(single(subs, false)); literal = true; continue; }
      if (c === '"') { i++; add(quoted(subs, '"')); literal = true; continue; }
      if (c === '#' && word === null) { const end = src.indexOf('\n', i); i = end < 0 ? src.length : end; continue; }
      if (c === '\n') {
        endWord(); i++; bodies(close !== null);
        if (!afterPipe && !top().pattern && !(cur.test && ['&&', '||'].includes(cur.words.at(-1).text))) { separate(); top().line = commands.length; }
        continue;
      }
      if (/\s/.test(c)) { endWord(); i++; continue; }
      if ('()|&<>'.includes(c) && inTest()) { add(c); i++; continue; }
      // the pattern of a `case` branch: `a|b)`, `(a|b)`, `@(a|b))`; `pattern` = the depth of its brackets
      if (top().pattern && '(|)'.includes(c)) {
        if (c === '(' && word !== null) { top().pattern++; add(c); } else if (c === ')' && top().pattern > 1) { top().pattern--; add(c); } else {
          endWord();
          if (c === ')') { cur = { ...fresh(), subs: cur.subs }; top().pattern = 0; separate(); }
        }
        i++; continue;
      }
      const redirect = /^(?:<<<|<<-?|&>>?|[<>]&|>>|<>|>\||[<>])/.exec(src.slice(i, i + 3))?.[0];
      if (redirect) {
        const number = /^\d+$/.test(word ?? '') ? word : '';
        if (number) word = null;
        endWord(); fd = number; i += redirect.length;
        target = redirect.startsWith('<<') && top().arithmetic ? 'word' : redirect;
        continue;
      }
      if (c === '(') { endCommand(); open(')'); i++; top().arithmetic = src[i] === '(' || src[i - 2] === '(' || frames.at(-2).arithmetic; continue; } // `((`: `<<` is a shift there, not a heredoc
      if (c === ')') { endCommand(); i++; if (close && frames.length === 1) return commands; shut(')'); continue; }
      if (c === '|' && src[i + 1] !== '|') { endCommand(); top().input = [top().start, commands.length]; afterPipe = true; i += src[i + 1] === '&' ? 2 : 1; continue; }
      if (';&|'.includes(c)) {
        const [operator] = /^(?:;;&|;[;&]|\|\||&&|.)/.exec(src.slice(i, i + 3));
        separate(); i += operator.length;
        if (operator === '&' && commands[top().line]) commands[top().line].behind = commands.length; // `cd x && y &` runs in a shell of its own
        if (!['&&', '||'].includes(operator)) top().line = commands.length;
        top().pattern = /^;[;&]/.test(operator) && top().closer === 'esac' ? 1 : 0;
        continue;
      }
      add(c); i++;
    }
    endCommand();
    return commands;
  }
  return { list, quoted };
}
