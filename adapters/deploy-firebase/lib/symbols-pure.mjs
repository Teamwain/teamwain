// Ported from <upstream> scripts/deploy/lib/symbols.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Split of symbols.mjs (350-line limit): purity of a top-level expression = does evaluating it at module load have effects?

/** Registrátor = volání, které jen SESTAVÍ deklaraci funkce/tajného klíče; handler se při načtení nespouští. */
const REGISTRAR_RE = /^(on[A-Z]\w*|define[A-Z]\w*|\w*[cC]allable\w*)$/;
const PURE_MODULES = new Set(['zod', 'path', 'node:path', 'url', 'node:url']);
const PURE_CALLS = new Set([
  'Object.freeze', 'Object.fromEntries', 'Object.entries', 'Object.keys', 'Object.values', 'Object.assign', 'Object.create',
  'Array.from', 'Array.of', 'Array.isArray', 'Symbol', 'Symbol.for', 'String', 'Number', 'Boolean', 'BigInt',
  'parseInt', 'parseFloat', 'JSON.stringify', 'JSON.parse', 'Date.now', 'Date.UTC', 'Date.parse',
]);
const PURE_NEW = new Set(['Set', 'Map', 'WeakMap', 'WeakSet', 'RegExp', 'Date', 'Error', 'URL', 'URLSearchParams', 'Array', 'Object', 'ArrayBuffer',
  'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array']);
const PURE_METHODS = new Set([
  'map', 'filter', 'slice', 'concat', 'flat', 'flatMap', 'join', 'includes', 'indexOf', 'find', 'findIndex', 'some', 'every',
  'reduce', 'keys', 'values', 'entries', 'toString', 'toLowerCase', 'toUpperCase', 'trim', 'split', 'replace', 'startsWith', 'endsWith', 'has', 'get',
]);

/** Purity predicates over one parsed module (closed over its imports, top-level names and local functions). */
export function makePurity({ ts, mod, topNames, localFns, hasMod }) {
  const K = ts.SyntaxKind;
  // ── 3. čistota výrazu (vykoná se při načtení souboru, nebo ne?) ──────────────────────────
  const rootIdent = (e) => {
    while (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isCallExpression(e) || ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
    return ts.isIdentifier(e) ? e.text : null;
  };
  const dotted = (e) => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) && dotted(e.expression) ? `${dotted(e.expression)}.${e.name.text}` : null);
  const isFn = (e) => ts.isArrowFunction(e) || ts.isFunctionExpression(e);

  // Volání lokální funkce (nebo IIFE) je čisté, když tělo jen SESTAVÍ hodnotu: návrat/const s čistými výrazy a lokální
  // výpočet (cykly, podmínky) nad VLASTNÍMI proměnnými (`const t = new Uint32Array(256)`; zápis jen do nich).
  // Volání callbacku nebo cizí funkce uvnitř těla jde přes `pure()` jako nečisté, `async`/`await`/`yield` taky. Rekurze = nečisté.
  const fnPureMemo = new Map(); const fnStack = new Set();
  const collectLocals = (f) => {
    const L = { names: new Set(), own: new Set() };
    f.parameters.forEach((p) => { if (ts.isIdentifier(p.name)) L.names.add(p.name.text); });
    const visit = (n) => {
      if (n !== f && (ts.isFunctionLike(n) || ts.isClassLike(n))) return;
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) {
        L.names.add(n.name.text);
        const i = n.initializer && (ts.isParenthesizedExpression(n.initializer) ? n.initializer.expression : n.initializer);
        if (i && (ts.isNewExpression(i) || ts.isArrayLiteralExpression(i) || ts.isObjectLiteralExpression(i))) L.own.add(n.name.text);
      }
      ts.forEachChild(n, visit);
    };
    ts.forEachChild(f, visit);
    return L;
  };
  const targetOk = (t, L) => {
    if (ts.isIdentifier(t)) return L.names.has(t.text);
    if (ts.isElementAccessExpression(t) || ts.isPropertyAccessExpression(t)) { const r = rootIdent(t); return r !== null && L.own.has(r); }
    return false;
  };
  const exprPure = (e, L) => {
    if (ts.isBinaryExpression(e) && e.operatorToken.kind >= K.FirstAssignment && e.operatorToken.kind <= K.LastAssignment) return targetOk(e.left, L) && pure(e.right);
    if ((ts.isPrefixUnaryExpression(e) || ts.isPostfixUnaryExpression(e)) && (e.operator === K.PlusPlusToken || e.operator === K.MinusMinusToken)) return targetOk(e.operand, L);
    return pure(e);
  };
  const declsPure = (list) => list.declarations.every((d) => ts.isIdentifier(d.name) && (!d.initializer || pure(d.initializer)));
  const stmtPure = (x, L) => {
    if (ts.isReturnStatement(x)) return pure(x.expression);
    if (ts.isVariableStatement(x)) return declsPure(x.declarationList);
    if (ts.isBlock(x)) return x.statements.every((y) => stmtPure(y, L));
    if (ts.isEmptyStatement(x)) return true;
    if (ts.isExpressionStatement(x)) return exprPure(x.expression, L);
    if (ts.isIfStatement(x)) return pure(x.expression) && stmtPure(x.thenStatement, L) && (!x.elseStatement || stmtPure(x.elseStatement, L));
    if (ts.isWhileStatement(x)) return pure(x.expression) && stmtPure(x.statement, L);
    if (ts.isForStatement(x)) {
      const init = !x.initializer || (ts.isVariableDeclarationList(x.initializer) ? declsPure(x.initializer) : exprPure(x.initializer, L));
      return init && pure(x.condition) && (!x.incrementor || exprPure(x.incrementor, L)) && stmtPure(x.statement, L);
    }
    if (ts.isForOfStatement(x) || ts.isForInStatement(x)) {
      return (ts.isVariableDeclarationList(x.initializer) ? x.initializer.declarations.every((d) => ts.isIdentifier(d.name)) : false) && pure(x.expression) && stmtPure(x.statement, L);
    }
    return false;
  };
  const fnBodyPure = (f) => {
    if (ts.getModifiers(f)?.some((m) => m.kind === K.AsyncKeyword) || f.asteriskToken) return false;
    if (!f.parameters.every((p) => ts.isIdentifier(p.name) && !p.dotDotDotToken && (!p.initializer || pure(p.initializer)))) return false;
    if (!ts.isBlock(f.body)) return pure(f.body);
    const L = collectLocals(f);
    return f.body.statements.every((x) => stmtPure(x, L));
  };
  function fnPure(name) {
    if (fnPureMemo.has(name)) return fnPureMemo.get(name);
    if (fnStack.has(name)) return false;
    fnStack.add(name);
    const r = fnBodyPure(localFns.get(name));
    fnStack.delete(name);
    fnPureMemo.set(name, r);
    return r;
  }

  function pureCall(n) {
    const callee = n.expression;
    let unwrapped = callee;
    while (ts.isParenthesizedExpression(unwrapped)) unwrapped = unwrapped.expression;
    if (isFn(unwrapped)) return n.arguments.every((a) => isFn(a) || pure(a)) && fnBodyPure(unwrapped);
    if (ts.isIdentifier(callee) && localFns.has(callee.text) && !mod.imports.has(callee.text)) {
      return n.arguments.every((a) => isFn(a) || pure(a)) && fnPure(callee.text);
    }
    const root = rootIdent(callee);
    const imp = root ? mod.imports.get(root) : null;
    const name = dotted(callee);
    // registrátor: `onCall(opts, handler)` — handler se nespouští; ostatní argumenty musí být čisté
    if (ts.isIdentifier(callee) && imp && REGISTRAR_RE.test(callee.text)) return n.arguments.every((a) => isFn(a) || pure(a));
    if (imp && PURE_MODULES.has(imp.spec)) return n.arguments.every((a) => isFn(a) || pure(a));
    const bodyPure = (a) => !isFn(a) || (!ts.isBlock(a.body) && pure(a.body));
    if (name && (PURE_CALLS.has(name) || name.startsWith('Math.'))) return n.arguments.every((a) => bodyPure(a) && (isFn(a) || pure(a)));
    if (ts.isPropertyAccessExpression(callee) && PURE_METHODS.has(callee.name.text)) {
      const r = rootIdent(callee.expression);
      const localRoot = r !== null && topNames.has(r) && !mod.imports.has(r);
      const literalRoot = ts.isArrayLiteralExpression(callee.expression) || ts.isStringLiteral(callee.expression) || ts.isObjectLiteralExpression(callee.expression);
      if ((localRoot || literalRoot || pure(callee.expression)) && n.arguments.every((a) => bodyPure(a) && (isFn(a) || pure(a)))) return true;
    }
    return false;
  }

  function pure(e) {
    if (!e) return true;
    switch (e.kind) {
      case K.StringLiteral: case K.NoSubstitutionTemplateLiteral: case K.NumericLiteral: case K.BigIntLiteral: case K.RegularExpressionLiteral:
      case K.TrueKeyword: case K.FalseKeyword: case K.NullKeyword: case K.Identifier: case K.ThisKeyword:
      case K.ArrowFunction: case K.FunctionExpression: case K.OmittedExpression:
        return true;
      case K.TemplateExpression: return e.templateSpans.every((s) => pure(s.expression));
      case K.ParenthesizedExpression: case K.NonNullExpression: case K.AsExpression: case K.SatisfiesExpression: case K.TypeAssertionExpression:
        return pure(e.expression);
      case K.PropertyAccessExpression: return pure(e.expression);
      case K.ElementAccessExpression: return pure(e.expression) && pure(e.argumentExpression);
      case K.ArrayLiteralExpression: return e.elements.every(pure);
      case K.SpreadElement: return pure(e.expression);
      case K.ObjectLiteralExpression:
        return e.properties.every((p) => {
          if (ts.isPropertyAssignment(p)) return (!ts.isComputedPropertyName(p.name) || pure(p.name.expression)) && pure(p.initializer);
          if (ts.isShorthandPropertyAssignment(p)) return true;
          if (ts.isSpreadAssignment(p)) return pure(p.expression);
          return !p.name || !ts.isComputedPropertyName(p.name) || pure(p.name.expression);   // metody, gettery
        });
      case K.PrefixUnaryExpression: return e.operator !== K.PlusPlusToken && e.operator !== K.MinusMinusToken && pure(e.operand);
      case K.TypeOfExpression: case K.VoidExpression: return pure(e.expression);
      case K.BinaryExpression:
        return !(e.operatorToken.kind >= K.FirstAssignment && e.operatorToken.kind <= K.LastAssignment) && pure(e.left) && pure(e.right);
      case K.ConditionalExpression: return pure(e.condition) && pure(e.whenTrue) && pure(e.whenFalse);
      case K.ClassExpression: return classPure(e);
      case K.NewExpression: {
        const n = dotted(e.expression);
        return !!n && PURE_NEW.has(n) && (e.arguments ?? []).every((a) => !isFn(a) && pure(a));
      }
      case K.CallExpression: return pureCall(e);
      default: return false;
    }
  }
  function classPure(c) {
    if ((ts.canHaveDecorators(c) ? ts.getDecorators(c) ?? [] : []).length) return false;
    for (const h of c.heritageClauses ?? []) if (h.token === K.ExtendsKeyword && !h.types.every((t) => pure(t.expression))) return false;
    for (const m of c.members) {
      if (ts.isClassStaticBlockDeclaration(m)) return false;
      if (m.name && ts.isComputedPropertyName(m.name) && !pure(m.name.expression)) return false;
      if ((ts.canHaveDecorators(m) ? ts.getDecorators(m) ?? [] : []).length) return false;
      if (ts.isPropertyDeclaration(m) && hasMod(m, K.StaticKeyword) && !pure(m.initializer)) return false;
    }
    return true;
  }

  return { pure, classPure };
}
