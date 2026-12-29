// Ported from <upstream> scripts/security/lib/guard.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// adapters/deploy-firebase/lib/endpoint-guard.mjs - does the guard in the text of ONE endpoint enforce anything, and is it before the work? Rules: endpoint-find.mjs header.
// Pravidla chráněného endpointu jsou popsaná v hlavičce endpoint-find.mjs a v docs/rozhodnuti/T2d1-bezpecnost.md.

import { lineOf } from './endpoint-strip.mjs';
import { matchClose } from './endpoint-parse.mjs';

/** První „práce“ endpointu: kdo ji udělá dřív než strážce, nebyl ověřen před prací. */
export const WORK_PATTERNS = [
  /\.collection\s*\(/, /\bdb\s*\(\s*\)/, /\bgetFirestore\s*\(/, /\bfirestore\s*\(\s*\)/, /\.runTransaction\s*\(/, /\.batch\s*\(\s*\)/,
  /\bfetch\s*\(/, /\baxios\b/, /\bcompleteLlm\b/, /\.messages\.create\s*\(/, /\bsendEmail\b/, /\bsendTransactionalEmail\b/, /\bresend\.emails\b/i,
];

// ── Blokový kontext strážce ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Druh bloku `{` na pozici `pos`: fn | if | else | try | catch | finally | switch | loop | obj. */
function blockKind(body, pos) {
  const before = body.slice(0, pos).trimEnd();
  if (before.endsWith('=>')) return 'fn';
  if (/\belse$/.test(before)) return 'else';
  if (/\btry$/.test(before)) return 'try';
  if (/\bfinally$/.test(before)) return 'finally';
  if (/\bcatch$/.test(before)) return 'catch';
  if (before.endsWith(')')) {
    let depth = 0;
    let i = before.length - 1;
    for (; i >= 0; i -= 1) {
      if (before[i] === ')') depth += 1;
      else if (before[i] === '(') { depth -= 1; if (depth === 0) break; }
    }
    const head = before.slice(0, Math.max(i, 0)).trimEnd();
    if (/\bfunction(?:\s*\*)?(?:\s+[\w$]+)?$/.test(head)) return 'fn';
    if (/\bif$/.test(head)) return 'if';
    if (/\bcatch$/.test(head)) return 'catch';
    if (/\bswitch$/.test(head)) return 'switch';
    if (/\b(?:for|while|with)$/.test(head)) return 'loop';
    if (/[\w$]$/.test(head)) return 'fn'; // metoda objektu `handler(req) {`
    return 'obj';
  }
  return 'obj';
}

/** Zásobník otevřených bloků v textu endpointu těsně před pozicí `idx` (od nejvnějšího): [{ kind, pos }]. */
function blockStackAt(body, idx) {
  const stack = [];
  for (let i = 0; i < idx; i += 1) {
    if (body[i] === '{') stack.push({ kind: blockKind(body, i), pos: i });
    else if (body[i] === '}') stack.pop();
  }
  return stack;
}

/** Index uzavírací `}` k `{` na pozici `open`, nebo -1. */
function closeBrace(body, open) {
  return matchClose(body, open, '{', '}');
}

/**
 * Dispečer `switch (action) { case …: await gate(…) … default: throw … }`: strážce musí být v KAŽDÉ větvi dřív než práce
 * a `default` musí vyhodit chybu (nebo také volat strážce). Prázdné větve (propadnutí `case a: case b:`) se slučují s další.
 */
function switchCovered(body, open, gre, rethrowers) {
  const close = closeBrace(body, open);
  if (close < 0) return 'switch nejde rozebrat';
  const inner = body.slice(open + 1, close);
  const starts = [];
  let depth = 0;
  for (let i = 0; i < inner.length; i += 1) {
    if (inner[i] === '{') depth += 1;
    else if (inner[i] === '}') depth -= 1;
    else if (depth === 0) {
      const t = /^(?:case\b[^:]*:|default\s*:)/.exec(inner.slice(i));
      if (t && /(?:^|[\s;}])$/.test(inner.slice(Math.max(0, i - 1), i))) { starts.push({ at: i, isDefault: /^default/.test(t[0]), len: t[0].length }); i += t[0].length - 1; }
    }
  }
  if (starts.length === 0) return 'switch nemá větve';
  if (!starts.some((c) => c.isDefault)) return 'switch nemá `default` (neznámá hodnota projde bez ověření)';
  const clauses = starts.map((c, k) => ({ ...c, text: inner.slice(c.at + c.len, starts[k + 1]?.at ?? inner.length) }));
  for (let k = 0; k < clauses.length; k += 1) {
    const c = clauses[k];
    if (/^[\s{}]*$/.test(c.text) && k < clauses.length - 1) { clauses[k + 1].text = c.text + clauses[k + 1].text; continue; }
    const g = new RegExp(gre.source).exec(c.text);
    const work = WORK_PATTERNS.map((re) => re.exec(c.text)).filter(Boolean).sort((a, b) => a.index - b.index)[0];
    const throws = c.isDefault && (/\bthrow\b/.test(c.text) || rethrowers.some((r) => new RegExp(`\\b${r}\\s*\\(`).test(c.text)));
    if (g && /\bawait\s+$/.test(c.text.slice(0, g.index)) && !(work && work.index < g.index)) continue;
    if (throws && !g) continue;
    return `větev „${body.slice(open + 1 + c.at, open + 1 + c.at + c.len).trim()}“ nevolá strážce dřív než práci`;
  }
  return null;
}

/** `try { <strážce> … } catch { throw | rethrow() }`: strážce je první příkaz v `try` a `catch` chybu znovu vyhodí. */
function tryRethrows(body, tryBlock, guardIdx, rethrowers) {
  const before = body.slice(tryBlock.pos + 1, guardIdx);
  if (!/^\s*(?:(?:const|let)\s+[^=;]+=\s*)?(?:await\s+)?$/.test(before)) return 'před strážcem v `try` je jiný příkaz';
  const close = closeBrace(body, tryBlock.pos);
  if (close < 0) return 'try nejde rozebrat';
  const cm = /^\s*catch\s*(?:\([^)]*\))?\s*\{/.exec(body.slice(close + 1));
  if (!cm) return '`try` nemá `catch`, který by chybu znovu vyhodil';
  const cOpen = close + 1 + cm[0].length - 1;
  const cClose = closeBrace(body, cOpen);
  if (cClose < 0) return 'catch nejde rozebrat';
  const cbody = body.slice(cOpen + 1, cClose);
  const rethrows = /\bthrow\b/.test(cbody) || rethrowers.some((r) => new RegExp(`\\b${r}\\s*\\(`).test(cbody));
  const swallows = new RegExp(`\\breturn\\b(?!\\s+(?:${rethrowers.join('|') || 'rethrow'})\\s*\\()`).test(cbody);
  return rethrows && !swallows ? null : '`catch` chybu strážce nevyhodí znovu (spolkne ji)';
}

const BLOCK_WHY = {
  try: 'strážce je uvnitř `try` — chybu by mohl spolknout `catch`',
  catch: 'strážce je uvnitř `catch`',
  finally: 'strážce je uvnitř `finally`',
  loop: 'strážce je uvnitř smyčky',
  switch: 'strážce je ve `switch` bez přesně vymezené větve',
  fn: 'strážce je ve vnořené funkci, která se nemusí zavolat',
  obj: 'strážce je uvnitř objektu / bloku, který není tělo handleru',
};

/** Má volání strážce výsledek, který vede na `return`/`throw`? (strážce, který jen vrací výsledek) */
function resultEnforced(body, callIdx) {
  const lineStart = body.lastIndexOf('\n', callIdx) + 1;
  const m = /(?:const|let)\s+([\w$]+)\s*(?::[^=]+)?=\s*$/.exec(body.slice(lineStart, callIdx));
  if (!m) return 'výsledek strážce se nepřiřadí do proměnné (nic se podle něj nerozhodne)';
  const v = m[1].replace(/\$/g, '\\$');
  const rest = body.slice(callIdx);
  const c = new RegExp(`\\bif\\s*\\(\\s*(?:!\\s*${v}(?:\\.ok)?|${v}\\.ok\\s*===\\s*false)\\s*\\)`).exec(rest);
  if (!c) return `výsledek strážce „${m[1]}“ se nikde nevyhodnotí (chybí \`if (!${m[1]}.ok)\`)`;
  const after = rest.slice(c.index + c[0].length, c.index + c[0].length + 700);
  return /\b(?:return|throw)\b/.test(after) ? null : `\`if (!${m[1]}.ok)\` nekončí \`return\` ani \`throw\``;
}

/**
 * Najde strážce v textu endpointu a vyhodnotí ho.
 * @param {string} body text od `(` po `)` volání endpointu (bez komentářů a obsahu řetězců)
 * @param {string[]|{guards:string[],resultGuards?:string[],returnGuards?:string[]}} guardsOrCfg
 * @returns { protected: boolean, guard: string|null, line: number|null, reason: string }
 */
export function analyzeGuard(body, guardsOrCfg, bodyLine = 1) {
  const cfg = Array.isArray(guardsOrCfg) ? { guards: guardsOrCfg } : guardsOrCfg;
  const guards = cfg.guards ?? [];
  const resultGuards = new Set(cfg.resultGuards ?? []);
  const returnGuards = new Set(cfg.returnGuards ?? []);
  const rethrowers = cfg.rethrowFunctions ?? ['rethrow'];
  if (guards.length === 0) return { protected: false, guard: null, line: null, reason: 'seznam strážců je prázdný' };
  const gre = new RegExp(`\\b(${guards.map((g) => g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s*\\(`, 'g');
  const calls = [];
  const rejected = [];
  let m;
  while ((m = gre.exec(body))) {
    const lineStart = body.lastIndexOf('\n', m.index) + 1;
    const prefix = body.slice(lineStart, m.index);
    // `function gate(` / `async function gate(` je deklarace, ne volání
    if (/\bfunction\s+$/.test(prefix)) continue;
    const name = m[1];
    const line = bodyLine + lineOf(body, m.index) - 1;
    const stackObjs = blockStackAt(body, m.index);
    const stack = stackObjs.map((b) => b.kind);
    const isResult = resultGuards.has(name);
    const isReturn = returnGuards.has(name);
    const reject = (why) => rejected.push({ name, line, why });

    // 1) tělo handleru: první blok je funkce (šipka / function / metoda); prázdný zásobník = šipka s výrazem místo těla
    let restObjs = stackObjs;
    if (stackObjs.length > 0) {
      if (stack[0] !== 'fn') { reject(BLOCK_WHY[stack[0]] ?? BLOCK_WHY.obj); continue; }
      restObjs = stackObjs.slice(1);
    }
    let switchOpen = null;
    let bad = null;
    for (let k = 0; k < restObjs.length && !bad; k += 1) {
      const { kind: bk, pos } = restObjs[k];
      if (bk === 'if' || bk === 'else') continue;
      if (bk === 'switch' && k === 0) { switchOpen = pos; continue; }
      if (bk === 'obj' && switchOpen !== null && k === 1) continue; // blok `case x: { … }`
      if (bk === 'try' && k === 0) {
        if (isResult) continue;
        const why = tryRethrows(body, restObjs[0], m.index, rethrowers);
        if (why) bad = { why };
        continue;
      }
      bad = { why: BLOCK_WHY[bk] ?? BLOCK_WHY.obj };
    }
    if (bad) { reject(bad.why); continue; }
    const rest = restObjs.map((b) => b.kind);

    // 2a) za voláním strážce nesmí následovat řetězení (`.catch(() => null)`, `.then(ok, err)`, `?.x`, `[x]`): zamítnutí by šlo spolknout
    if (!isResult) {
      const callClose = matchClose(body, m.index + m[0].length - 1, '(', ')');
      const tail = callClose < 0 ? '' : body.slice(callClose + 1, callClose + 40);
      const chain = /^\s*(?:\?\.|\.|\[)\s*(\w*)/.exec(tail);
      if (chain) { reject(`za voláním „${name}“ následuje řetězení (\`${chain[0].trim()}…\`) — zamítnutí by šlo spolknout`); continue; }
    }

    // 2) vynucení: await / return / vyhodnocený výsledek
    if (isReturn) {
      if (!/(?:\breturn\s+|=>\s*)$/.test(prefix) && !/=>\s*$/.test(body.slice(0, m.index))) { reject(`obálka „${name}“ není vracená (\`return ${name}(…)\`)`); continue; }
    } else if (isResult) {
      const why = resultEnforced(body, m.index);
      if (why) { reject(why); continue; }
    } else if (!/\bawait\s+$/.test(prefix)) {
      reject(`volání „${name}“ je bez \`await\` — Promise je vždy pravdivý, ověření se nevyhodnotí`);
      continue;
    }

    // 3a) dispečer switch: strážce musí být v KAŽDÉ větvi
    if (switchOpen !== null) {
      const why = switchCovered(body, switchOpen, gre, rethrowers);
      if (why) reject(`switch: ${why}`);
      else calls.push({ name, index: switchOpen, line, kind: 'always' });
      continue;
    }

    // 3) podmíněnost: větve if/else (ve složených závorkách i bez nich)
    let kind = 'always';
    const innerBlock = rest[rest.length - 1];
    if (rest.length >= 2) kind = 'cond';
    else if (innerBlock === 'if' || innerBlock === 'else') kind = innerBlock;
    else if (/\belse\b\s*(?:await\s+|return\s+)?$/.test(prefix)) kind = 'else';
    else if (/\bif\s*\(.*\)\s*(?:await\s+|return\s+)?$/.test(prefix) || /\belse\s+if\b/.test(prefix)) kind = 'if';
    else if (/(?:&&|\|\||\?|\?\?)\s*(?:await\s+)?$/.test(prefix)) kind = 'cond';
    calls.push({ name, index: m.index, line, kind });
  }
  const work = WORK_PATTERNS.map((re) => re.exec(body)).filter(Boolean).sort((a, b) => a.index - b.index)[0];
  const firstOf = (list) => list.slice().sort((a, b) => a.index - b.index)[0];
  const always = calls.filter((c) => c.kind === 'always');
  const hasIf = calls.some((c) => c.kind === 'if');
  const hasElse = calls.some((c) => c.kind === 'else');
  const chosen = always.length > 0 ? firstOf(always) : hasIf && hasElse ? firstOf(calls.filter((c) => c.kind === 'if' || c.kind === 'else')) : null;
  if (!chosen) {
    if (rejected.length > 0) return { protected: false, guard: rejected[0].name, line: rejected[0].line, reason: `strážce „${rejected[0].name}“ nic nevynucuje: ${rejected[0].why}` };
    if (calls.length === 0) return { protected: false, guard: null, line: null, reason: 'v endpointu není volání strážce' };
    return { protected: false, guard: calls[0].name, line: calls[0].line, reason: 'strážce je jen v jedné větvi (podmíněně) — druhá větev projde bez ověření' };
  }
  if (work && work.index < chosen.index) {
    return { protected: false, guard: chosen.name, line: chosen.line, reason: `před strážcem „${chosen.name}“ je už práce (${work[0].trim()}) — ověření musí být první` };
  }
  return { protected: true, guard: chosen.name, line: chosen.line, reason: 'ok' };
}
