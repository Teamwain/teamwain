// Ported from <upstream> scripts/security/lib/strip.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// adapters/deploy-firebase/lib/endpoint-strip.mjs - source without comments and string contents, the SAME length (offsets and line numbers match). Basis of the endpoint scan.
//
// PROČ: sken endpointů hledá volání (`onCall(`, `gate(`) a páruje závorky. Zmínka v komentáři („onRequest (HTTP)“) nebo
// závorka uvnitř řetězce by sken oklamala — a komentář `// gate(request)` by z nechráněného endpointu udělal „chráněný“.
// Znaky v komentářích a řetězcích se nahradí mezerou (nové řádky zůstávají), uvozovky řetězců zůstávají.

const REGEX_PREV = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);

/** @param {string} src @returns {string} */
export function stripCode(src) {
  const out = src.split('');
  const blank = (i) => { if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' '; };
  const n = src.length;
  const templateStack = []; // hloubka složených závorek uvnitř `${ … }`
  let i = 0;
  let prevSig = ''; // poslední významný znak mimo mezery a komentáře (pro rozlišení regexu od dělení)

  const readString = (quote) => {
    i += 1; // za otevírací uvozovkou
    while (i < n && src[i] !== quote) {
      if (src[i] === '\n') break; // nedokončený řetězec: nenechat ho pohltit zbytek souboru
      if (src[i] === '\\') { blank(i); i += 1; }
      if (i < n) blank(i);
      i += 1;
    }
    i += 1;
  };

  const readTemplate = () => {
    // Ukazatel stojí na znaku za otevíracím zpětným apostrofem nebo za uzavírací `}` výrazu `${ }`.
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { blank(i); i += 1; blank(i); i += 1; continue; }
      if (src[i] === '$' && src[i + 1] === '{') { i += 2; templateStack.push(0); return true; }
      blank(i);
      i += 1;
    }
    i += 1; // uzavírací zpětný apostrof
    return false;
  };

  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') { blank(i); i += 1; } continue; }
    if (c === '/' && d === '*') {
      blank(i); blank(i + 1); i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { blank(i); i += 1; }
      blank(i); blank(i + 1); i += 2;
      continue;
    }
    if (c === '"' || c === "'") { readString(c); prevSig = c; continue; }
    if (c === '`') { i += 1; const open = readTemplate(); prevSig = open ? '{' : '`'; continue; }
    if (c === '/' && (prevSig === '' || REGEX_PREV.has(prevSig))) {
      // literál regulárního výrazu: přeskočit do neescapovaného `/` (třída [...] může obsahovat `/`)
      let j = i + 1;
      let inClass = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        else if (src[j] === '/' && !inClass) break;
        j += 1;
      }
      if (j < n && src[j] === '/') { for (let k = i + 1; k < j; k += 1) blank(k); i = j + 1; prevSig = '/'; continue; }
    }
    if (templateStack.length > 0) {
      if (c === '{') templateStack[templateStack.length - 1] += 1;
      else if (c === '}') {
        if (templateStack[templateStack.length - 1] === 0) { templateStack.pop(); i += 1; if (readTemplate()) { /* další výraz */ } continue; }
        templateStack[templateStack.length - 1] -= 1;
      }
    }
    if (!/\s/.test(c)) prevSig = c;
    i += 1;
  }
  return out.join('');
}

/** Číslo řádku (od 1) pro offset v textu. */
export function lineOf(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === '\n') line += 1;
  return line;
}
