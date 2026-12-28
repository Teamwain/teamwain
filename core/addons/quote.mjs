// core/addons/quote.mjs - T88r (#1196): a piece of a foreign text for a person to read. Pure.
const QUOTE = 140;
const UNSHOWN = /[\u0000-\u001F\u007F-\u009F\u00AD\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E01EF}]/gu;

/** One line, nothing invisible, short, with the place `at` in the middle. Quotation marks become `'`, so the text cannot end the quotation it stands in. */
export const quoteOf = (text, at = 0) => {
  const from = at > QUOTE / 2 ? Math.min(at - QUOTE / 2, Math.max(0, text.length - QUOTE)) : 0;
  const line = String(text).slice(from, from + 4 * QUOTE).replace(UNSHOWN, ' ').replace(/["“”„‟«»]/g, "'").replace(/\s+/g, ' ').trim();
  return `${from ? '…' : ''}${line.length > QUOTE ? `${line.slice(0, QUOTE - 1)}…` : line}`;
};
