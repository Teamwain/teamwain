// CH30, R1 (fourth review): only a fixed word with a colon or a dash returns a change; what is not a bare approval is asked about.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { kindOfWords } from '../wish-words.mjs';

const CASES = {
  return: ['Oprav: patička je moc velká', 'OPRAV: díky, jen datum', 'Změň: barvu', 'zmen: barvu', 'Uprav: nadpis', 'Oprav - nadpis', 'Oprav – nadpis', 'Oprav : nadpis', '**Oprav:** nadpis', '**Fix**: title', '# Oprav:\npísmo', '„Oprav:“ písmo', 'Fix: `x`', 'Change: the colour', 'Ändern: Schrift', 'andern: Schrift', 'aendern: Schrift', 'Bitte ändern: Titel', 'bitte andern: Titel', '@claude Oprav: písmo', 'Fix：標題', '> citace\n\nOprav: písmo'],
  nothing: ['Schvaluji, slučte to.', 'Ano, můžete to sloučit', 'Vypadá to skvěle!', 'Funguje to.', 'V pořádku', 'Souhlasím', 'Děkuji moc!', 'Moc se mi to líbí', 'LGTM, merge it', 'Approved, thanks!', 'Yes, please merge', 'Looks great!', 'Ship it', 'Thank you very much', 'Works for me', 'Sieht gut aus', 'Passt', 'Ja, bitte freigeben', 'Vielen Dank!', 'Alles in Ordnung', '👍', '+1', '❤️ 🎉', '', null, '> Oprav: písmo\n\nDíky'],
  doubt: ['Fix confirmed, merge it', 'Oprav už není třeba.', 'Ändern nicht nötig', 'Error handling looks solid', 'Approved with a blue header', 'Schvaluji s modrou hlavičkou', 'Bylo by dobré mít tam hledání', 'Change looks good', 'Change-log looks good', 'Prefix: x', 'Oprava: funguje', 'Oprav patičku', 'Please fix the title', 'Nefunguje ukládání.', 'Neschvaluji.', 'Vypadá to skvěle, ale tlačítko je moc malé', 'Díky, ale chybí tlačítko.', 'The page is empty', 'Bitte ohne Fußzeile', 'Není to dobré', 'Not good', 'Je to dobře?', 'Kde to najdu?', '???', 'Ne', 'Prosím', '👎', '-1', '👍 ❌', 'Oprav:', 'Fix: !', 'Schvaluji. Příště oprav: písmo', 'good '.repeat(13)],
};
for (const [kind, list] of Object.entries(CASES)) test(`${kind}: ${list.length} comments`, () => { for (const x of list) assert.equal(kindOfWords(x), kind, String(x)); });
test('the word the question and the wizard name is one the code takes, in every language', () => {
  const root = new URL('../../../locales/', import.meta.url), word = (lang, file, key) => /["“”„«»‘「] ?([^"“”„«»‘’「」:]+:)/.exec(JSON.parse(readFileSync(new URL(`${lang}/${file}.json`, root), 'utf8'))[key])?.[1];
  for (const lang of readdirSync(root)) { const says = word(lang, 'wizard', 'building.change.elsewhere'); assert.equal(says, { cs: 'Oprav:', de: 'Bitte ändern:' }[lang] ?? 'Fix:', lang); assert.equal(kindOfWords(`${says} x`), 'return', lang); }
  for (const lang of ['cs', 'en', 'de']) assert.equal(word(lang, 'approval', 'personReturn.unsure'), word(lang, 'wizard', 'building.change.elsewhere'), lang);
});
test('a long text is judged quickly', () => { const at = process.cpuUsage().user; for (const x of ['* ', 'good ', 'fix ', '- ']) kindOfWords(x.repeat(30_000)); assert.ok(process.cpuUsage().user - at < 2_000_000); });
