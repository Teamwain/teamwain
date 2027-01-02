// core/intake/batch/spread.mjs — what is hidden in one place is hidden in all of them (T100e, #1120): every place where a known value stands again, written with other capitals, accents or spaces. Browser and Node.
import { knownHeader } from '../xlsx/cells.mjs';
import { plain } from '../xlsx/raw.mjs';
import { commonWord, labelKind } from './vocabulary.mjs';

const TOKEN = /[\p{L}\p{M}\p{N}]+/gu;
/** Signs between two words of one value: "Novák,  Jan". */
const GAP = 3;
/** No spaces between words: such a name is looked for inside a longer run too. */
const NO_SPACES = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー\s]{2,}$/u;
const wordsOf = (text) => text.match(TOKEN) ?? [];

/**
 * Does the value say who somebody is also where it stands alone? Not when it is made only of ordinary words ("Podpis: datum"), and not a short number: "5" behind "Zákazník:" would hide every 5 pieces.
 */
export function spreads(kind, value) {
  const words = wordsOf(value);
  if (kind === 'email' || kind === 'link') return words.length > 0;
  if (kind === 'phone' || kind === 'id' || kind === 'account') return value.replace(/\D/g, '').length > 4;
  return /\p{L}{2}/u.test(value) && !words.every((w) => /^\p{N}+$/u.test(w) || w.length < 2 || commonWord(w) || knownHeader(w) || labelKind(w));
}

/** @param {Iterable<string>} values @returns {(text: string) => Array<{ from: number, to: number, value: string }>} the places of the values in a text, whole words only, the longest value first */
export function finder(values) {
  const byFirst = new Map(), inside = [], seen = new Map();
  const low = (w) => { let p = seen.get(w); if (p === undefined) seen.set(w, p = plain(w)); return p; };
  for (const value of values) {
    if (NO_SPACES.test(value)) inside.push(value);
    const words = wordsOf(value).map(low);
    if (!words.length) continue;
    if (!byFirst.has(words[0])) byFirst.set(words[0], { lengths: [], values: new Map() });
    const { lengths, values: known } = byFirst.get(words[0]), key = words.join(' ');
    if (!lengths.includes(words.length)) lengths.push(words.length);
    if (!known.has(key)) known.set(key, value);
  }
  for (const { lengths } of byFirst.values()) lengths.sort((a, b) => b - a);
  if (!byFirst.size) return () => [];
  return (text) => {
    const found = [], tokens = [...text.matchAll(TOKEN)].map((m) => ({ word: low(m[0]), from: m.index, to: m.index + m[0].length }));
    for (let i = 0; i < tokens.length; i++) {
      const start = byFirst.get(tokens[i].word); // looked up by the whole run of words: a thousand people may share a first name
      if (!start) continue;
      let near = 1;
      while (near < start.lengths[0] && i + near < tokens.length && tokens[i + near].from - tokens[i + near - 1].to <= GAP) near++;
      const run = tokens.slice(i, i + near).map((t) => t.word), length = start.lengths.find((n) => n <= near && start.values.has(run.slice(0, n).join(' ')));
      if (!length) continue;
      found.push({ from: tokens[i].from, to: tokens[i + length - 1].to, value: start.values.get(run.slice(0, length).join(' ')) });
      i += length - 1;
    }
    for (const value of inside) for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + value.length)) if (!found.some((f) => at < f.to && at + value.length > f.from)) found.push({ from: at, to: at + value.length, value });
    return found.sort((a, b) => a.from - b.from);
  };
}

/** The pieces of one cell (findPeople) with every other place of the known values hidden too; `as` = the value the place stands for. `kindOf(value)` = its kind. */
export function cover(pieces, find, kindOf) {
  const cell = pieces.map((p) => (typeof p === 'string' ? p : p.value)).join('');
  let spans = [], at = 0;
  for (const p of pieces) { const from = at; at += (typeof p === 'string' ? p : p.value).length; if (typeof p !== 'string') spans.push({ from, to: at, piece: p }); }
  const hits = find(cell).filter((h) => !spans.some((s) => s.from <= h.from && s.to >= h.to));
  if (!hits.length) return pieces;
  for (const h of hits) { // what is hidden only partly by the value keeps its rest hidden
    spans = spans.flatMap((s) => (s.to <= h.from || s.from >= h.to ? [s] : [[s.from, h.from], [h.to, s.to]].filter(([a, b]) => b > a && /[\p{L}\p{N}]/u.test(cell.slice(a, b))).map(([a, b]) => ({ from: a, to: b, piece: { kind: s.piece.kind, value: cell.slice(a, b) } }))));
    spans.push({ from: h.from, to: h.to, piece: { kind: kindOf(h.value), value: cell.slice(h.from, h.to), as: h.value } });
  }
  const out = [];
  at = 0;
  for (const s of spans.sort((a, b) => a.from - b.from)) {
    if (s.from > at) out.push(cell.slice(at, s.from));
    out.push(s.piece);
    at = s.to;
  }
  if (at < cell.length) out.push(cell.slice(at));
  return out;
}
