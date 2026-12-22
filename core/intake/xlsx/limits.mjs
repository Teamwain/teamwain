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
  formulaPatterns: 30,
  validations: 30,
  names: 50,
  buttons: 40,
  links: 20,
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
