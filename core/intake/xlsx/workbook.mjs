// core/intake/xlsx/workbook.mjs — the package around the sheets: sheet list, shared strings, styles, names, buttons, links (T73a).
import { IntakeError, LIMITS } from './limits.mjs';
import { parseXml } from './xml.mjs';
import { formatKind, hideStrings } from './cells.mjs';
import { firstRow, readSheet } from './sheet.mjs';

/** Relationship target -> part name inside the package. */
function resolvePart(base, target) {
  const parts = target.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const p of target.split('/')) {
    if (p === '..') parts.pop();
    else if (p && p !== '.') parts.push(p);
  }
  return parts.join('/');
}

async function relations(zip, part, opt) {
  const at = part.lastIndexOf('/');
  const out = new Map();
  parseXml(await zip.read(`${part.slice(0, at)}/_rels/${part.slice(at + 1)}.rels`), {
    open(name, a) {
      if (name !== 'Relationship' || !a.Target) return;
      const external = a.TargetMode === 'External';
      out.set(a.Id, { type: String(a.Type).split('/').pop(), external, target: external ? a.Target : resolvePart(part, a.Target) });
    },
  }, opt);
  return out;
}

async function sharedStrings(zip, opt) {
  const out = [];
  let text = null, inT = false, phonetic = false;
  parseXml(await zip.read('xl/sharedStrings.xml'), {
    open(n) { if (n === 'si') text = ''; else if (n === 'rPh') phonetic = true; else if (n === 't') inT = true; },
    text(s) { if (inT && !phonetic && text !== null && text.length < LIMITS.cellChars) text = (text + s).slice(0, LIMITS.cellChars); },
    close(n) { if (n === 'si') { opt.seen?.add(text); if (out.length % 1024 === 0) opt.tick?.(); out.push(text); text = null; } else if (n === 'rPh') phonetic = false; else if (n === 't') inT = false; },
  }, opt);
  return out;
}

async function readStyles(zip, opt) {
  const codes = new Map(), known = new Map(), fonts = [], kinds = [], bold = [];
  let section = '';
  parseXml(await zip.read('xl/styles.xml'), {
    open(n, a) {
      if (n === 'numFmt') codes.set(Number(a.numFmtId), String(a.formatCode ?? '').slice(0, LIMITS.formatChars));
      else if (n === 'fonts' || n === 'cellXfs') section = n;
      else if (section === 'fonts' && n === 'font') fonts.push(false);
      else if (section === 'fonts' && n === 'b') fonts[fonts.length - 1] = true;
      else if (section === 'cellXfs' && n === 'xf') {
        const id = Number(a.numFmtId ?? 0);
        if (!known.has(id)) known.set(id, formatKind(id, codes.get(id)));
        kinds.push(known.get(id));
        bold.push(Boolean(fonts[Number(a.fontId ?? 0)]));
      }
    },
    close(n) { if (n === section) section = ''; },
  }, opt);
  return { kinds, bold };
}

/** A file may point at one part many times: each is read and parsed only once. */
const once = (read, cache = new Map()) => (part) => cache.get(part) ?? cache.set(part, read(part)).get(part);

const macroName = (s) => String(s).replace(/^(\[\d+\]|[^!]*)!/, '');

/**
 * One button per macro on a sheet: Excel saves one button both as VML and as DrawingML. The first label found stays.
 * One over the cap is enough to say that some are missing.
 */
function addButton(found, key, make) {
  const hit = found.get(key);
  if (hit) { if (!hit.label) hit.label = make().label; }
  else if (found.size <= LIMITS.buttons) found.set(key, make());
}

/** Buttons and shapes with an assigned macro in one drawing: old VML form controls and DrawingML shapes. */
async function drawingButtons(zip, { type, target }, { clean, ...opt }) {
  const out = new Map(); // macro -> button
  let macro = '', label = '', inText = false, field = false, inShape = false;
  const more = (all, s) => (all.length < LIMITS.cellChars ? (all + s).slice(0, LIMITS.cellChars) : all);
  const push = () => { if (macro) addButton(out, macroName(macro), () => ({ label: clean(label), macro: clean(macroName(macro)) })); macro = ''; label = ''; };
  parseXml(await zip.read(target), {
    open(n, a) {
      if (n === 'shape' || n === 'sp' || n === 'pic') { inShape = true; macro = String(a.macro ?? '').slice(0, LIMITS.cellChars); label = ''; }
      else if (n === 'textbox' || n === 't') inText = true;
      else if (n === 'FmlaMacro') field = true;
    },
    text(s) { if (field) macro = more(macro, s); else if (inText && inShape) label = more(label, s); },
    close(n) {
      if (n === 'textbox' || n === 't') inText = false;
      else if (n === 'FmlaMacro') field = false;
      else if (n === 'shape' || n === 'sp' || n === 'pic') { push(); inShape = false; }
    },
  }, { ...opt, lenient: type === 'vmlDrawing' });
  return out;
}

export async function readWorkbook(zip, { includeValues, clean, ...opt }) {
  if (!zip.has('xl/workbook.xml')) throw new IntakeError(zip.has('xl/workbook.bin') ? 'xlsb' : 'notExcel');
  const rels = await relations(zip, 'xl/workbook.xml', opt);
  const list = [], names = [], externals = [];
  let defined = null;
  parseXml(await zip.read('xl/workbook.xml'), {
    open(n, a) {
      if (n === 'sheet') list.push({ name: a.name ?? '', hidden: Boolean(a.state && a.state !== 'visible'), rel: a['r:id'] });
      else if (n === 'externalReference') externals.push(a['r:id']);
      else if (n === 'definedName') defined = { name: a.name ?? '', hidden: a.hidden === '1', ref: '' };
    },
    text(s) { if (defined && defined.ref.length < LIMITS.sourceChars) defined.ref = (defined.ref + s).slice(0, LIMITS.sourceChars); },
    close(n) { if (n === 'definedName' && defined) { names.push(defined); defined = null; } },
  }, opt);
  const shared = await sharedStrings(zip, opt);
  const styles = await readStyles(zip, opt);
  const sheets = [], unread = new Set();
  const drawings = new Map();
  const readTable = once(async (part) => {
    const table = { row: undefined, name: '', ref: '', columns: [] };
    parseXml(await zip.read(part), { open(n, a) {
      if (n === 'table') Object.assign(table, { row: firstRow(a.ref), name: a.displayName ?? a.name ?? '', ref: a.ref ?? '' });
      else if (n === 'tableColumn' && opt.seen && table.columns.length < 1000) table.columns.push(a.name ?? '');
    } }, opt);
    return table;
  });
  const sheetPart = once(async (part) => {
    const sheetRels = await relations(zip, part, opt);
    const found = new Map(), tables = [], seen = new Set();
    for (const r of sheetRels.values()) {
      if (r.type === 'pivotTable') unread.add('pivot');
      if (r.type === 'comments' || r.type === 'threadedComment') unread.add('comments');
      if (r.external || seen.has(r.target)) continue;
      seen.add(r.target);
      if (r.type === 'table') tables.push(await readTable(r.target));
      if ((r.type === 'vmlDrawing' || r.type === 'drawing') && found.size <= LIMITS.buttons) {
        if (!drawings.has(r.target)) drawings.set(r.target, await drawingButtons(zip, r, { clean, ...opt }));
        for (const [key, button] of drawings.get(r.target)) addButton(found, key, () => ({ ...button }));
      }
    }
    return { found: [...found.values()], tables, ...readSheet(await zip.read(part), { shared, styles, includeValues, clean, tableRows: new Set(tables.map((t) => t.row)), ...opt }) };
  });
  let buttonsCut = false;
  const raw = { seen: opt.seen, sheets: [], names: [], files: [] };
  for (const s of list.slice(0, LIMITS.sheets)) {
    const rel = rels.get(s.rel);
    if (rel?.type !== 'worksheet' || !zip.has(rel.target)) { unread.add('otherSheet'); continue; }
    const { found, tables, raw: kept, ...sheet } = await sheetPart(rel.target);
    buttonsCut ||= found.length > LIMITS.buttons;
    raw.sheets.push({ name: s.name, tables, ...kept });
    sheets.push({ name: clean(s.name), hidden: s.hidden, ...sheet, buttons: found.slice(0, LIMITS.buttons) });
  }
  if (list.length > LIMITS.sheets) unread.add('sheets');
  if (buttonsCut) unread.add('buttons');
  for (const [prefix, code] of [['xl/charts/', 'charts'], ['xl/pivotTables/', 'pivot'], ['xl/activeX/', 'activeX'], ['xl/media/', 'images']]) if (zip.names.some((n) => n.startsWith(prefix))) unread.add(code);
  if (sheets.length) unread.add('formatting');

  const links = [];
  const linked = new Set();
  for (const [id, rel] of rels) {
    if (rel.type !== 'externalLink' || linked.has(rel.target) || links.length > LIMITS.links) continue;
    linked.add(rel.target);
    raw.files[externals.length ? externals.indexOf(id) : linked.size - 1] = links.length; // `[1]` in a formula = the first externalReference
    for (const target of (await relations(zip, rel.target, opt)).values()) {
      if (links.length > LIMITS.links) break;
      let path = target.target;
      try { path = decodeURIComponent(path); } catch { /* keep it as written */ }
      // only the file name: a folder path often holds the user name
      links.push(clean(includeValues ? path : path.split(/[/\\]/).pop()));
    }
  }
  if (links.length > LIMITS.links) unread.add('links');
  const visible = names.filter((n) => !n.name.startsWith('_xlnm.') && !n.name.startsWith('_xlfn.'));
  if (visible.length > LIMITS.names) unread.add('names');
  raw.names = visible.slice(0, LIMITS.names).map(({ name, ref }) => ({ name, ref }));
  return {
    ...(opt.seen && { raw }),
    sheets,
    names: visible.slice(0, LIMITS.names).map((n) => ({ name: clean(n.name), ref: clean(includeValues ? n.ref : hideStrings(n.ref), LIMITS.formulaChars, true), hidden: n.hidden })),
    externalLinks: links.slice(0, LIMITS.links),
    connections: zip.has('xl/connections.xml'),
    unread: [...unread],
  };
}
