// Ported from <upstream> scripts/lib/check-process-env.mjs (the scanning part: scrub, processAliases, findEnvReads) @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md).
// ENV-1 (MK1-D, #574): finds every read of `process.env` in one source text. Pure, no I/O. Logic 1:1; the project data (allowed names, exceptions) is in process-env-data.mjs.

/**
 * Same-length text where comments and the text of string literals are replaced by spaces (quotes and `${...}` in templates stay), so `process.env` in a comment or an
 * error message does not count, but `${process.env.X}` in a template does. Lines are kept (line numbers match). Regex literals are not recognised (a quote in a regex
 * may shift the state).
 */
export function scrub(src) {
  const out = src.split('');
  const blank = (i) => { if (out[i] !== '\n') out[i] = ' '; };
  const stack = []; // 'tpl' = inside a template (text), 'expr' = inside ${...} (code); counts braces in the expression
  let i = 0;
  const n = src.length;
  while (i < n) {
    const top = stack[stack.length - 1];
    const c = src[i];
    if (top && top.kind === 'tpl') {
      if (c === '\\') { blank(i); blank(i + 1); i += 2; continue; }
      if (c === '`') { stack.pop(); i++; continue; }
      if (c === '$' && src[i + 1] === '{') { stack.push({ kind: 'expr', depth: 0 }); i += 2; continue; }
      blank(i); i++; continue;
    }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') { blank(i); i++; } continue; }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? n : end + 2;
      while (i < stop) { blank(i); i++; }
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < n && src[i] !== c && src[i] !== '\n') { if (src[i] === '\\') { blank(i); i++; } blank(i); i++; }
      i++;
      continue;
    }
    if (c === '`') { stack.push({ kind: 'tpl' }); i++; continue; }
    if (top && top.kind === 'expr') {
      if (c === '{') top.depth++;
      else if (c === '}') { if (top.depth === 0) { stack.pop(); } else top.depth--; }
    }
    i++;
  }
  return out.join('');
}

const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;

/** Names under which the `process` object is available in the file (besides the global `process`). The keyword must survive `scrub`. */
function processAliases(src, code) {
  const out = new Set();
  const specifier = String.raw`['"](?:node:)?process['"]`;
  const res = [
    new RegExp(String.raw`\bimport\s+([A-Za-z_$][\w$]*)\s*(?:,[^;]*?)?\bfrom\s*${specifier}`, 'g'), // import proc from "process"
    new RegExp(String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*${specifier}\s*\)`, 'g'), // const p = require("process")
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:globalThis\s*\.\s*)?process\s*(?:;|$)/gm, // const p = process
  ];
  for (const re of res) for (const m of src.matchAll(re)) if (code[m.index] !== ' ') out.add(m[1]);
  out.delete('process');
  return out;
}

/**
 * All reads of `process.env` in one file: `{ line, name | null, kind }`, kind = named | dynamic | whole | bypass | param.
 * Catches `process.env.X`, `process["env"].X`, destructuring, `import { env } from 'node:process'`, `const { env } = process`, `require('process').env`
 * and the platform params `defineString/Boolean/Int/Float/List` (the value would not be set by dotenv).
 */
export function findEnvReads(src) {
  const code = scrub(src);
  const reads = [];
  // `process.env` / `process["env"]` (inside the brackets the text of the string is blanked in `code`, the name is read from `src`)
  const heads = [];
  for (const m of code.matchAll(/\bprocess\s*(?:\?\.|\.)\s*env\b/g)) heads.push({ at: m.index, end: m.index + m[0].length });
  // POUCENI(#643): renaming the process module (`import proc from "process"`, `const p = require("process")`, `const p = process`) does not bypass the check -
  // a read `alias.env.X` is watched like `process.env.X`. Test: core/security/__tests__/check-process-env.test.mjs.
  for (const alias of processAliases(src, code)) {
    for (const m of code.matchAll(new RegExp(`(?<![\\w$.])${alias.replace(/\$/g, '\\$')}\\s*(?:\\?\\.|\\.)\\s*env\\b`, 'g'))) heads.push({ at: m.index, end: m.index + m[0].length });
  }
  for (const m of code.matchAll(/\bprocess\s*\[\s*(['"`])\s*\1\s*\]/g)) {
    if (/^process\s*\[\s*(['"`])env\1\s*\]/.test(src.slice(m.index, m.index + m[0].length))) heads.push({ at: m.index, end: m.index + m[0].length });
  }
  for (const { at, end } of heads.sort((x, y) => x.at - y.at)) {
    const after = code.slice(end);
    const line = lineOf(src, at);
    let d;
    if ((d = after.match(/^\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/))) { reads.push({ line, name: d[1], kind: 'named' }); continue; }
    if (/^\s*\?*\.?\s*\[/.test(after)) {
      const open = end + after.indexOf('[');
      const lit = src.slice(open).match(/^\[\s*(['"`])([A-Za-z_][A-Za-z0-9_]*)\1\s*\]/);
      if (lit) reads.push({ line, name: lit[2], kind: 'named' });
      else reads.push({ line, name: null, kind: 'dynamic' });
      continue;
    }
    // `const { A, B: b, C = 1 } = process.env`
    const de = code.slice(0, at).match(/\{([^{}]*)\}\s*=\s*$/);
    if (de) {
      for (const part of de[1].split(',')) {
        const nm = part.trim().match(/^(?:\.\.\.)?([A-Za-z_$][\w$]*)/);
        if (nm) reads.push({ line, name: nm[1], kind: 'named' });
      }
      continue;
    }
    reads.push({ line, name: null, kind: 'whole' });
  }
  // Bypass without writing `process.env`: import / require / destructuring of `env` from the process module. The keyword must survive `scrub`
  // (in a comment it is blanked), the module specifier is read from `src`.
  const bypass = [
    /\bimport\b[^;]*?\{[^}]*\benv\b[^}]*\}\s*from\s*['"](?:node:)?process['"]/g,
    /\bimport\b[^;]*?\*\s*as\s+[\w$]+\s*from\s*['"](?:node:)?process['"]/g,
    /\bconst\s*\{[^}]*\benv\b[^}]*\}\s*=\s*(?:process\b|require\(\s*['"](?:node:)?process['"]\s*\))/g,
    /\brequire\(\s*['"](?:node:)?process['"]\s*\)\s*\.\s*env\b/g,
  ];
  for (const re of bypass) {
    for (const m of src.matchAll(re)) {
      if (code[m.index] === ' ') continue;
      reads.push({ line: lineOf(src, m.index), name: null, kind: 'bypass' });
    }
  }
  // Platform params: dotenv would not set the value; `defineString` without a value also breaks a non-interactive deploy.
  for (const m of code.matchAll(/\bdefine(?:String|Boolean|Int|Float|List)\s*\(\s*(['"`])\s*\1/g)) {
    const nm = src.slice(m.index).match(/^define\w+\s*\(\s*(['"`])([A-Za-z_][A-Za-z0-9_]*)\1/);
    reads.push({ line: lineOf(src, m.index), name: nm ? nm[2] : null, kind: 'param' });
  }
  return reads.sort((x, y) => x.line - y.line);
}
