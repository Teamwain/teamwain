// core/intake/batch/limits.mjs — the caps for many files at once (T100e, #1120), all in one place; the caps of one table are in ../xlsx/limits.mjs. The page for files says `files` and `bytes` to the person.
export const BATCH = Object.freeze({
  files: 60,
  bytes: 60 * 1024 * 1024, // all files together
  docChars: 200_000, // the text kept of one document
  docLines: 4000,
  lineChars: 400,
  pages: 200, // of one PDF
  millis: 20_000, // for one PDF, as for a table
  oneChars: 17_000, // the description of a single file ...
  allChars: 40_000, // ... and of all files together (GitHub takes 65 536 characters in one text)
  links: 10,
  similar: 0.6, // this much of two documents has to be the same for one to stand for the other
  similarTable: 0.8,
  differs: 12, // lines about what is different in such files
  differValues: 5,
  unlikeShare: 0.4, // of the free room at most for whole lines that only some of such files have
  linkPlaces: 3, // places of one value looked at in one file: a number on every line would be compared with every line of the other file
});
