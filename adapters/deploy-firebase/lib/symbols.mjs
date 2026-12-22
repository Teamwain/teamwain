// Ported from <upstream> scripts/deploy/lib/symbols.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// scripts/deploy/lib/symbols.mjs
//
// Rozbor jednoho TypeScript modulu po symbolech (FP-2) — bez disku a gitu: bere TEXT, vrací strukturu.
//
// PROČ: otisk funkce (`fingerprint.mjs`) bere obsah CELÉHO souboru v uzávěře. Jedna nová položka
// v `MODULE_IDS` tak „změní“ 137 funkcí, i když ji z nich používá hrstka. `impact.mjs` nad tímhle
// rozborem zjišťuje, jestli funkce změněný SYMBOL skutečně používá (přímo i tranzitivně).
//
// 🔑 Co je „symbol“: pojmenovaná top-level deklarace (funkce, třída, enum, const/let/var po deklarátorech,
// namespace) + typy (`type`, `interface`). Typy se při překladu ztratí — změna typu NEMĚNÍ nasazený JS,
// proto mají `runtime: false` a do dosahu se nepočítají.
//
// 🔴 Konzervativní hranice (nejistota = „používá“):
//   • `effects` = top-level kód, který se vykoná při načtení souboru, i když ho nikdo nevolá
//     (volání, přiřazení, `if`, třídy s dekorátory/statickým kódem, deklarace s nečistým inicializátorem).
//     Načtením souboru se provedou VŽDY — `impact.mjs` je bere jako dosažené.
//   • za čisté se berou jen literály, pole/objekty z čistých částí, funkce/šipky (nespouštějí se),
//     přístupy k vlastnostem, vybraná vestavěná volání a registrátory (`onCall`, `defineSecret`,
//     `moduleCallable…`, volání zod/path) — jen jejich konstrukce, ne těla handlerů.
//   • odkazy se hledají PODLE JMEN (bez řešení stínění): víc odkazů = víc „používá“, nikdy míň.
//   • podpis symbolu je posloupnost tokenů uzlu bez komentářů a bez `export` — změna odsazení, komentáře
//     nebo přidání `export` symbol „nezmění“ (řetězce a čísla se porovnávají doslovně); změna typové anotace
//     uvnitř běhového symbolu ANO (konzervativně).

import { join } from 'node:path';
import { makePurity } from './symbols-pure.mjs';
import { realInside } from './options.mjs';

/**
 * The project's TypeScript compiler. The lookup itself is injected (`requireFrom(dir)` returns a `require` rooted at `dir`; the bins
 * pass `createRequire`, so lib/ stays free of module loading); the roots are `codebaseRoots` + `localPackages` dirs of the config.
 * A missing `typescript` is an error, never a silent pass (the symbol analysis would otherwise call everything safe).
 */
export function loadTypeScript({ root, roots, requireFrom }) {
  const refused = [];
  for (const base of [...roots, '.']) {
    let req; let at;
    try { req = requireFrom(join(root, base)); at = req.resolve('typescript'); } catch { continue; /* next root */ }
    // Review of PR #44: Node's lookup also walks parent dirs, NODE_PATH and ~/.node_modules - only the project's own typescript is used;
    // one found outside is skipped (the next root may have its own) and named in the final error.
    try { realInside(root, at, 'typescript module'); } catch { refused.push(at); continue; }
    return req('typescript');
  }
  throw new Error(`module 'typescript' not found in the project (looked in: ${[...roots, '.'].join(', ')})${refused.length ? `; refused outside the project: ${[...new Set(refused)].join(', ')}` : ''} - install it in a codebase, e.g. npm --prefix <codebase> ci`);
}

const SIG_EXPORT_RE = /^(?:export\s+(?:default\s+)?)+/;

/**
 * @returns Mod:
 *   symbols   Map<jméno, { runtime, sig, refs:Set, reqs:Set, dynamic }>
 *   imports   Map<lokální jméno, { spec, imported, typeOnly }>   (`imported`: jméno | 'default' | '*')
 *   exports   Map<exportované jméno, { kind:'local', local } | { kind:'from', spec, orig }>   (`orig` '*' = `export * as`)
 *   stars     string[]  specifikátory `export * from`
 *   sideImports string[]  `import './x'`
 *   effects   [{ sig, refs:Set, reqs:Set, dynamic }]
 *   loads     string[]  seřazené specifikátory modulů, které načtení souboru skutečně spustí
 *   effectSigs string[] seřazené podpisy efektů (pro porovnání)
 */
export function parseModule(ts, text, fileName = 'x.ts') {
  const sf = ts.createSourceFile(fileName, text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TS);
  // Podpis uzlu = jeho TOKENY oddělené mezerou (bez komentářů, JSDoc a odsazení). Text tokenů zůstává doslovně,
  // takže změna řetězce nebo čísla se pozná; `printNode` nešel — zachovává zalomení bloku podle zdroje.
  const print = (n) => {
    const out = [];
    const walk = (x) => {
      if (ts.isJSDoc(x)) return;
      const kids = x.getChildren(sf);
      if (!kids.length) { if (x.kind !== ts.SyntaxKind.EndOfFileToken) out.push(x.getText(sf)); return; }
      kids.forEach(walk);
    };
    walk(n);
    return out.join(' ');
  };
  const hasMod = (n, kind) => (ts.canHaveModifiers(n) ? ts.getModifiers(n) ?? [] : []).some((m) => m.kind === kind);
  const K = ts.SyntaxKind;

  const mod = { symbols: new Map(), imports: new Map(), exports: new Map(), stars: [], sideImports: [], effects: [], loads: [], effectSigs: [] };
  const topNames = new Set();
  const statements = [...sf.statements];

  // ── 1. importy a jména top-level deklarací (nutné před posouzením čistoty) ────────────────
  for (const st of statements) {
    if (ts.isImportDeclaration(st)) {
      const spec = st.moduleSpecifier.text;
      const c = st.importClause;
      if (!c) { mod.sideImports.push(spec); continue; }
      if (c.name) mod.imports.set(c.name.text, { spec, imported: 'default', typeOnly: !!c.isTypeOnly });
      const nb = c.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) mod.imports.set(nb.name.text, { spec, imported: '*', typeOnly: !!c.isTypeOnly });
      else if (nb) for (const el of nb.elements) {
        mod.imports.set(el.name.text, { spec, imported: (el.propertyName ?? el.name).text, typeOnly: !!c.isTypeOnly || !!el.isTypeOnly });
      }
    } else if (ts.isImportEqualsDeclaration(st) && ts.isExternalModuleReference(st.moduleReference)) {
      const e = st.moduleReference.expression;
      if (ts.isStringLiteralLike(e)) mod.imports.set(st.name.text, { spec: e.text, imported: '*', typeOnly: !!st.isTypeOnly });
    }
  }
  const boundNames = (nameNode, out = []) => {
    if (ts.isIdentifier(nameNode)) out.push(nameNode.text);
    else for (const el of nameNode.elements) if (!ts.isOmittedExpression(el)) boundNames(el.name, out);
    return out;
  };
  for (const st of statements) {
    if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) boundNames(d.name).forEach((n) => topNames.add(n));
    else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)
      || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isModuleDeclaration(st)) && st.name && ts.isIdentifier(st.name)) topNames.add(st.name.text);
  }

  // Lokální top-level funkce (deklarace i `const f = () => …`) — pro posouzení čistoty volání typu `makeStore()` při načtení.
  const localFns = new Map();
  for (const st of statements) {
    if (ts.isFunctionDeclaration(st) && st.name && st.body) localFns.set(st.name.text, st);
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer) {
          let e = d.initializer;
          while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
          if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) localFns.set(d.name.text, e);
        }
      }
    }
  }

  // ── 2. odkazy ve VALUE pozicích (typy se přeskakují) ─────────────────────────────────────
  function refsOf(root) {
    const refs = new Set(); const reqs = new Set(); let dynamic = false;
    const visit = (n) => {
      if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return;
      if (ts.isIdentifier(n)) { refs.add(n.text); return; }
      if (ts.isPropertyAccessExpression(n)) { visit(n.expression); return; }
      if (ts.isPropertyAssignment(n)) { if (ts.isComputedPropertyName(n.name)) visit(n.name.expression); visit(n.initializer); return; }
      if (ts.isShorthandPropertyAssignment(n)) { refs.add(n.name.text); if (n.objectAssignmentInitializer) visit(n.objectAssignmentInitializer); return; }
      if (ts.isHeritageClause(n)) { if (n.token === K.ImplementsKeyword) return; n.types.forEach((t) => visit(t.expression)); return; }
      if (ts.isExpressionWithTypeArguments(n)) { visit(n.expression); return; }
      if (ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n)) { visit(n.expression); return; }
      if ((ts.isPropertyDeclaration(n) || ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n)
        || ts.isEnumMember(n) || ts.isPropertySignature(n)) && n.name && !ts.isComputedPropertyName(n.name)) {
        ts.forEachChild(n, (c) => { if (c !== n.name) visit(c); });
        return;
      }
      if (ts.isCallExpression(n)) {
        const arg = n.arguments[0];
        const isRequire = ts.isIdentifier(n.expression) && n.expression.text === 'require';
        if (isRequire || n.expression.kind === K.ImportKeyword) {
          if (arg && ts.isStringLiteralLike(arg)) reqs.add(arg.text); else dynamic = true;
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(root);
    return { refs, reqs, dynamic };
  }

  const { pure, classPure } = makePurity({ ts, mod, topNames, localFns, hasMod });

  // ── 4. průchod top-level příkazy ────────────────────────────────────────────────────────
  const strip = (s) => s.replace(SIG_EXPORT_RE, '').replace(/^declare\s+/, '');
  const addSym = (name, { runtime, sig, node }) => {
    const prev = mod.symbols.get(name);
    const r = runtime && node ? refsOf(node) : { refs: new Set(), reqs: new Set(), dynamic: false };
    if (!prev) { mod.symbols.set(name, { runtime, sig, refs: r.refs, reqs: r.reqs, dynamic: r.dynamic }); return; }
    prev.runtime ||= runtime; prev.sig += `\n${sig}`;
    r.refs.forEach((x) => prev.refs.add(x)); r.reqs.forEach((x) => prev.reqs.add(x)); prev.dynamic ||= r.dynamic;
  };
  const addEffect = (node, sig) => { const r = refsOf(node); mod.effects.push({ sig, ...r }); };
  const exportLocal = (name, local = name) => mod.exports.set(name, { kind: 'local', local });

  for (const st of statements) {
    const exported = hasMod(st, K.ExportKeyword);
    const isDefault = hasMod(st, K.DefaultKeyword);
    const ambient = hasMod(st, K.DeclareKeyword);

    if (ts.isImportDeclaration(st) || ts.isEmptyStatement(st)) continue;
    if (ts.isImportEqualsDeclaration(st)) {
      if (!ts.isExternalModuleReference(st.moduleReference)) addSym(st.name.text, { runtime: !st.isTypeOnly, sig: strip(print(st)), node: st });
      if (exported) exportLocal(st.name.text);
      continue;
    }
    if (ts.isExportDeclaration(st)) {
      const spec = st.moduleSpecifier?.text;
      const c = st.exportClause;
      if (!c) { if (spec) mod.stars.push(spec); continue; }
      if (ts.isNamespaceExport(c)) { mod.exports.set(c.name.text, { kind: 'from', spec, orig: '*' }); continue; }
      for (const el of c.elements) {
        const orig = (el.propertyName ?? el.name).text;
        mod.exports.set(el.name.text, spec ? { kind: 'from', spec, orig } : { kind: 'local', local: orig });
      }
      continue;
    }
    if (ts.isExportAssignment(st)) {
      if (ts.isIdentifier(st.expression)) { exportLocal('default', st.expression.text); continue; }
      addSym('*default*', { runtime: true, sig: print(st), node: st.expression });
      exportLocal('default', '*default*');
      if (!pure(st.expression)) addEffect(st.expression, `export-default ${print(st.expression)}`);
      continue;
    }
    if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) {
      addSym(st.name.text, { runtime: false, sig: strip(print(st)) });
      if (exported) exportLocal(st.name.text);
      continue;
    }
    if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) {
      const name = st.name?.text ?? '*default*';
      addSym(name, { runtime: !ambient, sig: strip(print(st)), node: st });
      if (exported) { exportLocal(name); if (isDefault) exportLocal('default', name); }
      if (!ambient && ts.isClassDeclaration(st) && !classPure(st)) addEffect(st, `class ${name}: ${strip(print(st))}`);
      if (!ambient && ts.isEnumDeclaration(st) && !st.members.every((m) => pure(m.initializer))) addEffect(st, `enum ${name}: ${strip(print(st))}`);
      continue;
    }
    if (ts.isModuleDeclaration(st)) {
      const name = ts.isIdentifier(st.name) ? st.name.text : null;
      const global = !name || ambient || (st.flags & ts.NodeFlags.GlobalAugmentation);
      if (name) { addSym(name, { runtime: !global, sig: strip(print(st)), node: st }); if (exported) exportLocal(name); }
      if (!global) addEffect(st, `namespace ${name}: ${strip(print(st))}`);
      continue;
    }
    if (ts.isVariableStatement(st)) {
      const kw = st.declarationList.flags & ts.NodeFlags.Const ? 'const' : st.declarationList.flags & ts.NodeFlags.Let ? 'let' : 'var';
      for (const d of st.declarationList.declarations) {
        const names = boundNames(d.name);
        const sig = `${kw} ${print(d)}`;
        for (const n of names) {
          addSym(n, { runtime: !ambient, sig, node: d });
          if (exported) exportLocal(n);
        }
        if (!ambient && d.initializer && !pure(d.initializer)) addEffect(d, `${kw} ${print(d)}`);
      }
      continue;
    }
    // vše ostatní (volání, přiřazení, if, for, try, bloky, direktivy…) se provede při načtení
    if (!ambient) addEffect(st, print(st));
  }

  // ── 5. moduly, které načtení souboru spustí (import použitý ve value pozici, side-effect import, re-exporty, require) ──
  const used = new Set();
  const take = (r) => { r.refs.forEach((n) => used.add(n)); };
  mod.symbols.forEach((s) => { if (s.runtime) take(s); });
  mod.effects.forEach(take);
  const loads = new Set(mod.sideImports);
  for (const n of used) { const im = mod.imports.get(n); if (im && !im.typeOnly) loads.add(im.spec); }
  mod.stars.forEach((s) => loads.add(s));
  for (const e of mod.exports.values()) if (e.kind === 'from') loads.add(e.spec);
  const addReqs = (r) => r.reqs.forEach((x) => loads.add(x));
  mod.symbols.forEach((s) => { if (s.runtime) addReqs(s); });
  mod.effects.forEach(addReqs);
  mod.loads = [...loads].sort();
  mod.effectSigs = mod.effects.map((e) => e.sig).sort();
  mod.dynamicLoad = [...mod.symbols.values()].some((s) => s.runtime && s.dynamic) || mod.effects.some((e) => e.dynamic);
  return mod;
}

/**
 * Co se mezi dvěma verzemi modulu změnilo — pro tisk (KROK 1) i pro `impact.mjs`.
 * `before` = null → soubor dřív neexistoval.
 */
export function diffModule(before, after) {
  if (!before) return { isNew: true, runtime: [...after.symbols].filter(([, s]) => s.runtime).map(([n]) => n), types: [], effects: true, loads: true, exports: [], imports: [] };
  const names = new Set([...before.symbols.keys(), ...after.symbols.keys()]);
  const runtime = []; const types = [];
  for (const n of [...names].sort()) {
    const a = before.symbols.get(n); const b = after.symbols.get(n);
    if (a?.sig === b?.sig && a?.runtime === b?.runtime) continue;
    ((a?.runtime || b?.runtime) ? runtime : types).push(n);
  }
  const imports = [...new Set([...before.imports.keys(), ...after.imports.keys()])]
    .filter((n) => JSON.stringify(before.imports.get(n) ?? null) !== JSON.stringify(after.imports.get(n) ?? null)).sort();
  const exps = [...new Set([...before.exports.keys(), ...after.exports.keys()])]
    .filter((n) => JSON.stringify(before.exports.get(n) ?? null) !== JSON.stringify(after.exports.get(n) ?? null)).sort();
  return {
    isNew: false, runtime, types, imports, exports: exps,
    effects: JSON.stringify(before.effectSigs) !== JSON.stringify(after.effectSigs),
    loads: JSON.stringify(before.loads) !== JSON.stringify(after.loads),
  };
}
