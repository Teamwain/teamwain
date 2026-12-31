// core/intake/xlsx/index.mjs — `readExcel(bytes)`: .xlsx / .xlsm -> a structured, size-capped description (T73a, #790; help: cli.mjs --help).
// Pure ES module for the browser and Node: the file never has to leave the person's computer. The content is untrusted DATA.
// NOT-WIRED(#634): a library and a command only; the wizard upload is the next task (#790 "no wiring").
import { redactMacro } from '../../redact/index.mjs';
import { IntakeError, LIMITS, deadline } from './limits.mjs';
import { cleaner } from './clean.mjs';
import { openZip } from './zip.mjs';
import { isCfb, openCfb } from './cfb.mjs';
import { readWorkbook } from './workbook.mjs';
import { readVba } from './vba.mjs';
import { analyzeModule } from './macros.mjs';
import { Seen, keepRaw } from './raw.mjs';

export { IntakeError, LIMITS } from './limits.mjs';
export { describeExcel } from './describe.mjs';
export { tableText } from './table.mjs';

export const FORMAT = 'teamwain-excel/1';

/** A file in the old container is either an old .xls or a password-protected .xlsx - both are refused with their own sentence. */
function refuseCfb(bytes) {
  let encrypted = false;
  try { encrypted = openCfb(bytes).has('EncryptedPackage'); } catch { /* an unreadable one is an old file */ }
  throw new IntakeError(encrypted ? 'encrypted' : 'oldXls');
}

/**
 * @param {Uint8Array} bytes
 * @param {{ includeValues?: boolean, keepValues?: boolean, rows?: boolean, redact?: (s: string) => string, limits?: object, now?: () => number }} [o]
 *   `includeValues` = show real cell values, list options, formula texts, link paths and macro source (default: NO, they may be personal data);
 *   `keepValues` = also remember what the cells hold, for private.mjs only; it is never a part of the result (raw.mjs);
 *   `rows` = also the rows themselves as `table` of each sheet (table.mjs; real values, for an example a person gave);
 *   `redact` = covers secrets in every string of the file (Node: core/redact).
 * @throws {IntakeError}
 */
export async function readExcel(bytes, { includeValues = false, keepValues = false, rows = false, redact, limits = LIMITS, now } = {}) {
  if (!(bytes instanceof Uint8Array)) throw new IntakeError('broken');
  if (!bytes.length) throw new IntakeError('empty');
  if (bytes.length > limits.fileBytes) throw new IntakeError('tooBig');
  if (isCfb(bytes)) refuseCfb(bytes);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new IntakeError('notExcel');
  const tick = deadline(limits.millis, now);
  const clean = cleaner(redact, tick);
  try {
    const zip = openZip(bytes, { limits, tick });
    const { raw, ...book } = await readWorkbook(zip, { includeValues, clean, limits, tick, rows, ...(keepValues && { seen: new Seen(bytes.length) }) });
    const macros = { status: 'none', modules: [] };
    const code = []; // the texts of the macros, beside `macros.modules`
    const part = zip.names.find((n) => /(^|\/)vbaProject\.bin$/i.test(n));
    if (part) {
      const vba = readVba(await zip.read(part), { tick });
      macros.status = vba.status;
      for (const m of vba.modules) {
        tick();
        const { empty, does, procedures, texts, cut } = analyzeModule(m.source);
        if (cut) vba.cut = true;
        if (empty) continue;
        code.push(texts);
        const source = includeValues ? { source: redact ? redact(redactMacro(m.source)) : m.source } : {};
        macros.modules.push({ name: clean(m.name), does, procedures: procedures.map((p) => ({ ...p, name: clean(p.name) })), ...source });
      }
      if (vba.failed) book.unread.push('modules');
      if (vba.cut) book.unread.push('macroCut');
    }
    if (zip.names.some((n) => n.startsWith('xl/macrosheets/'))) book.unread.push('macroSheets');
    return keepRaw({ format: FORMAT, valuesIncluded: includeValues, ...book, macros }, raw && { ...raw, code });
  } catch (e) {
    // any surprise of a damaged file is a sentence, never a stack trace with its content
    throw e instanceof IntakeError ? e : new IntakeError('broken');
  }
}
