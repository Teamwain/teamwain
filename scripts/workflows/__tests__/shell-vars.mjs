// T109 (#1239): which shell variables a `run:` script reads and which it assigns. A small scanner, not a shell: enough for the bash of our workflows.
// Single quotes, comments, `\$` and quoted heredocs expand nothing (jq, awk, node code) and are left out; text in double quotes is read for `$NAME`,
// but never taken for an assignment (`echo "NAME=$NAME"` assigns nothing).

const NAME = /^[A-Za-z_][A-Za-z0-9_]*/;

/** Returns `{ reads: Set, code }`: the names read without a default, and the script without quoted text and comments. */
export function scanShell(script) {
  const s = script.replace(/\$\{\{[\s\S]*?\}\}/g, 'EXPR'); // GitHub fills an expression in before the shell starts
  const reads = new Set();
  const heredocs = [];
  let code = '';
  let i = 0;

  const dollar = (quoted) => { // s[i] === '$'
    const rest = s.slice(i + 1);
    if (rest.startsWith('((')) { i += 3; block('))'); return; }
    if (rest[0] === '(') { i += 2; code += ' ; '; block(')'); code += ' ; '; return; }
    if (rest[0] === '{') {
      const m = rest.slice(1).match(/^[#!]?([A-Za-z_][A-Za-z0-9_]*)(?:\[[^\]]*\])?/);
      i += 2 + (m ? m[0].length : 0);
      // `${NAME:-x}`, `${NAME-x}`, `${NAME:+x}`, `${NAME:=x}`, `${NAME:?x}` say what an unset variable means, so an unset one is not a silent mistake
      if (m && !/^:?[-+=?]/.test(s.slice(i))) reads.add(m[1]);
      while (i < s.length && s[i] !== '}') step(true);
      i += 1;
      return;
    }
    const m = rest.match(NAME);
    if (m) { reads.add(m[0]); i += 1 + m[0].length; if (!quoted) code += '_'; return; }
    if (rest[0] === "'" && !quoted) { i += 2; while (i < s.length && s[i] !== "'") i += s[i] === '\\' ? 2 : 1; i += 1; return; }
    i += /[0-9@*#?$!-]/.test(rest[0] ?? '') ? 2 : 1;
  };

  const doubleQuoted = () => {
    i += 1;
    while (i < s.length && s[i] !== '"') step(true);
    i += 1;
    code += '_';
  };

  const heredocBodies = () => { // s[i] is the first character after the line with `<<`
    for (const { end, literal } of heredocs.splice(0)) {
      while (i < s.length) {
        const nl = s.indexOf('\n', i);
        const stop = nl === -1 ? s.length : nl;
        if (s.slice(i, stop).trim() === end) { i = stop; break; }
        if (literal) i = stop; else while (i < stop) step(true);
        i += 1;
      }
    }
  };

  const step = (quoted) => {
    const c = s[i];
    if (c === '\\') { i += 2; return; }
    if (c === '$') { dollar(quoted); return; }
    if (quoted) { i += 1; return; }
    if (c === "'") { const e = s.indexOf("'", i + 1); i = e === -1 ? s.length : e + 1; code += '_'; return; }
    if (c === '"') { doubleQuoted(); return; }
    if (c === '#' && (i === 0 || /[\s;(]/.test(s[i - 1]))) { const e = s.indexOf('\n', i); i = e === -1 ? s.length : e; return; }
    const here = c === '<' && s[i - 1] !== '<' && s.slice(i).match(/^<<-?\s*(['"]?)([A-Za-z_]\w*)\1/);
    if (here) { heredocs.push({ end: here[2], literal: here[1] !== '' }); i += here[0].length; return; }
    code += c;
    i += 1;
    if (c === '\n' && heredocs.length) heredocBodies();
  };

  // the inside of `$( )` / `$(( ))`: quoting starts anew; the `)` of a `case` pattern has no opening one
  const block = (end) => {
    let depth = 0;
    const from = code.length;
    while (i < s.length) {
      if (depth === 0 && s.startsWith(end, i)) { i += end.length; return; }
      const before = code.length;
      const c = s[i];
      step(false);
      if (code.length !== before + 1) continue;
      if (c === '(') depth += 1;
      else if (c === ')' && depth > 0) depth -= 1;
    }
    throw new Error(`unclosed $( in: ${code.slice(from, from + 80)}`);
  };

  while (i < s.length) step(false);
  return { reads, code };
}

/** Names the script assigns itself: `X=`, `X+=`, `for X in`, `read X Y`, `mapfile X`, `local X`, `printf -v X`. */
export function assignedIn(code) {
  const names = new Set();
  for (const m of code.matchAll(/(?:^|[\s;&|({])([A-Za-z_]\w*)(?:\[[^\]]*\])?\+?=/g)) names.add(m[1]);
  for (const m of code.matchAll(/\b(?:for|select)\s+([A-Za-z_]\w*)/g)) names.add(m[1]);
  for (const m of code.matchAll(/\bprintf\s+-v\s+([A-Za-z_]\w*)/g)) names.add(m[1]);
  for (const m of code.matchAll(/\b(?:read|mapfile|readarray|local|declare)\b([^\n;|&<>)]*)/g)) {
    for (const w of m[1].trim().split(/\s+/)) if (/^[A-Za-z_]\w*$/.test(w)) names.add(w);
  }
  return names;
}

/** Names a script hands to the LATER steps of its job: `echo "X=…" >> "$GITHUB_ENV"`, also in a `{ …; } >>` group. */
export function exportedBy(script) {
  if (!script.includes('GITHUB_ENV')) return new Set();
  const lines = script.split('\n').filter((l) => /GITHUB_ENV/.test(l));
  return new Set(lines.flatMap((l) => [...l.matchAll(/\b(?:echo|printf)\s+(?:-\w+\s+)?["']?([A-Za-z_]\w*)=/g)].map((m) => m[1])));
}
