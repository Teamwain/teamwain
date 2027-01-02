// core/takeover/mobile/yaml-read.mjs: reads the YAML of a stranger as plain data (T95f1, #923). PURE: no tags, no types besides text, true / false and null, nothing is run.
// The core has no YAML library at run time. This reads the shapes people write in recipes (blocks, lists, one-line `[a]` / `{a: b}`, `|` and `>` texts, anchors, aliases, `<<`);
// anything else throws a `YamlProblem`, so a file is read whole or not at all, never guessed. The error carries a code and a line, never the text.

export const YAML_LIMITS = Object.freeze({ chars: 300_000, lines: 10_000, depth: 40, nodes: 20_000 });

export class YamlProblem extends Error {
  constructor(code, line) { super(`${code} at line ${line}`); this.code = code; this.line = line; }
}

const LINES = new WeakMap();
/** Line of the key `key` in a mapping this module made; undefined when the key came from `<<`. */
export const lineOf = (map, key) => LINES.get(map)?.get(key);
export const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s\-?:,[\]{}#&*!|>'"%@`][^:#]{0,200}?|-[^\s:#][^:#]{0,200}?)\s{0,20}:(?=\s|$)/; // bounded: a long line of spaces must not take minutes
const PROPS = /^&([\w.-]+)(?:\s+|$)/;
const ESCAPES = Object.freeze({ n: '\n', t: '\t', r: '\r', 0: '\0', '"': '"', '\\': '\\', '/': '/', ' ': ' ' });
const indentOf = (l) => l.length - l.trimStart().length;
const isBlank = (l) => /^\s*(?:#.*)?$/.test(l);

/** Where the quoted text at `s[0]` ends (index after the quote), or -1. */
function quoteEnd(s) {
  for (let i = 1; i < s.length; i += 1) {
    if (s[0] === '"' && s[i] === '\\') { i += 1; continue; }
    if (s[i] !== s[0]) continue;
    if (s[0] === "'" && s[i + 1] === "'") { i += 1; continue; }
    return i + 1;
  }
  return -1;
}

/** A line without the comment after the value (a `#` in quotes or inside a word stays). */
function uncomment(s) {
  for (let i = 0; i < s.length; i += 1) {
    if ((s[i] === '"' || s[i] === "'") && (i === 0 || /[\s[{,:]/.test(s[i - 1]))) {
      const end = quoteEnd(s.slice(i));
      if (end < 0) return s.trimEnd();
      i += end - 1;
    } else if (s[i] === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd();
  }
  return s.trimEnd();
}

/** Two lines of one text put together: a space, or one line end for every blank line between them. A `\\` at the end of a line in double quotes joins them without a space. */
function glue(before, blanks, line, quote) {
  const cut = quote === '"' && /(?:^|[^\\])(?:\\\\)*\\$/.test(before.slice(-200));
  return (cut ? before.slice(0, -1) : before) + ('\n'.repeat(blanks) || (cut ? '' : ' ')) + line;
}

/** The lines of a `>` text: plain neighbours are joined, blank lines and lines set in deeper keep their line ends. */
function fold(lines) {
  let out = '';
  let last = null; // the last line that is not blank
  let blanks = 0;
  for (const line of lines) {
    if (line === '') { blanks += 1; continue; }
    const kept = last === null ? 0 : /^\s/.test(line) || /^\s/.test(last) ? 1 : 0;
    out += ('\n'.repeat(blanks + kept) || (last === null ? '' : ' ')) + line;
    last = line;
    blanks = 0;
  }
  return out;
}

class Reader {
  constructor(text) {
    if (text.length > YAML_LIMITS.chars) throw new YamlProblem('tooBig', 1);
    this.lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    if (this.lines.length > YAML_LIMITS.lines) throw new YamlProblem('tooBig', 1);
    this.at = 0;
    this.nodes = 0;
    this.anchors = new Map();
  }

  fail(code) { throw new YamlProblem(code, Math.min(this.at + 1, this.lines.length)); }

  count(n = 1) { this.nodes += n; if (this.nodes > YAML_LIMITS.nodes) this.fail('tooBig'); }

  /** Moves to the next line with content; its indentation, or -1 at the end. */
  next() {
    while (this.at < this.lines.length && isBlank(this.lines[this.at])) this.at += 1;
    if (this.at >= this.lines.length) return -1;
    const line = this.lines[this.at];
    if (/^ *\t/.test(line)) this.fail('tab');
    return indentOf(line);
  }

  document() {
    if (this.next() === 0 && /^---\s*(?:#.*)?$/.test(this.lines[this.at])) this.at += 1;
    const depth = this.next();
    if (depth < 0) return null;
    const value = this.block(depth, 0);
    if (this.next() >= 0) this.fail('shape');
    return value;
  }

  /** The block whose lines start at `indent`. */
  block(indent, depth) {
    if (depth > YAML_LIMITS.depth) this.fail('tooDeep');
    const text = this.lines[this.at].slice(indent);
    if (/^-(?:\s|$)/.test(text)) return this.list(indent, depth);
    if (KEY.test(text)) return this.map(indent, depth);
    this.at += 1;
    return this.value(text, indent - 1, depth);
  }

  list(indent, depth) {
    const out = [];
    while (this.next() === indent && /^-(?:\s|$)/.test(this.lines[this.at].slice(indent))) {
      this.count();
      const rest = this.lines[this.at].slice(indent + 1);
      const inner = rest.trimStart();
      const own = PROPS.exec(inner);
      const body = own ? inner.slice(own[0].length) : inner;
      if (!own && (KEY.test(body) || /^-\s/.test(body))) {
        const column = indent + 1 + indentOf(rest); // `- key: value`: the mapping starts at the column of its first key
        this.lines[this.at] = ' '.repeat(column) + inner;
        out.push(this.block(column, depth + 1));
      } else { this.at += 1; out.push(this.value(inner, indent, depth)); }
    }
    return out;
  }

  map(indent, depth) {
    const out = Object.create(null);
    const lines = new Map();
    const merged = [];
    LINES.set(out, lines);
    while (this.next() === indent) {
      const text = this.lines[this.at].slice(indent);
      const m = KEY.exec(text);
      if (!m) { if (/^-(?:\s|$)/.test(text)) break; this.fail('shape'); }
      this.count();
      const key = this.scalar(m[1], true);
      if (lines.has(key)) this.fail('duplicate');
      lines.set(key, this.at + 1);
      this.at += 1;
      const value = this.value(text.slice(m[0].length).trimStart(), indent, depth, true);
      if (key === '<<') merged.push(...(Array.isArray(value) ? value : [value])); else out[key] = value;
    }
    for (const from of merged) {
      if (!isMap(from)) this.fail('merge');
      const keys = Object.keys(from);
      this.count(keys.length); // a chain of merges cannot multiply without a limit
      for (const k of keys) if (!Object.hasOwn(out, k)) out[k] = from[k];
    }
    return out;
  }

  /** What stands after `key:` or `-` (its line is already passed); an empty rest = the deeper block below, or null. */
  value(raw, parent, depth, afterKey = false) {
    const own = PROPS.exec(raw);
    const rest = own ? raw.slice(own[0].length) : raw;
    const got = this.bare(rest, parent, depth, afterKey);
    if (own) this.anchors.set(own[1], got); // only now: an alias inside its own anchor is refused, so there is no cycle
    return got;
  }

  bare(rest, parent, depth, afterKey) {
    const text = uncomment(rest);
    if (text === '') {
      const below = this.next();
      const sameList = afterKey && below === parent && /^-(?:\s|$)/.test(this.lines[this.at].slice(below));
      return below > parent || sameList ? this.block(below, depth + 1) : null;
    }
    if (/^[|>]/.test(text)) return this.literal(text, parent);
    if (text[0] === '*') {
      const name = text.slice(1);
      if (!this.anchors.has(name)) this.fail('alias');
      return this.anchors.get(name);
    }
    if (/^[!%@`&]/.test(text) || /^\?(?:\s|$)/.test(text)) this.fail('unsupported');
    if (text[0] === '[' || text[0] === '{') return this.flow(text, parent, depth);
    if (text[0] === '"' || text[0] === "'") return this.quoted(rest, parent);
    if (/:(?:\s|$)/.test(text)) this.fail('shape');
    let all = text;
    for (let from = this.at; this.next() > parent; from = this.at) { // a plain text that goes on below
      const blanks = this.at - from;
      if (text !== rest.trimEnd() || this.lines.slice(from, this.at).some((l) => l.trim())) this.fail('shape'); // a note ends the text
      const more = uncomment(this.lines[this.at].trim());
      if (KEY.test(more) || /:(?:\s|$)/.test(more)) this.fail('shape');
      all = glue(all, blanks, more);
      this.at += 1;
      if (more !== this.lines[this.at - 1].trim() && this.next() > parent) this.fail('shape');
    }
    return all === text ? this.scalar(all) : all;
  }

  quoted(first, parent) {
    let whole = first.trimEnd();
    let end = quoteEnd(whole);
    let blanks = 0;
    let taken = 0;
    while (end < 0) {
      if (this.at >= this.lines.length || (this.lines[this.at].trim() && indentOf(this.lines[this.at]) <= parent)) this.fail('quote');
      const line = this.lines[this.at].trim();
      this.at += 1;
      if ((taken += 1) > 500) this.fail('quote');
      if (!line) { blanks += 1; continue; }
      whole = glue(whole, blanks, line, first[0]);
      blanks = 0;
      if (line.includes(first[0])) end = quoteEnd(whole);
    }
    if (uncomment(whole.slice(end)).trim()) this.fail('shape');
    return this.scalar(whole.slice(0, end));
  }

  literal(head, parent) {
    const m = /^([|>])(?:([1-9])?([+-])?|([+-])([1-9]))$/.exec(head);
    if (!m) this.fail('unsupported');
    const digit = m[2] ?? m[5];
    let depth = digit ? Math.max(parent, 0) + Number(digit) : 0;
    const out = [];
    for (; this.at < this.lines.length; this.at += 1) {
      const line = this.lines[this.at];
      if (!line.trim()) { out.push(depth ? line.slice(depth) : ''); continue; }
      const own = indentOf(line);
      if (!depth && own > parent) depth = own;
      if (!depth || own < depth) break;
      out.push(line.slice(depth));
    }
    let after = 0;
    if (this.at === this.lines.length && out.at(-1) === '') out.pop(); // what stands after the last line end is not a line
    while (out.length && out.at(-1) === '') { out.pop(); after += 1; }
    const body = m[1] === '|' ? out.join('\n') : fold(out);
    const chomp = m[3] ?? m[4];
    if (chomp === '+') return body + '\n'.repeat(after + (out.length ? 1 : 0));
    return chomp === '-' || !out.length ? body : `${body}\n`;
  }

  /** `[a, b]` and `{a: b}`, also over more lines. */
  flow(first, parent, depth) {
    let text = first;
    let taken = 0;
    for (;;) {
      const end = this.flowEnd(text);
      if (end === text.length) break;
      if (end >= 0) this.fail('shape');
      const quote = end === -1 ? null : end === -2 ? '"' : "'";
      const from = this.at;
      if (quote) while (this.at < this.lines.length && !this.lines[this.at].trim()) this.at += 1; // `#` inside a text is no note
      if ((quote ? indentOf(this.lines[this.at] ?? '') : this.next()) <= parent && !/^\s*[\]}]/.test(this.lines[this.at] ?? '')) this.fail('flow');
      if ((taken += 1) > 200) this.fail('tooBig'); // every new line reads the text again
      if (this.at >= this.lines.length) this.fail('flow');
      const blanks = this.lines.slice(from, this.at).filter((l) => !l.trim()).length;
      const line = this.lines[this.at].trim();
      text = glue(text, blanks, quote ? line : uncomment(line), quote);
      this.at += 1;
    }
    const pos = { i: 0 };
    return this.flowNode(text, pos, depth);
  }

  /** Index after the bracket that closes the first one, or -1; -2 / -3 = the text ends inside double / single quotes. */
  flowEnd(text) {
    let open = 0;
    for (let i = 0; i < text.length; i += 1) {
      const c = text[i];
      if ((c === '"' || c === "'") && /[\s[{,:]/.test(text[i - 1] ?? ' ')) {
        const end = quoteEnd(text.slice(i));
        if (end < 0) return c === '"' ? -2 : -3;
        i += end - 1;
      } else if (c === '[' || c === '{') open += 1;
      else if ((c === ']' || c === '}') && (open -= 1) === 0) return i + 1;
    }
    return -1;
  }

  flowNode(text, pos, depth) {
    if (depth > YAML_LIMITS.depth) this.fail('tooDeep');
    this.count();
    const skip = () => { while (text[pos.i] === ' ' || text[pos.i] === '\n') pos.i += 1; };
    skip();
    const open = text[pos.i];
    if (open !== '[' && open !== '{') return this.flowScalar(text, pos);
    const close = open === '[' ? ']' : '}';
    const out = open === '[' ? [] : Object.create(null);
    if (open === '{') LINES.set(out, new Map());
    pos.i += 1;
    for (skip(); text[pos.i] !== close; skip()) {
      if (pos.i >= text.length) this.fail('flow');
      const item = this.flowNode(text, pos, depth + 1);
      skip();
      if (open === '[') out.push(item);
      else {
        if (typeof item !== 'string' || text[pos.i] !== ':' || item === '<<') this.fail('flow');
        if (Object.hasOwn(out, item)) this.fail('duplicate');
        pos.i += 1;
        skip();
        out[item] = /[,}]/.test(text[pos.i] ?? '') ? null : this.flowNode(text, pos, depth + 1);
        LINES.get(out).set(item, this.at);
        skip();
      }
      if (text[pos.i] === ',') pos.i += 1; else if (text[pos.i] !== close) this.fail('flow');
    }
    pos.i += 1;
    return out;
  }

  flowScalar(text, pos) {
    const c = text[pos.i];
    if (c === '"' || c === "'") {
      const end = quoteEnd(text.slice(pos.i));
      if (end < 0) this.fail('quote');
      const raw = text.slice(pos.i, pos.i + end);
      pos.i += end;
      return this.scalar(raw);
    }
    const from = pos.i;
    while (pos.i < text.length && !/[,[\]{}]/.test(text[pos.i]) && !(text[pos.i] === ':' && /[\s,\]}]/.test(text[pos.i + 1] ?? ' '))) pos.i += 1;
    const raw = text.slice(from, pos.i).trim();
    if (raw === '' || /^[!&%@`|>]/.test(raw)) this.fail('unsupported');
    if (raw[0] !== '*') return this.scalar(raw);
    if (!this.anchors.has(raw.slice(1))) this.fail('alias');
    return this.anchors.get(raw.slice(1));
  }

  /** One text; numbers stay as they are written (`27.20` is not 27.2). */
  scalar(raw, isKey = false) {
    if (raw[0] === "'") return raw.slice(1, -1).replaceAll("''", "'");
    if (raw[0] === '"') return raw.slice(1, -1).replace(/\\(.)/g, (_, c) => ESCAPES[c] ?? this.fail('unsupported'));
    if (isKey) return raw;
    if (/^(?:true|True|TRUE)$/.test(raw)) return true;
    if (/^(?:false|False|FALSE)$/.test(raw)) return false;
    return /^(?:null|Null|NULL|~)$/.test(raw) ? null : raw;
  }
}

/** Text of a YAML file → mappings without a prototype, arrays, strings, true / false, null. Throws `YamlProblem` for anything it does not surely read. */
export const readYaml = (text) => new Reader(String(text)).document();
