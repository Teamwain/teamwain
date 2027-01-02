// core/evals/json-lines.mjs — T25a (#1150): JSON that remembers the line of every value. `JSON.parse` quotes the text around an error (here: questions and answers
// of a company) and knows no line of a wrong value, so the file is read here and an error is only `{ code, line }`, never a piece of the text.
const TOKEN = /[ \t\r\n]*(?:([{}[\],:])|("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)(?![\w.+-]))/y;
const MAX_DEPTH = 20;

/** The file is not JSON. `code`: `json` (damaged) | `twice` (one field twice in one object). */
export class JsonLineError extends Error {
  constructor(code, line) { super(`${code} on line ${line}`); this.code = code; this.line = line; }
}

/** @returns {{ type: 'object'|'array'|'value', line: number, members?: Map<string, object>, items?: object[], value?: unknown }} throws JsonLineError */
export function parseWithLines(text) {
  let at = 0;
  let line = 1;
  let counted = 0;
  const lineAt = (end) => { for (; counted < end; counted++) if (text[counted] === '\n') line++; return line; };
  const blankEnd = () => { let i = at; while (' \t\r\n'.includes(text[i] || 'x')) i++; return i; };
  const fail = (code = 'json') => { throw new JsonLineError(code, lineAt(blankEnd())); };
  const next = () => {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(text);
    if (!m) fail();
    const token = { punct: m[1], string: m[2], literal: m[3], line: lineAt(blankEnd()) };
    return { ...token, take: () => { at = m.index + m[0].length; return token; } };
  };
  const value = (depth) => {
    if (depth > MAX_DEPTH) fail();
    const token = next();
    if (token.string ?? token.literal) { token.take(); return { type: 'value', line: token.line, value: JSON.parse(token.string ?? token.literal) }; }
    if (token.punct !== '{' && token.punct !== '[') fail();
    token.take();
    const isObject = token.punct === '{';
    const close = isObject ? '}' : ']';
    const node = isObject ? { type: 'object', line: token.line, members: new Map() } : { type: 'array', line: token.line, items: [] };
    if (next().punct === close) { next().take(); return node; }
    for (;;) {
      if (isObject) {
        const key = next();
        if (!key.string) fail();
        const name = JSON.parse(key.string);
        if (node.members.has(name)) fail('twice');
        key.take();
        if (next().punct !== ':') fail();
        next().take();
        node.members.set(name, value(depth + 1));
      } else node.items.push(value(depth + 1));
      const after = next();
      if (after.punct !== close && after.punct !== ',') fail();
      after.take();
      if (after.punct === close) return node;
    }
  };
  const root = value(1);
  if (blankEnd() < text.length) fail();
  return root;
}

/** The plain value of a node, as `JSON.parse` would return it. */
export function plain(node) {
  if (node.type === 'object') return Object.fromEntries([...node.members].map(([k, v]) => [k, plain(v)]));
  return node.type === 'array' ? node.items.map(plain) : node.value;
}
