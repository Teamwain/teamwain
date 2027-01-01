// Test helpers (T100e, #1120): small PDF and Word files made in memory, no binary fixtures. The PDF has a font with a ToUnicode table, so Czech letters work as in a real one.
import { zip } from './build.mjs';

const hex = (n, w = 4) => n.toString(16).padStart(w, '0');
/** @param {Array<Array<string | Array<[number, string]>>>} pages for each page its lines; a line is a text, or [x, text] pieces. An empty page = a scan. `extra` = more objects, `catalog` = more of the catalog, `fields` = [{ x, line, value, name?, more? }] of a filled form on the first page. */
export function pdf(pages, { catalog = '', extra = [], fields = [] } = {}) {
  const letters = [...new Set(pages.flat().flatMap((l) => (typeof l === 'string' ? [...l] : l.flatMap(([, t]) => [...t]))))];
  const code = new Map(letters.map((c, i) => [c, i + 1]));
  const objects = [`<</Type/Catalog/Pages 2 0 R${fields.length ? `/AcroForm<</Fields[${fields.map((_, i) => `${6 + pages.length * 2 + i} 0 R`).join(' ')}]>>` : ''}${catalog}>>`, `<</Type/Pages/Kids[${pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}]/Count ${pages.length}>>`,
    '<</Type/Font/Subtype/Type0/BaseFont/Test/Encoding/Identity-H/DescendantFonts[<</Type/Font/Subtype/CIDFontType2/BaseFont/Test/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor 5 0 R/DW 500>>]/ToUnicode 4 0 R>>'];
  const stream = (s) => `<</Length ${s.length}>>stream\n${s}\nendstream`;
  const chars = letters.map((c) => `<${hex(code.get(c))}> <${[...Array(c.length).keys()].map((i) => hex(c.charCodeAt(i))).join('')}>`);
  const blocks = Array.from({ length: Math.ceil(chars.length / 100) }, (_, i) => chars.slice(i * 100, i * 100 + 100)).map((b) => `${b.length} beginbfchar\n${b.join('\n')}\nendbfchar`);
  objects.push(stream(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /T def /CMapType 2 def 1 begincodespacerange <0000> <ffff> endcodespacerange\n${blocks.join('\n')}\nendcmap end end`));
  objects.push('<</Type/FontDescriptor/FontName/Test/Flags 4/FontBBox[0 0 1000 1000]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>');
  for (const [p, lines] of pages.entries()) {
    const show = (x, y, t) => `1 0 0 1 ${x} ${y} Tm <${[...t].map((c) => hex(code.get(c))).join('')}> Tj`;
    const body = lines.flatMap((l, i) => (typeof l === 'string' ? [[50, l]] : l).map(([x, t]) => show(x, 780 - i * 16, t)));
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]${p ? '' : `/Annots[${fields.map((_, i) => `${6 + pages.length * 2 + i} 0 R`).join(' ')}]`}/Contents ${7 + p * 2} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`, stream(body.length ? `BT /F1 10 Tf ${body.join(' ')} ET` : ''));
  }
  const text = (v) => `<feff${[...v].map((c) => hex(c.charCodeAt(0))).join('')}>`;
  objects.push(...fields.map(({ x, line, value, name = 'pole', more = '' }) => `<</Type/Annot/Subtype/Widget/FT/Tx/F 4/T${text(name)}/V${text(value)}/Rect[${x} ${776 - line * 16} ${x + 200} ${792 - line * 16}]${more}>>`));
  objects.push(...extra);
  let out = '%PDF-1.7\n';
  const at = objects.map((o, i) => { const from = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return from; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const paragraph = (t) => `<w:p><w:r><w:t xml:space="preserve">${xml(t)}</w:t></w:r></w:p>`;
/** @param {Array<string | string[]>} lines a paragraph, or the cells of one row of a table */
export function docx(lines, { parts = {}, pages, raw = '' } = {}) {
  const body = lines.map((l) => (typeof l === 'string' ? paragraph(l) : `<w:tbl><w:tr>${l.map((c) => `<w:tc>${paragraph(c)}</w:tc>`).join('')}</w:tr></w:tbl>`)).join('');
  return zip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': `<w:document><w:body>${body}${raw}</w:body></w:document>`, ...(pages && { 'docProps/app.xml': `<Properties><Pages>${pages}</Pages></Properties>` }), ...parts });
}

/** The made-up set of the task: a table with macros, 5 orders in PDF, a price list and a letter. One order number joins them. All people are made up. */
export const PEOPLE = ['Jana Nováková', 'Nováková', 'Novákové', 'Zelenka', 'Karel Dvořák', 'Dvořák', 'zelenka@', '603 123 45', '855512/1234', '2000145399', 'Dlouhá 12', 'OdmenaNovakova'];
export const order = (i) => pdf([[
  'OBJEDNÁVKA', [[50, 'Číslo zakázky:'], [200, `2026-01${i}`]], [[50, 'Objednatel:'], [200, i % 2 ? 'Truhlárna Zelenka s.r.o.' : 'Karel Dvořák']], [[50, 'Adresa:'], [200, 'Dlouhá 12, 110 00 Praha 1']],
  [[50, 'Telefon:'], [200, `603 123 45${i}`]], [[50, 'E-mail:'], [200, 'jana@zelenka.cz']], [[50, 'Termín dodání:'], [200, `${i + 4}. 1. 2026`]], [[50, 'Materiál'], [200, 'počet kusů'], [350, 'cena za kus']], [[50, 'ocel S235'], [200, `${i * 3}`], [350, `${i * 120} Kč`]],
]]);
