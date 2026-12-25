// Ported from <upstream> scripts/security/lib/parse.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// adapters/deploy-firebase/lib/endpoint-parse.mjs - small helpers for the stripped source (brackets, calls, the name bound to a call).

/** Odpovídající pravá závorka (`(`/`<`) v odstripovaném textu, nebo -1. */
export function matchClose(code, openIdx, open, close) {
  let depth = 0;
  for (let j = openIdx; j < code.length; j += 1) {
    const c = code[j];
    if (c === open) depth += 1;
    else if (c === close) { depth -= 1; if (depth === 0) return j; }
    // `=>` uvnitř `<…>` není zavírací závorka
    if (open === '<' && c === '=' && code[j + 1] === '>') j += 1;
  }
  return -1;
}

/** Pozice `(` volání za názvem funkce (s přeskočením `<generik>`), nebo -1, když to není volání. */
export function callParen(code, afterName) {
  let k = afterName;
  while (/\s/.test(code[k] ?? '')) k += 1;
  if (code[k] === '<') {
    const close = matchClose(code, k, '<', '>');
    if (close < 0) return -1;
    k = close + 1;
    while (/\s/.test(code[k] ?? '')) k += 1;
  }
  return code[k] === '(' ? k : -1;
}

/** Název vázaný k volání: `export const X = onCall(` → X; `return onCall(` uvnitř `function F` → F; jinak null. */
export function nameBefore(code, callStart) {
  const before = code.slice(Math.max(0, callStart - 400), callStart);
  const assign = /(?:^|[\s;{}])(?:export\s+)?(?:const|let|var)\s+(\w+)\s*(?::[^=;]*)?=\s*(?:\w+\s*\.\s*)*$/.exec(before);
  if (assign) return { name: assign[1], exported: /export\s+(?:const|let|var)\s+\w+\s*(?::[^=;]*)?=\s*(?:\w+\s*\.\s*)*$/.test(before) };
  if (/\breturn\s+$/.test(before)) {
    const fns = [...before.matchAll(/\bfunction\s+(\w+)/g)];
    if (fns.length > 0) return { name: fns[fns.length - 1][1], exported: /export\s+(?:async\s+)?function\s+\w+[^]*$/.test(before) };
  }
  return null;
}
