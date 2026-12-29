// Fills in a template of the company (T103d, #1203): `{{customer}}` in a Word, PowerPoint, Excel, DXF, HTML or text file becomes a value. The file stays as its author drew it. Values are only text: nothing in them becomes a formula, a tag or a macro.
import { openZip } from '../../../../../core/intake/xlsx/zip.mjs';
import { writeZip } from './zip-write.mjs';

const BLANK = /\{\{\s*([\p{L}\p{N}_ .-]{1,60}?)\s*\}\}/gu;
export const KINDS = Object.freeze({
  drawing: ['dxf', 'svg', 'pdf'], slides: ['pptx', 'potx', 'pdf'], document: ['docx', 'dotx', 'pdf'], table: ['xlsx', 'xltx', 'csv'], email: ['html', 'txt'],
  rules: ['txt', 'md', 'csv', 'pdf', 'docx', 'xlsx'], example: ['pdf', 'docx', 'xlsx', 'pptx', 'dxf', 'png', 'jpg', 'txt', 'md', 'csv'], text: ['txt', 'md', 'pdf', 'docx'],
});
const OFFICE = { docx: /^word\/(?:document|header\d*|footer\d*|footnotes)\.xml$/, dotx: /^word\/(?:document|header\d*|footer\d*|footnotes)\.xml$/, pptx: /^ppt\/(?:slides|slideLayouts|slideMasters|notesSlides)\/[^/]+\.xml$/, potx: /^ppt\/(?:slides|slideLayouts|slideMasters)\/[^/]+\.xml$/, xlsx: /^xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml$/, xltx: /^xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml$/ };
const PLAIN = ['dxf', 'svg', 'html', 'txt', 'csv', 'md'];
export const typeOf = (file) => /\.([a-z0-9]{1,5})$/i.exec(file)?.[1].toLowerCase() ?? '';
export const MIME = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', dotx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', potx: 'application/vnd.openxmlformats-officedocument.presentationml.template', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xltx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg' };

const ENTITY = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }, BACK = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const toXml = (s) => String(s).replace(/[&<>"']/g, (c) => ENTITY[c]).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const fromXml = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, n) => BACK[n]);

/** One paragraph holds its text in pieces (`w:t`, `a:t`, `t`), and an editor may cut a blank in two. The value goes into the piece where the blank starts, the rest of the blank disappears. */
function fillParagraph(xml, give) {
  const pieces = [...xml.matchAll(/(<(?:w:|a:)?t(?: [^>]*)?>)([^<]*)(<\/(?:w:|a:)?t>)/g)];
  if (!pieces.length) return xml;
  const texts = pieces.map((p) => fromXml(p[2])), whole = texts.join('');
  const hits = [...whole.matchAll(BLANK)];
  if (!hits.length) return xml;
  const starts = []; let sum = 0; for (const t of texts) { starts.push(sum); sum += t.length; }
  const out = [...texts], values = hits.map((h) => give(h[1])); // asked in the order of the text, written from its end
  for (const [n, hit] of [...hits.entries()].reverse()) {
    const [from, to] = [hit.index, hit.index + hit[0].length], first = starts.findLastIndex((s) => s <= from);
    for (let i = texts.length - 1; i >= first; i -= 1) {
      const [a, b] = [Math.max(from, starts[i]) - starts[i], Math.min(to, starts[i] + texts[i].length) - starts[i]];
      if (b > a || i === first) out[i] = out[i].slice(0, a) + (i === first ? values[n] : '') + out[i].slice(Math.max(a, b));
    }
  }
  let made = '', at = 0;
  pieces.forEach((p, i) => { const open = /^<w:t>$/.test(p[1]) && /^\s|\s$/.test(out[i]) ? '<w:t xml:space="preserve">' : p[1]; made += `${xml.slice(at, p.index)}${open}${toXml(out[i])}${p[3]}`; at = p.index + p[0].length; });
  return made + xml.slice(at);
}
const PARAGRAPH = /<(w:p|a:p|si|is)(?: [^>]*)?>[^]*?<\/\1>/g;
const text = new TextDecoder(), bytesOf = (s) => new TextEncoder().encode(s);
/** An older drawing is not in UTF-8: then each byte stays as it is, and new letters are written as `\U+017D`, which every DXF reader knows. */
function readPlain(bytes) {
  try { return { s: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), back: bytesOf }; } catch { /* byte by byte */ }
  let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { s, back: (t) => Uint8Array.from(t, (c) => c.charCodeAt(0)) };
}
const inDrawing = (v) => String(v).replace(/[\r\n]+/g, ' ').replace(/[^\u0020-\u007E]/g, (c) => `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);

/** The places to fill in, in the order of the file. */
export async function blanksOf(bytes, type) {
  const found = new Set();
  await fill(bytes, type, null, (name) => { found.add(name); return ''; });
  return [...found];
}

/** @param {Record<string, unknown>} values @returns {Promise<Uint8Array>} a file; a blank without a value stops, it is never left in the output */
export async function fill(bytes, type, values, ask) {
  const missing = new Set();
  const give = ask ?? ((name) => { const v = Object.hasOwn(values, name) ? values[name] : undefined; if (v === undefined || v === null) { missing.add(name); return ''; } return String(v); });
  let out = bytes;
  if (Object.hasOwn(OFFICE, type)) {
    const zip = openZip(bytes), parts = [];
    for (const name of zip.names.filter((x) => !x.endsWith('/'))) {
      const data = await zip.read(name);
      parts.push([name, OFFICE[type].test(name) ? bytesOf(text.decode(data).replace(PARAGRAPH, (p) => fillParagraph(p, give))) : data]);
    }
    if (!ask) out = await writeZip(parts);
  } else if (PLAIN.includes(type)) {
    const safe = { svg: toXml, html: toXml, csv: (v) => { const s = String(v); const t = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:[.,]\d+)?$/.test(s) ? `'${s}` : s; return /[",;\t\r\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; }, dxf: inDrawing }[type] ?? String, { s, back } = readPlain(bytes);
    out = back(s.replace(BLANK, (_, name) => safe(give(name))));
  }
  if (missing.size) throw Object.assign(new Error('missing'), { name: 'MissingValues', missing: [...missing] });
  return out;
}

const START = { docx: 'PK', dotx: 'PK', pptx: 'PK', potx: 'PK', xlsx: 'PK', xltx: 'PK', pdf: '%PDF', png: '\u0089PNG', jpg: '\u00ff\u00d8' };
const OWN = { docx: 'word/', dotx: 'word/', pptx: 'ppt/', potx: 'ppt/', xlsx: 'xl/', xltx: 'xl/' };
/** Why a file may not come in, null = it may: another kind than its name says, or something that can run. */
export function refusal(bytes, file, kind) {
  const type = typeOf(file);
  if (!KINDS[kind]?.includes(type)) return 'type';
  const start = START[type], is = String.fromCharCode(...bytes.subarray(0, 4));
  if (start && !is.startsWith(start)) return 'type';
  if (start === 'PK') {
    let zip;
    try { zip = openZip(bytes); } catch { return 'broken'; }
    if (!zip.names.some((n) => n.startsWith(OWN[type]))) return 'type';
    if (zip.names.some((n) => /vbaProject\.bin$|\/activeX\/|\/embeddings\/.*\.(?:bin|exe)$|macrosheets\//i.test(n))) return 'macro';
  }
  if (!start && bytes.includes(0)) return 'type';
  if (type === 'svg' || type === 'html') { const s = text.decode(bytes); if (/<script|\son[a-z]+\s*=|javascript:|<foreignObject|<iframe|<object|<embed/i.test(s)) return 'macro'; }
  return null;
}
