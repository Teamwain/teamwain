// Ported from <upstream> scripts/findings/lib/yaml.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// scripts/findings/lib/yaml.mjs — úzký parser hlavičky nálezu (C6, D98).
//
// PROČ VLASTNÍ PARSER
// `js-yaml` ani `yaml` v kořeni repa nejsou a kvůli jedné hlavičce se nová
// závislost nepřidává (stejný důvod jako `ci-parity.js`). Hlavička nálezu má
// pevný, malý tvar — mapy odsazené po 2 mezerách, skaláry, inline seznamy
// `[a, b]` a blokové seznamy `- a`. Cokoli jiného je CHYBA, ne tichý odhad:
// parser, který by neznámý tvar „nějak" přečetl, by lint pouštěl nálezy,
// jejichž hlavičku ve skutečnosti nikdo nepřečetl.

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export class HeaderError extends Error {}

/** Skalár → JS hodnota. Uvozovky se odstraní, `null`/`~` → null. */
export function parseScalar(raw) {
  const v = raw.trim();
  if (v === '' || v === 'null' || v === '~') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v.startsWith('[')) {
    if (!v.endsWith(']')) throw new HeaderError(`neuzavřený seznam: ${v}`);
    const inner = v.slice(1, -1).trim();
    if (inner === '') return [];
    return inner.split(',').map((s) => parseScalar(s)).filter((x) => x !== null);
  }
  if (v.startsWith('{')) throw new HeaderError(`inline mapa není podporovaná: ${v}`);
  if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2)) {
    return v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if ((v.startsWith("'") && v.endsWith("'") && v.length >= 2)) {
    return v.slice(1, -1).replace(/''/g, "'");
  }
  // Komentář za hodnotou (`OPEN   # INBOX OPEN …`) se usekne — ve specifikaci ho
  // příklad hlavičky používá. V uvozovkách se `#` nechává (větev výš).
  const hash = v.search(/\s#/);
  return hash >= 0 ? parseScalar(v.slice(0, hash)) : v;
}

/**
 * YAML podmnožina → objekt. Vyhodí HeaderError s číslem řádku.
 * @param {string} text  obsah mezi `---` bez oddělovačů
 */
export function parseYamlSubset(text) {
  const lines = text.split(/\r?\n/);
  const root = {};
  // zásobník: { indent, obj } — obj je mapa, do které se zapisují klíče s tímto odsazením
  const stack = [{ indent: -1, obj: root }];
  let pendingKey = null; // { parent, key, indent } — klíč s prázdnou hodnotou čekající na blok

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (/\t/.test(line.match(/^\s*/)[0])) throw new HeaderError(`řádek ${i + 1}: tabulátor v odsazení`);
    const indent = line.match(/^ */)[0].length;
    const body = line.slice(indent);

    if (body.startsWith('- ') || body === '-') {
      // položka blokového seznamu — patří k naposledy otevřenému prázdnému klíči
      if (!pendingKey || indent <= pendingKey.indent) {
        throw new HeaderError(`řádek ${i + 1}: položka seznamu bez klíče`);
      }
      const cur = pendingKey.parent[pendingKey.key];
      if (cur === null) pendingKey.parent[pendingKey.key] = [];
      else if (!Array.isArray(cur)) throw new HeaderError(`řádek ${i + 1}: míchání mapy a seznamu`);
      const val = parseScalar(body.slice(1));
      if (val !== null) pendingKey.parent[pendingKey.key].push(val);
      continue;
    }

    const kv = body.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:(?:\s+(.*))?$/);
    if (!kv) throw new HeaderError(`řádek ${i + 1}: očekáván \`klíč: hodnota\`, je „${body}"`);
    if (indent % 2 !== 0) throw new HeaderError(`řádek ${i + 1}: odsazení musí být násobek 2`);

    // Vnoření pod prázdný klíč: `verify:` a pod ním `  command: …`
    if (pendingKey && indent > pendingKey.indent) {
      const cur = pendingKey.parent[pendingKey.key];
      if (Array.isArray(cur)) throw new HeaderError(`řádek ${i + 1}: míchání seznamu a mapy`);
      if (cur === null) pendingKey.parent[pendingKey.key] = {};
      stack.push({ indent, obj: pendingKey.parent[pendingKey.key] });
    }
    while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
    const top = stack[stack.length - 1];
    if (indent !== top.indent && !(top.indent === -1 && indent === 0)) {
      throw new HeaderError(`řádek ${i + 1}: nečekané odsazení ${indent}`);
    }

    const [, key, rawVal] = kv;
    if (Object.prototype.hasOwnProperty.call(top.obj, key)) {
      throw new HeaderError(`řádek ${i + 1}: klíč \`${key}\` je v hlavičce dvakrát`);
    }
    const val = parseScalar(rawVal ?? '');
    top.obj[key] = val;
    pendingKey = val === null ? { parent: top.obj, key, indent } : null;
  }
  return root;
}

/** Obsah souboru → { header, body, headerText } nebo HeaderError. */
export function splitFinding(content) {
  const m = content.match(FRONTMATTER_RE);
  if (!m) throw new HeaderError('chybí hlavička `---` … `---` na začátku souboru');
  return { header: parseYamlSubset(m[1]), headerText: m[1], body: content.slice(m[0].length) };
}

/** Hodnota pro zápis do hlavičky: řetězce vždy v uvozovkách, pokud nejsou „bezpečné". */
export function formatScalar(v) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.map(formatScalar).join(', ')}]`;
  if (typeof v === 'boolean') return String(v);
  const s = String(v);
  if (/^[A-Za-z0-9_./@+-]+$/.test(s) && !['null', 'true', 'false', '~'].includes(s)) return s;
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
