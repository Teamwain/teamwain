// core/approval/wish-words.mjs — CH30, what a comment of a person under a change does. Four reviews showed that no list of words tells a request from an approval, so only a fixed form returns the change: a word the question and the wizard name, with a colon or a dash
// ("Oprav:", "Fix:", "Bitte ändern:"). `nothing` = a short approval or thanks and nothing else in it; `doubt` = everything else: the person is asked (change-next.mjs), nothing is repaired. PURE, no AI; every language at once, whatever the project speaks.

/** Lower case without diacritics; German umlauts written out. */
const plain = (s) => s.toLowerCase().normalize('NFC').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').normalize('NFD').replace(/\p{M}/gu, '');
/** A dash needs a space behind it ("change-log" is one word). Without anything behind the word there is nothing to repair. */
const RETURNS = /^(?:@(?:claude|teamwain)\s+)?[^\p{L}\p{N}@]*(?:oprav|zmen|uprav|fix|change|(?:bitte )?ae?ndern)[*_]*\s*(?:[:：]|[-–—](?=\s))[^\p{L}\p{N}]*[\p{L}\p{N}]/u;
const setOf = (s) => new Set(s.split(' '));
const YES = setOf('ano jo yes yep ja ok okay schvaluji schvaluju schvaleno souhlasim sluc slucte sloucit super skvele skvely skvela vyborne parada paradni perfektni dobre dobry dobra hezke krasne libi poradku funguje diky dik dekuji dekuju '
  + 'approved approve merge ship lgtm good great nice fine perfect awesome excellent love agree works thanks thank freigegeben freigeben genehmigt genehmige einverstanden gut toll klasse prima perfekt passt stimmt funktioniert gefaellt ordnung danke dank');
/** Words that add nothing to an approval. Any other word may be a wish, so it is asked about. */
const AND = setOf('a v to je se mi moc za vse vsechno tak prosim muzete muzes opravdu vypada it is this that i you me all so very much lot really for and please can go ahead looks das ist es ich mir sieht aus sehr alles vielen schoen schon bitte in und');

/** @returns {'return' | 'nothing' | 'doubt'} A quoted line is not theirs. */
export function kindOfWords(text) {
  const own = plain(String(text ?? '')).split('\n').filter((l) => !l.startsWith('>')).join('\n').trim(), said = own.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (RETURNS.test(own)) return 'return';
  if (/[?？👎❌]/u.test(own)) return 'doubt';
  if (!said.length || /^\+\s*1$/.test(own)) return 'nothing';
  return said.length <= 12 && said.some((w) => YES.has(w)) && said.every((w) => YES.has(w) || AND.has(w)) ? 'nothing' : 'doubt';
}
