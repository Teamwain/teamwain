// core/intake/xlsx/limits.mjs — every cap of the workbook reader in one place (T73a, #790). The file is untrusted.
// Browser and Node: nothing in core/intake/xlsx may import `node:` or `#core`.
export const LIMITS = Object.freeze({
  fileBytes: 30 * 1024 * 1024,
  entries: 2000,
  entryBytes: 40 * 1024 * 1024, // one unpacked part
  totalBytes: 120 * 1024 * 1024, // declared size of all parts
  xmlDepth: 256,
  xmlTokens: 5_000_000,
  tagChars: 64 * 1024,
  millis: 20_000,
  sheets: 60,
  cells: 300_000, // per sheet
  columns: 60,
  sampleRows: 3,
  tableHead: 60, // rows of an example, table.mjs: the first ones ...
  tableTail: 20, // ... and the last ones
  tableChars: 60_000, // all tables together (two rows of every sheet stay even above it)
  tableRowChars: 2000,
  tableCellChars: 500,
  restChars: 40_000, // the description under the rows of an example (rest.mjs)
  formulaPatterns: 30,
  validations: 30,
  names: 50,
  buttons: 40,
  links: 20,
  columnValues: 3000, // different values of one column remembered to find what several files share
  textChars: 60, // one name / value taken from the file
  formulaChars: 200,
  formatChars: 255, // Excel's own cap of a number format
  cellChars: 4000, // one string kept in memory (shared, inline, defined name)
  sourceChars: 8192, // Excel's own cap of a formula
  modules: 60,
  moduleChars: 200_000,
  pathChars: 256, // storages above a stream of vbaProject.bin
  rawTextChars: 8192 * 10, // sourceChars, each written as the longest entity (`&#x10ffff;`)
  procedures: 60,
  privateChars: 20_000, // the description without names and numbers (private.mjs)
  privateOtherChars: 5_000, // of them at most for ranges, links and macros, the rest is for sheets
  macroChars: 3_000, // of them at most for the text of one macro the person uncovered ...
  macrosChars: 8_500, // ... and of all of them together (never over a half of the description)
  macroLineChars: 1_100, // VBA itself allows 1023
});

/** A refusal of the reader; `code` selects the sentence (texts.mjs `error.<code>`). Never carries content of the file. */
export class IntakeError extends Error {
  constructor(code) {
    super(`intake: ${code}`);
    this.name = 'IntakeError';
    this.code = code;
  }
}

/** A shared deadline: `tick()` throws once the time budget is spent. */
export function deadline(millis, now = Date.now) {
  const end = now() + millis;
  return () => { if (now() > end) throw new IntakeError('timeout'); };
}
