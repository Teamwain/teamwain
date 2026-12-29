// core/intake/batch/docx.mjs — the text of a Word document (.docx) as lines (T100e, #1120). Browser and Node; it uses the defended ZIP and XML readers of the tables: nothing is run, no link is opened.
// The cells of one row of a table are parted by a tab. What Word itself does not show (deleted text, codes of fields, the older copy of a picture with text) is left out.
import { IntakeError, LIMITS, deadline } from '../xlsx/limits.mjs';
import { openZip } from '../xlsx/zip.mjs';
import { parseXml } from '../xlsx/xml.mjs';
import { collector } from './lines.mjs';

const BODY = 'word/document.xml';
const REST = /^word\/(?:header\d*|footer\d*|footnotes|endnotes)\.xml$/;

function readPart(bytes, out, tick) {
  let text = '', cells = null, inText = false, depth = 0, skip = 0;
  const flush = () => { if (depth) return; out.add(text); text = ''; };
  parseXml(bytes, {
    open(name) {
      if (name === 'Fallback') skip++;
      else if (name === 't') inText = true;
      else if (name === 'tab' || name === 'br' || name === 'cr') text += ' ';
      else if (name === 'tr' && depth++ === 0) { cells = []; text = ''; }
    },
    text(value) { if (inText && !skip) text += value; },
    close(name) {
      if (name === 'Fallback') skip--;
      else if (name === 't') inText = false;
      else if (name === 'p') { if (depth) text += ' '; else flush(); }
      else if (name === 'tc' && depth === 1) { cells.push(text); text = ''; }
      else if (name === 'tr' && --depth === 0) { out.add(cells.join('\t')); cells = null; text = ''; }
    },
  }, { tick });
  flush();
}

/** @param {Uint8Array} bytes @returns {Promise<{ lines: string[], pages: number, cut: boolean, unread: string[] }>} `pages` = 0 when the file does not say @throws {IntakeError} */
export async function readDocx(bytes, { limits = LIMITS, now } = {}) {
  const tick = deadline(limits.millis, now), out = collector();
  try {
    const zip = openZip(bytes, { limits, tick });
    if (!zip.has(BODY)) throw new IntakeError('kind');
    readPart(await zip.read(BODY), out, tick);
    for (const name of zip.names.filter((n) => REST.test(n)).slice(0, 20)) readPart(await zip.read(name), out, tick);
    let pages = 0, inPages = false;
    parseXml(await zip.read('docProps/app.xml'), { open(n) { inPages = n === 'Pages'; }, text(v) { if (inPages) pages = Number(v) || 0; }, close() { inPages = false; } }, { tick });
    const unread = [zip.names.some((n) => n.startsWith('word/media/')) && 'images', zip.has('word/comments.xml') && 'comments'].filter(Boolean);
    if (!out.lines.length) throw new IntakeError(unread.includes('images') ? 'scan' : 'noText');
    return { lines: out.lines, pages, cut: out.cut(), unread };
  } catch (e) {
    if (e instanceof IntakeError && e.code === 'encrypted') throw new IntakeError('password');
    throw e instanceof IntakeError ? e : new IntakeError('broken');
  }
}
