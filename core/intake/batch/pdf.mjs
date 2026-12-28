// core/intake/batch/pdf.mjs — the text of a PDF as lines (T100e, #1120). `lib` = pdf.js of Mozilla (Apache-2.0, pinned, wizard/vendor/pdf), given by the caller: it is large and only a PDF needs it.
// Only the text is asked for: nothing is drawn, no script of the file is run, no font or link is fetched. Pages without any text are most likely scanned: they are counted and said, never left out in silence.
import { IntakeError, deadline } from '../xlsx/limits.mjs';
import { collector } from './lines.mjs';
import { BATCH } from './limits.mjs';

const OPTIONS = { verbosity: 0, disableFontFace: true, useSystemFonts: false, useWorkerFetch: false, useWasm: false, isEvalSupported: false, enableXfa: false, isOffscreenCanvasSupported: false, isImageDecoderSupported: false };
const LOOK_MS = 100;

/** The answer of the library, or an error once the time is up or the person has taken the file away: a damaged file may never answer. */
function within(work, tick) {
  let timer;
  const stop = new Promise((_, no) => { timer = setInterval(() => { try { tick(); } catch (e) { no(e); } }, LOOK_MS); });
  return Promise.race([work, stop]).finally(() => clearInterval(timer));
}

/** Pieces of text -> lines: the same height on the page is one line, a gap wider than a letter or two parts two cells. */
function linesOf(items) {
  const rows = [];
  for (const { str, transform, width, height } of items) {
    if (!str || !str.trim()) continue;
    const [x, y] = [transform[4], transform[5]], size = height || Math.abs(transform[3]) || 10;
    const row = rows.findLast((r) => Math.abs(r.y - y) < Math.min(r.size, size) * 0.5);
    if (row) row.items.push({ x, end: x + width, str, size }); else rows.push({ y, size, items: [{ x, end: x + width, str, size }] });
  }
  return rows.sort((a, b) => b.y - a.y).map(({ items: list }) => {
    let line = '', end = null;
    for (const i of list.sort((a, b) => a.x - b.x)) {
      const gap = end === null ? 0 : i.x - end;
      line += (gap > i.size * 1.2 ? '\t' : gap > i.size * 0.12 && !/\s$/.test(line) ? ' ' : '') + i.str;
      end = i.end;
    }
    return line;
  });
}

/** What a person filled into a form is no text of the page: each value as a piece of text in its place, so it stands on the line of its label. What the PDF itself hides is left out. */
function filledIn(annotations) {
  return annotations.filter((a) => a.subtype === 'Widget' && !a.hidden && !a.noView && !a.password).flatMap((a) => {
    const value = a.checkBox ? (a.fieldValue && a.fieldValue !== 'Off' && a.fieldValue === (a.exportValue ?? a.fieldValue) ? '☒' : '')
      : a.radioButton ? (a.fieldValue && a.fieldValue === a.buttonValue ? '☒' : '') : a.pushButton ? '' : [a.fieldValue ?? ''].flat().join(', ');
    const lines = typeof value === 'string' ? value.split(/\r\n|\r|\n/).filter((l) => l.trim()) : [], [x1, y1, x2, y2] = a.rect, high = (y2 - y1) / Math.max(1, lines.length), size = Math.min(high, 12);
    return lines.map((str, n) => ({ str, width: x2 - x1, height: size, transform: [size, 0, 0, size, x1, y2 - high * (n + 0.5) - size * 0.3] }));
  });
}

/** @param {Uint8Array} bytes @returns {Promise<{ lines: string[], pages: number, blank: number, cut: boolean }>} `blank` = pages without text @throws {IntakeError} */
export async function pdfLines(bytes, lib, { millis = BATCH.millis, now } = {}) {
  if (!lib) throw new IntakeError('pdfLib');
  const tick = deadline(millis, now), out = collector();
  let task = null;
  try {
    task = lib.getDocument({ ...OPTIONS, data: bytes.slice() });
    const doc = await within(task.promise, tick);
    let blank = 0;
    const read = Math.min(doc.numPages, BATCH.pages);
    for (let n = 1; n <= read && !out.cut(); n++) {
      const page = await within(doc.getPage(n), tick);
      const lines = linesOf([...(await within(page.getTextContent(), tick)).items, ...filledIn(await within(page.getAnnotations(), tick))]);
      if (lines.join('').replace(/\s/g, '').length < 3) blank++;
      lines.forEach(out.add);
      page.cleanup();
    }
    if (blank === read) throw new IntakeError('scan');
    return { lines: out.lines, pages: doc.numPages, blank, cut: out.cut() || read < doc.numPages };
  } catch (e) {
    if (e instanceof IntakeError) throw e;
    throw new IntakeError(e?.name === 'PasswordException' ? 'password' : 'broken');
  } finally { task?.destroy().catch(() => {}); }
}
