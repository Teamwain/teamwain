// core/intake/batch/read.mjs — one file of any kind we know -> what is described of it (T100e, #1120). The content decides, not the name; what we cannot read is refused with a sentence of its own, never left out in silence.
import { decode, looksLikeTable, readCsv } from '../csv.mjs';
import { isCfb } from '../xlsx/cfb.mjs';
import { readExcel } from '../xlsx/index.mjs';
import { IntakeError, LIMITS } from '../xlsx/limits.mjs';
import { openZip } from '../xlsx/zip.mjs';
import { redactSecrets } from '../../redact/index.mjs';
import { readDocx } from './docx.mjs';
import { collector } from './lines.mjs';
import { pdfLines } from './pdf.mjs';

const starts = (bytes, ...codes) => codes.every((c, i) => bytes[i] === c);
const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));
function isImage(name, b) {
  return starts(b, 0xff, 0xd8, 0xff) || starts(b, 0x89, 0x50, 0x4e, 0x47) || ascii(b, 0, 4) === 'GIF8' || starts(b, 0x49, 0x49, 0x2a, 0) || starts(b, 0x4d, 0x4d, 0, 0x2a)
    || (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') || /^ftyp(?:hei|hev|mif|avi)/.test(ascii(b, 4, 11)) || (ascii(b, 0, 2) === 'BM' && /\.bmp$/i.test(name));
}

/** What a file is: 'excel' | 'csv' | 'text' | 'word' | 'pdf'. @throws {IntakeError} for one we cannot read */
export function kindOf(name, bytes) {
  if (!bytes.length) throw new IntakeError('empty');
  if (ascii(bytes, 0, 1024).includes('%PDF-')) return 'pdf';
  if (isImage(name, bytes)) throw new IntakeError('image');
  if (starts(bytes, 0x50, 0x4b)) {
    let parts;
    try { parts = openZip(bytes).names; } catch (e) { throw e instanceof IntakeError && e.code === 'encrypted' ? new IntakeError('password') : e; }
    if (parts.includes('word/document.xml')) return 'word';
    if (parts.some((n) => n.startsWith('xl/'))) return 'excel';
    throw new IntakeError('kind');
  }
  if (isCfb(bytes)) { if (/\.docx$/i.test(name)) throw new IntakeError('password'); if (/\.(?:doc|dot)$/i.test(name)) throw new IntakeError('oldDoc'); if (/\.(?:ppt|msg|msi|pps)$/i.test(name)) throw new IntakeError('kind'); return 'excel'; }
  if (/\.xls[xmb]?$/i.test(name)) return 'excel';
  if (/\.(?:csv|tsv)$/i.test(name)) return 'csv';
  if (ascii(bytes, 0, 5) === '{\\rtf') throw new IntakeError('kind');
  const text = decode(bytes);
  if (text.includes('\0')) throw new IntakeError('kind');
  return looksLikeTable(text) ? 'csv' : 'text';
}

/**
 * @param {{ name: string, bytes: Uint8Array }} file @param {{ pdf?: object, now?: () => number }} [o] `pdf` = the library, `now` may throw to stop the reading
 * @returns {Promise<{ name: string, kind: string, book?: object, lines?: string[], pages?: number, blank?: number, cut?: boolean, unread?: string[] }>} `book` for a table, `lines` for a document
 */
export async function readFile({ name, bytes }, { pdf, now } = {}) {
  if (bytes.length > LIMITS.fileBytes) throw new IntakeError('tooBig');
  const kind = kindOf(name, bytes), table = { keepValues: true, redact: redactSecrets, now };
  if (kind === 'excel') return { name, kind, book: await readExcel(bytes, table) };
  if (kind === 'csv') return { name, kind, book: await readCsv(bytes, table) };
  if (kind === 'word') return { name, kind, ...await readDocx(bytes, { now }) };
  if (kind === 'pdf') return { name, kind, ...await pdfLines(bytes, pdf, { now }) };
  const out = collector();
  for (const line of decode(bytes).split(/\r\n|\n|\r/)) out.add(line);
  if (!out.lines.length) throw new IntakeError('noText');
  return { name, kind, lines: out.lines, cut: out.cut() };
}
