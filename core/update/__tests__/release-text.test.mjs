// T265 (#1599): the task about a new version says what really has to be done, in the language of the project; nothing in it promises more than the update does.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { todoSection, userSection } from '../changelog.mjs';
import { MAX_SECTION_CHARS } from '../constants.mjs';
import { updateIssue, updatePrBody } from '../plan.mjs';
import { t } from '#core/i18n/index.mjs';

const root = new URL('../../../', import.meta.url);
const notes = (name) => readFileSync(new URL(`docs/vydani/${name}.md`, root), 'utf8');
const URL_090 = 'https://github.com/teamwain/teamwain/releases/tag/v0.9.0';
const task = (body, lang, o = {}) => updateIssue({ repo: 'acme/demo', branch: 'main', release: { tag: 'v0.9.0', url: URL_090, body }, current: 'v0.7.2', outdated: [{ file: 'help.yml', old: 'v0.7.2', count: 1 }], lang, beginner: true, ...o }).body;
/** What the code of 0.7 and 0.8 takes from a note: the first section for people, whatever its language, cut to 3000 characters. That code is released, only the note can help it. */
const oldSection = (body) => { const m = /^## (?:Pro uživatele|For users)[ \t]*\n([\s\S]*?)(?=^#{1,2} )/m.exec(body); return m[1].trim().slice(0, 3000); };

const BOTH = '# T\n\n## What to do\nRun it.\n\n### Steps\n1. Press.\n\n## For users\nNews.\n\n---\n\n# Česky\n\n## Co udělat\nSpusťte to.\n\n### Kroky\n1. Stiskněte.\n\n## Pro uživatele\nNovinky.\n\n## Připravujeme\nx\n';

describe('the sections of a release note', () => {
  test('the language of the project, else English, else what there is', () => {
    assert.equal(userSection(BOTH, 'cs'), 'Novinky.');
    assert.equal(userSection(BOTH, 'en'), 'News.');
    assert.equal(userSection(BOTH, 'de'), 'News.');
    assert.equal(todoSection(BOTH, 'cs'), 'Spusťte to.\n\n### Kroky\n1. Stiskněte.');
    assert.equal(todoSection(BOTH, 'de', { nested: false }), 'Run it.');
    assert.equal(userSection('## Pro uživatele\nNovinky.\n', 'en'), 'Novinky.');
    assert.equal(userSection('## For users\nNews.\n\n## Pro uživatele\n\n## Dál\n', 'cs'), 'News.', 'an empty section is none');
    for (const lang of ['toString', '__proto__', undefined]) assert.equal(userSection(BOTH, lang), 'News.');
  });
  test('"what to do" is data and is cut like the other one; a note without it adds no heading', () => {
    const text = todoSection(`## Co udělat\n<b>x</b> @jana\n${'řádek\n'.repeat(1000)}`, 'cs');
    assert.ok(text.startsWith('&lt;b>x&lt;/b> @\u200bjana') && text.endsWith('…') && text.length <= MAX_SECTION_CHARS + 5);
    assert.doesNotMatch(task('## Pro uživatele\nNovinky.\n', 'cs'), /### Co udělat/);
  });
  test('the notes of older releases still give their text', () => {
    for (const v of ['v0.4.0', 'v0.5.0', 'v0.7.0', 'v0.7.1', 'v0.7.2', 'v0.8.0']) {
      assert.ok(userSection(notes(v), 'cs').length > 50, v);
      assert.equal(userSection(notes(v), 'en'), userSection(notes(v), 'cs'), `${v} has one language`);
    }
  });
});

describe('the task about 0.9.0', () => {
  const body = notes('v0.9.0');
  test('a project on 0.7.2 whose own old code writes the task: the stopped project and the way to the rest stand first', () => {
    const [stopped, rest] = oldSection(body).split('\n');
    assert.match(stopped, /project from 0\.7 stop.*without it the building never starts/);
    assert.match(rest, /moves only the version numbers.*updates everything/);
    assert.ok(rest.includes(`[What to do](${URL_090})`));
  });
  test('the new code: the instruction and the sentence about the stopped project, in the language of the project', () => {
    const cs = task(body, 'cs');
    assert.match(cs, /### Co udělat\n[\s\S]*sync`[\s\S]*po schválení plánu zastavil[\s\S]*TEAMWAIN_UPDATE_TOKEN[\s\S]*### Co je nového\n\n- \*\*Zastavil se váš projekt z verze 0\.7/);
    assert.doesNotMatch(cs, /For users|You approve/);
    assert.match(task(body, 'en'), /### What to do\n[\s\S]*it never started building[\s\S]*### What's new\n\n- \*\*Did your project from 0\.7 stop/);
    assert.match(task(body, 'de'), /### Was zu tun ist\n[\s\S]*it never started building/);
  });
  test('the task about the rest has its own steps with links: the steps of the note are not there twice', () => {
    const rest = task(body, 'cs', { rest: true });
    assert.match(rest, /po schválení plánu zastavil/);
    assert.doesNotMatch(rest, /### Aktualizace bez terminálu/);
    assert.equal(rest.split('Workflows na').length, 2);
  });
  test('the pull request speaks the language of the project too, without the steps that lead to it', () => {
    const pr = updatePrBody({ release: { tag: 'v0.9.0', body }, lang: 'cs' });
    assert.match(pr, /Hotovou část schválíte/); assert.doesNotMatch(pr, /### Co udělat/);
  });
  test('the English file is the English part of the published one', { skip: !existsSync(new URL('docs/vydani/en/v0.9.0.md', root)) }, () => {
    for (const f of [userSection, todoSection]) assert.equal(f(notes('en/v0.9.0'), 'en'), f(body, 'en'));
  });
});

test('nothing says that waiting does no harm or that the weekly change brings everything (task and card, all languages)', () => {
  const card = createRequire(import.meta.url)('../../../ui/js/strings-pulpit.js');
  const numbers = { cs: /jen čísla verze/, en: /only the version numbers/, de: /nur die Versionsnummern/ };
  for (const lang of ['cs', 'en', 'de']) {
    const said = ['intro', 'restIntro', 'beginnerSteps', 'beginnerAfter'].map((k) => t(`update.${k}`, {}, lang)).join('\n');
    assert.doesNotMatch(said, /nerozbije|Nothing breaks|nichts kaputt|všechno najednou|everything at once|alles auf einmal|funguje dál|keeps working|läuft weiter/, lang);
    assert.match(t('update.beginnerSteps', {}, lang), numbers[lang]);
    assert.match(card[lang]['update.how'], numbers[lang]);
  }
});
