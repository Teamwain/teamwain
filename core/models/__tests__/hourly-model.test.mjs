// T81c (#764): the hourly routine of every language asks the pinned library, changes only the model of its own task and otherwise says one sentence; the wish of the person is in the prompt of the task.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { initIn, tmp, read } from '#core/init/__tests__/helpers.mjs';

const ROOT = join(import.meta.dirname, '../../..');
const WORDS = {
  cs: { only: 'jen její model', once: 'Zkus to jednou.', goesOn: 'běh pokračuje', exception: 'Vypsat a načíst je smíš jen k nalezení a ověření **této** úlohy, změnit jen její model.', noGuess: 'nehádej', tell: '`tell <nové id> <název>` → úlohu neměň', first: '**nejdřív** napiš', unwritten: 'Komentář se nezapsal → úlohu neměň.', wish: 'Až Teamwain oznámí novější Sonnet, přepni na něj tuhle úlohu sám.' },
  en: { only: 'only its model', once: 'Try it once.', goesOn: 'the run goes on', exception: 'You may list and load them only to find and check **this** task, and change only its model.', noGuess: 'do not guess', tell: '`tell <new id> <name>` → do not change the task', first: '**first** write', unwritten: 'The comment was not written → do not change the task.', wish: 'When Teamwain announces a newer Sonnet, switch this task to it yourself.' },
  de: { only: 'nur ihr Modell', once: 'Versuche es einmal.', goesOn: 'der Lauf geht weiter', exception: 'Auflisten und laden darfst du sie nur, um **diese** Aufgabe zu finden und zu prüfen, ändern nur ihr Modell.', noGuess: 'rate nicht', tell: '`tell <neue id> <Name>` → ändere die Aufgabe nicht', first: '**zuerst** den Kommentar', unwritten: 'Der Kommentar wurde nicht geschrieben → ändere die Aufgabe nicht.', wish: 'Wenn Teamwain ein neueres Sonnet meldet, stelle diese Aufgabe selbst darauf um.' },
};
/** Words a person outside IT must not meet in the two sentences. */
const TECHNICAL = /token|commit|workflow|repo(?!>)|issue|claude-|modell?(?!\p{L})/iu;

describe('hourly routine: a new version of the model (T81c)', () => {
  test('every language has its words', () => assert.deepEqual(Object.keys(WORDS).sort(), [...LANGUAGES].sort()));
  for (const [lang, w] of Object.entries(WORDS)) {
    test(`${lang}: the command, only its own model, once, never an error, two plain sentences`, () => {
      const d = tmp();
      assert.equal(initIn(d, '--language', lang).code, 0);
      const text = read(d, '.claude/routines/hodinova.md');
      const point = text.match(/\n6\. \*\*[^\n]*(?:AI|KI)[\s\S]*?(?=\n## )/)[0];
      assert.match(point, /node \S+\/bin\/teamwain\.mjs routines --model-check 'ID' --told /);
      for (const part of [w.only, w.once, w.goesOn, w.noGuess, w.tell, w.first, w.unwritten, '`none`', '`change <']) assert.ok(point.includes(part), part);
      assert.ok(text.slice(0, text.indexOf('\n2. **')).includes(w.exception), 'the exception from "never connectors" names only this');
      const order = [w.first, '<!-- teamwain-model v1 <', w.unwritten, w.once].map((s) => point.indexOf(s, point.indexOf(w.first)));
      assert.deepEqual(order, [...order].sort((a, b) => a - b), 'the mark is written before the change is tried');
      const notes = [...point.matchAll(/<!-- teamwain-model v1 [^>]+> -->\n +([^\n]+)\n/g)].map((m) => m[1]);
      assert.equal(notes.length, 2);
      for (const n of notes) assert.doesNotMatch(n.replace('https://claude.ai/code/routines', ''), TECHNICAL, n);
      assert.ok(notes[1].includes('https://claude.ai/code/routines') && !notes[0].includes('https://'));
    });
    test(`${lang}: the wish stands inside the prompt of the task, after the ban on connectors`, () => {
      const message = JSON.parse(readFileSync(join(ROOT, `locales/${lang}/wizard.json`), 'utf8'))['ai.claude.message'];
      const prompt = message.match(/(?:„|")([^„"“]*hodinova\.md[^"“]*)["“]/)[1];
      assert.ok(prompt.endsWith(w.wish), prompt);
    });
  }
});
