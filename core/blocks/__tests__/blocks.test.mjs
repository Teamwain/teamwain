// T89a: the format of the building blocks, the generated index and their delivery by `init` / `sync`.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { cli, initIn, read, tmp, tree } from '../../init/__tests__/helpers.mjs';
import { manifestText, parseManifest, MANIFEST_FILE } from '#core/init/manifest.mjs';
import { CONFIG_PROFILE_IDS } from '#core/profiles/catalog.mjs';
import { BETTER_BOUGHT } from '#core/intake/better-bought.mjs';
import { SENSITIVE_TOPICS } from '#core/intake/sensitive.mjs';
import { BLOCK_LANGUAGES, BLOCK_MAX_LINES, BLOCKS_TARGET, blockFiles, forLanguage, indexText, parseBlock, readBlocks } from '../blocks.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const TEMPLATES = join(ROOT, 'templates');
const blocks = readBlocks(TEMPLATES);
const one = blocks[0].text;
const INSTALLED = blockFiles(TEMPLATES, 'en').map((f) => f.path);
// Blocks added without asking: their `asks` says so and tells what the person gets.
const NO_QUESTION = {
  trash: { cs: /^Bez otázky[^?]*30 dní[^?]*$/, en: /^No question[^?]*30 days[^?]*$/, de: /^Keine Frage[^?]*30 Tage[^?]*$/ },
  consent: { cs: /^Bez otázky[^?]*smyšlenými daty[^?]*$/, en: /^No question[^?]*made-up data[^?]*$/, de: /^Keine Frage[^?]*erfundenen Daten[^?]*$/ },
};

describe('format', () => {
  test('the blocks parse, name their kinds of app and carry a question in every language', () => {
    assert.ok(blocks.length > 0);
    for (const b of blocks) {
      assert.ok(b.profiles.length, b.id); // which block is for which kind of app: blocks-recipes.test.mjs, it names the ones that are not public
      for (const l of BLOCK_LANGUAGES) assert.match(b.asks[l], NO_QUESTION[b.id]?.[l] ?? /\?$/, `${b.id} ${l}`);
    }
  });
  test('a broken header, a missing section and a too long block are errors', () => {
    assert.throws(() => parseBlock('# no header\n'), /missing header/);
    assert.throws(() => parseBlock(one.replace(/^asks\.de: .*\n/m, '')), /missing field "asks.de"/);
    assert.throws(() => parseBlock(one.replace(/^version: .*$/m, 'version: 0')), /bad version/);
    assert.throws(() => parseBlock(one.replace(/^version: .*$/m, '$&\nextra: x')), /unknown or repeated/);
    assert.throws(() => parseBlock(one.replace('## Never', '## Maybe')), /missing section/);
    assert.throws(() => parseBlock(one + 'x\n'.repeat(BLOCK_MAX_LINES)), /at most/);
  });
  test('T89d: a profile outside the catalog is an error, every profile a config may hold is fine', () => {
    const withProfiles = (list) => one.replace(/^profiles: .*$/m, `profiles: ${list}`);
    for (const bad of ['web-pwaa', 'web-pwa, nope', 'web-pwa,', 'unsure']) assert.throws(() => parseBlock(withProfiles(bad)), /unknown profile/, bad);
    assert.deepEqual(parseBlock(withProfiles(CONFIG_PROFILE_IDS.join(', '))).profiles, [...CONFIG_PROFILE_IDS]);
  });
  test('the committed index equals the headers (node core/blocks/build-index.mjs)', () => {
    assert.equal(readFileSync(join(TEMPLATES, 'blocks', 'index.json'), 'utf8'), indexText(blocks));
  });
  test('an installed block keeps only the question of its language', () => {
    for (const l of BLOCK_LANGUAGES) {
      const text = forLanguage(one, l);
      assert.ok(text.includes(`\nasks: ${blocks[0].asks[l]}\n`), l);
      assert.doesNotMatch(text, /^asks\./m);
    }
  });
  test('templates without a blocks folder give no files', () => assert.deepEqual(blockFiles(tmp(), 'en'), []));
});

describe('delivery', () => {
  test('init writes the blocks and the index, for agents without .claude too', async () => {
    for (const extra of [[], ['--agent', 'agents-md']]) {
      const dir = tmp();
      assert.equal((await initIn(dir, '--language', 'en', ...extra)).code, 0);
      for (const p of INSTALLED) assert.ok(tree(dir).includes(p), p);
      const index = JSON.parse(read(dir, `${BLOCKS_TARGET}/index.json`));
      for (const b of index.blocks) assert.ok(existsSync(join(dir, BLOCKS_TARGET, b.file)), b.file);
    }
  });
  test('sync adds the blocks to an older project and leaves its own blocks/ folder alone', async () => {
    const dir = tmp();
    assert.equal((await initIn(dir, '--language', 'cs')).code, 0);
    const m = parseManifest(read(dir, MANIFEST_FILE));
    for (const p of INSTALLED) delete m.files[p];
    writeFileSync(join(dir, MANIFEST_FILE), manifestText(m.ref, m.files, m.own));
    rmSync(join(dir, BLOCKS_TARGET), { recursive: true });
    mkdirSync(join(dir, 'blocks'));
    writeFileSync(join(dir, 'blocks', 'index.json'), 'mine\n');
    assert.equal((await cli('sync', '--dir', dir)).code, 0);
    for (const p of INSTALLED) assert.ok(tree(dir).includes(p), p);
    assert.equal(read(dir, 'blocks/index.json'), 'mine\n');
  });
  test('a block edited by the user, or a file of theirs at the same path, is reported and not overwritten', async () => {
    const dir = tmp();
    const path = `${BLOCKS_TARGET}/photos/BLOCK.md`;
    assert.equal((await initIn(dir, '--language', 'en')).code, 0);
    writeFileSync(join(dir, path), 'my own rules\n');
    const untracked = `${BLOCKS_TARGET}/reminders/BLOCK.md`; // their own file at our path, never written by us
    const m = parseManifest(read(dir, MANIFEST_FILE));
    delete m.files[untracked];
    writeFileSync(join(dir, MANIFEST_FILE), manifestText(m.ref, m.files, m.own));
    writeFileSync(join(dir, untracked), 'theirs\n');
    const res = await cli('sync', '--dir', dir);
    assert.equal(res.code, 1);
    assert.ok(JSON.stringify(res).includes(path));
    assert.equal(read(dir, path), 'my own rules\n');
    assert.ok(JSON.stringify(res).includes(untracked));
    assert.equal(read(dir, untracked), 'theirs\n');
  });
});

describe('the Implementer', () => {
  // The index is optional (older projects) and a block never replaces building freely.
  const PHRASES = { cs: ['(je-li)', 'když žádný nesedí, stav volně'], en: ['(if it exists)', 'if none fits, build freely'], de: ['(falls vorhanden)', 'passt keiner, baue frei'] };
  for (const lang of BLOCK_LANGUAGES) {
    test(`${lang}: reads the index before the work and may build freely`, () => {
      const text = readFileSync(join(TEMPLATES, lang, 'routines', 'implementator.md'), 'utf8');
      const lines = text.split('\n').filter((l) => l.includes(`${BLOCKS_TARGET}/index.json`));
      assert.equal(lines.length, 1);
      for (const phrase of PHRASES[lang]) assert.ok(lines[0].includes(phrase), phrase);
    });
  }
});

describe('T89d: the role Zadavatel', () => {
  // The question of a block belongs before the split: the Implementer may not widen `touches` any more.
  const TEXT = {
    cs: { ask: '## KROK 4a', split: '## KROK 4b', end: '## KROK 5', line: '`Stavební kámen: <id>`', optional: 'chybí-li, pokračuj bez něj', limit: 'stropu 5 otázek', noList: '**nikdy nevypisuj jako seznam**', kind: 'jen kameny pro druh tohoto projektu (`profiles` obsahuje `app.profile`', web: 'jen když je appka web', open: 'Nezodpovězená otázka kamene = nejasný nápad (krok 4a)', files: 'do `touches` soubory, které postup potřebuje', again: 'po odpovědi člověka vyber znovu' },
    en: { ask: '## STEP 4a', split: '## STEP 4b', end: '## STEP 5', line: '`Building block: <id>`', optional: 'if it is missing, go on without it', limit: 'limit of 5 questions', noList: '**Never show the person a list of blocks**', kind: 'only the blocks made for this kind of project (`profiles` holds `app.profile`', web: 'only when the app is a website', open: 'An open question of a block = an unclear idea (step 4a)', files: 'the files its steps need into `touches`', again: 'after the person\'s answer pick again' },
    de: { ask: '## SCHRITT 4a', split: '## SCHRITT 4b', end: '## SCHRITT 5', line: '`Baustein: <id>`', optional: 'fehlt die Datei, mach ohne sie weiter', limit: 'Obergrenze von 5 Fragen', noList: '**Zeige der Person nie eine Liste der Bausteine**', kind: 'nur die Bausteine für diese Art von Projekt (`profiles` enthält `app.profile`', web: 'nur, wenn die App eine Website ist', open: 'Eine offene Frage eines Bausteins = eine unklare Idee (Schritt 4a)', files: 'in `touches` die Dateien, die die Anleitung braucht', again: 'nach der Antwort der Person wähle neu' },
  };
  for (const lang of BLOCK_LANGUAGES) {
    test(`${lang}: reads the index before the split, asks within the limit, shows no list and widens touches`, () => {
      const t = readFileSync(join(TEMPLATES, lang, 'routines', 'zadavatel.md'), 'utf8');
      const w = TEXT[lang];
      const [before, rest] = t.split(w.ask);
      for (const phrase of [`git show origin/{{defaultBranch}}:${BLOCKS_TARGET}/index.json`, '`asks`', w.kind, w.web, w.optional, w.limit, w.open, w.noList]) assert.ok(before.includes(phrase), phrase);
      const line = rest.split(w.split)[1].split(w.end)[0].split('\n').find((l) => l.includes(w.line));
      for (const phrase of [w.files, w.again, `${BLOCKS_TARGET}/<file>`]) assert.ok(line?.includes(phrase), phrase);
    });
  }
});

describe('T89f: the block `consent` asks the right person', () => {
  const text = blocks.find((b) => b.id === 'consent').text;
  test('the operator confirms once, whoever enters only their own data confirms nothing', () => {
    for (const phrase of ['**Who confirms: the operator**', 'One consent of the operator is enough for the whole app', 'enters only their own data (an employee their hours, an applicant their form) confirms nothing', 'Without sign-in it is the person at the app', 'the first operator is the owner of the app, named in the settings of the server', 'never\nthe first one who signs in']) assert.ok(text.includes(phrase), phrase);
    assert.doesNotMatch(text, /nobody there to answer|this very user|does not count for another/);
  });
});

describe('T89f: a sensitive topic in the role Zadavatel', () => {
  const TEXT = {
    cs: { mark: '**Citlivé téma (T89f):**', split: '**Citlivé téma z KROKU 3:**', areas: ['mzdami', 'zdravím', 'docházkou', 'hodnocením lidí', 'výběrem uchazečů'], keep: '**Povahu nápadu neměň:** nezmírňuj ho, neodmítej ani neodkládej, nic z něj nevynechávej', texts: 'verzi, upozornění a větu souhlasu', follows: '(nebo na zadání s ním navazuje přes `depends`)', nobody: 'nechtěj potvrzení od nikoho dalšího', verbatim: '**doslova**', first: 'zadání, po kterém je jde poprvé vložit', empty: 'prázdné zaškrtávátko', fake: 'se smyšlenými daty jde pracovat hned', who: 'potvrdí ho jednou ten, kdo appku provozuje (kdo zadává jen vlastní údaje, nic nepotvrzuje)', key: 'klíč tématu (`payroll`…, nepřekládej ho', always: 'i když `app.profile` chybí nebo appka není web', read: '`cat` souboru `sensitive.mjs` z KROKU 3 (jen přečíst, nespouštět)' },
    en: { mark: '**Sensitive topic (T89f):**', split: '**A sensitive topic from STEP 3:**', areas: ['pay', 'health', 'attendance', 'evaluation of people', 'choosing job applicants'], keep: '**Do not change the nature of the idea:** do not soften, refuse or postpone it, leave nothing out', texts: 'the version, the warning and the consent sentence in it', follows: '(or follows a task with it through `depends`)', nobody: 'ask for no confirmation from anybody else', verbatim: '**word for word**', first: 'the task after which it can be entered for the first time', empty: 'an empty checkbox', fake: 'made-up data works right away', who: 'confirmed once by the one who runs the app (whoever enters only their own data confirms nothing)', key: 'the key of the topic (`payroll`…, do not translate it', always: 'even when `app.profile` is missing or the app is not a website', read: '`cat` of the file `sensitive.mjs` from STEP 3 (only read it, do not run it)' },
    de: { mark: '**Heikles Thema (T89f):**', split: '**Ein heikles Thema aus SCHRITT 3:**', areas: ['Löhnen', 'Gesundheit', 'Arbeitszeiten', 'Bewertung von Menschen', 'Auswahl von Bewerbern'], keep: '**Ändere das Wesen der Idee nicht:** schwäche sie nicht ab, lehne sie nicht ab, verschiebe sie nicht, lass nichts weg', texts: 'Version, Hinweis und Einwilligungssatz aus', follows: '(oder sie folgt über `depends` auf eine Aufgabe damit)', nobody: 'verlange von niemand anderem eine Bestätigung', verbatim: '**wortwörtlich**', first: 'die Aufgabe, nach der man sie erstmals eingeben kann', empty: 'ein leeres Kontrollkästchen', fake: 'mit erfundenen Daten geht es sofort los', who: 'einmal bestätigt von der Person, die die App betreibt (wer nur eigene Daten eingibt, bestätigt nichts)', key: 'den Schlüssel des Themas (`payroll`…, nicht übersetzen', always: 'auch wenn `app.profile` fehlt oder die App keine Website ist', read: '`cat` der Datei `sensitive.mjs` aus SCHRITT 3 (nur lesen, nicht ausführen)' },
  };
  for (const lang of BLOCK_LANGUAGES) {
    test(`${lang}: judges the topic again, takes the texts from one place, warns and changes nothing in the idea`, () => {
      const w = TEXT[lang];
      const [, judge, split] = readFileSync(join(TEMPLATES, lang, 'routines', 'zadavatel.md'), 'utf8').split(new RegExp(`${[w.mark, w.split].map((s) => s.replace(/[*()]/g, '\\$&')).join('|')}`)).map((s) => s.split('\n')[0]);
      for (const phrase of [...w.areas, '`{{teamwainDir}}/core/intake/sensitive.mjs`', '`SENSITIVE_TOPICS`', '`version`, `warning`', w.verbatim, w.keep, w.nobody, w.always, '(`payroll`…)', '`consent`']) assert.ok(judge.includes(phrase), phrase);
      for (const phrase of [w.first, '`consent`', w.empty, w.fake, w.who, w.key, w.texts, w.follows]) assert.ok(split.includes(phrase), phrase);
      const allowed = readFileSync(join(TEMPLATES, lang, 'routines', 'zadavatel.md'), 'utf8').split('\n').find((l) => l.startsWith('8. '));
      assert.ok(allowed.includes(w.read), 'rule 8 allows reading the file with the texts');
      assert.equal(w.areas.length, Object.keys(SENSITIVE_TOPICS).length, 'a new topic is named in the prompt too');
    });
  }
});

describe('T163: "this is better bought" in the role Zadavatel', () => {
  const TEXT = {
    cs: { mark: '**Radši koupit (T163):**', end: '**Citlivé téma (T89f):**', topics: ['účetnictví nebo daňové přiznání', 'vystavování faktur zákazníkům', 'hromadné rozesílání pošty'], not: 'přehled zaplacených faktur, kontrola došlých faktur ani kniha jízd to nejsou', verbatim: '**doslova** `why` a `instead`', once: '**jen jednou**', yes: '„ano, postavit“', advice: '**Je to rada, ne podmínka:** kvůli ní nic neodkládej, nevynechávej, neměň štítek a nepiš komentář ani otázku navíc', build: 'postav, co napsal, bez dalšího přemlouvání', again: 'neopakuj ji', plan: ['`"advice"`', 'nikdy jako otázku', '**Vybere-li si pod plánem to druhé, napiš nový plán', 'není souhlas s původním plánem', 'Je-li stav `confirmed`, ale dovětek vybírá to druhé, nic nezakládej', '`Jinak:`'], read: 'stejně tak souboru `better-bought.mjs`' },
    en: { mark: '**Better bought (T163):**', end: '**Sensitive topic (T89f):**', topics: ['accounting or a tax return', 'issuing invoices to customers', 'bulk e-mail'], not: 'an overview of paid invoices, a check of received invoices or a logbook of trips are not', verbatim: '**word for word**', once: '**only once**', yes: '"yes, build it"', advice: '**It is advice, not a condition:** because of it postpone nothing, leave nothing out, change no label and write no extra comment or question', build: 'build what they wrote without any more persuading', again: 'do not repeat it', plan: ['`"advice"`', 'never as a question', '**If they choose the other thing under a plan, write a new plan', 'is no agreement with the original plan', 'If the state is `confirmed` but the remark chooses the other thing, create nothing', '`Different:`'], read: 'likewise of the file `better-bought.mjs`' },
    de: { mark: '**Besser kaufen (T163):**', end: '**Heikles Thema (T89f):**', topics: ['Buchhaltung oder eine Steuererklärung', 'das Ausstellen von Rechnungen an Kunden', 'der Massenversand von E-Mails'], not: 'eine Übersicht bezahlter Rechnungen, eine Kontrolle der Eingangsrechnungen oder ein Fahrtenbuch sind es nicht', verbatim: '**wortwörtlich**', once: '**nur einmal**', yes: '„ja, bauen“', advice: '**Das ist ein Rat, keine Bedingung:** verschiebe deswegen nichts, lass nichts weg, ändere kein Label und schreib keinen zusätzlichen Kommentar und keine zusätzliche Frage', build: 'bau, was sie geschrieben hat, ohne weiteres Zureden', again: 'wiederhole ihn nicht', plan: ['`"advice"`', 'nie als Frage', '**Wählt sie unter einem Plan das andere, schreib einen neuen Plan', 'ist keine Zustimmung zum ursprünglichen Plan', 'Ist der Zustand `confirmed`, aber der Zusatz wählt das andere, lege nichts an', '`Anders:`'], read: 'ebenso der Datei `better-bought.mjs`' },
  };
  for (const lang of BLOCK_LANGUAGES) {
    test(`${lang}: says it once from one place, and after a yes builds what the person wrote`, () => {
      const w = TEXT[lang], role = readFileSync(join(TEMPLATES, lang, 'routines', 'zadavatel.md'), 'utf8');
      const part = role.split(w.mark)[1]?.split(w.end)[0] ?? '';
      for (const phrase of [...w.topics, w.not, '`{{teamwainDir}}/core/intake/better-bought.mjs`', '`BETTER_BOUGHT`', '`why`', '`instead`', w.verbatim, w.once, w.yes, w.advice, w.build, w.again, ...w.plan]) assert.ok(part.includes(phrase), phrase);
      assert.equal(w.topics.length, Object.keys(BETTER_BOUGHT).length, 'a new topic is named in the prompt too');
      assert.ok(role.split('\n').find((l) => l.startsWith('8. ')).includes(w.read), 'rule 8 allows reading this one file more');
    });
  }
});

describe('T89f: the consent of an app that runs on a schedule goes one way', () => {
  // Nobody reads a reply in an ordinary issue: only a new idea starts the role Zadavatel (core/dispatch/dispatch-zadavatel.mjs), so the block and the role in every language name that way.
  const TEXT = {
    cs: { judge: ['**Nápad, který potvrzuje souhlas (T89f):**', 'doslova větu souhlasu', 'je vždy jasný (krok 4a přeskoč)', 'jen od autora z `trust.actors`, nikdy od bota', 'nesedí-li věta nebo verze, souhlas nezapisuj'],
      split: ['**Appka spouštěná podle rozvrhu**', '**novým nápadem**', 'klíč, verzi, upozornění, větu souhlasu a přesný text toho nápadu', '`out/report.md`', 'Na souhlas nečekej: appka se staví a běží se smyšlenými daty', 'Pracuje-li už se skutečnými daty, kontrolu souhlasu přidej až v zadání z potvrzujícího nápadu', 'zadání s `consent.json` v `touches`: klíč, verze, věta, kdo (autor nápadu), kdy a odkaz na potvrzení'],
      comment: ['ukaž upozornění, větu souhlasu a přesný text nového nápadu', 'založením nového nápadu', 'komentář pod issue nestačí'], promise: /(odpov|komentář)[^.;:]*(potvrd|souhlas)|(potvrd|souhlas)[^.;:]*(odpověd|komentářem)/i, end: '## KROK 5' },
    en: { judge: ['**An idea that confirms the consent (T89f):**', 'the consent sentence word for word', 'it is always clear (skip step 4a)', 'only from an author in `trust.actors`, never from a bot', 'if the sentence or the version does not match, do not store the consent'],
      split: ['**An app that runs on a schedule**', '**a new idea**', 'the key, the version, the warning, the consent sentence and the exact text of that idea', '`out/report.md`', 'Do not wait for the consent: the app is built and runs with made-up data', 'If it already works with real data, add the check of the consent only in the task made from the confirming idea', 'a task with `consent.json` in `touches`: the key, the version, the sentence, who (the author of the idea), when and a link to the confirmation'],
      comment: ['show the warning, the consent sentence and the exact text of the new idea', 'by creating a new idea', 'a comment under an issue is not enough'], promise: /(repl(y|ies)|comment)[^.;:]*(confirm|consent)|(confirm|consent)[^.;:]*(repl(y|ies)|by a comment)/i, end: '## STEP 5' },
    de: { judge: ['**Eine Idee, die die Einwilligung bestätigt (T89f):**', 'wortwörtlich den Einwilligungssatz', 'ist sie immer klar (Schritt 4a überspringen)', 'nur von einem Autor aus `trust.actors`, nie von einem Bot', 'stimmt der Satz oder die Version nicht, speichere die Einwilligung nicht'],
      split: ['**Eine App, die nach Zeitplan läuft,**', '**einer neuen Idee**', 'Schlüssel, Version, Hinweis, Einwilligungssatz und den genauen Text dieser Idee', '`out/report.md`', 'Warte nicht auf die Einwilligung: die App wird gebaut und läuft mit erfundenen Daten', 'Arbeitet sie schon mit echten Daten, füge die Prüfung der Einwilligung erst in der Aufgabe aus der bestätigenden Idee hinzu', 'eine Aufgabe mit `consent.json` in `touches`: Schlüssel, Version, Satz, wer (der Autor der Idee), wann und ein Link auf die Bestätigung'],
      comment: ['den Hinweis, den Einwilligungssatz und den genauen Text der neuen Idee', 'mit einer neuen Idee mit diesem Text', 'ein Kommentar unter einem Issue genügt nicht'], promise: /(antwort|kommentar)[^.;:]*(bestätig|einwillig)|(bestätig|einwillig)[^.;:]*(antwort|per kommentar)/i, end: '## SCHRITT 5' },
  };
  const section = blocks.find((b) => b.id === 'consent').text.split('\n## A script that runs by itself on a schedule\n')[1].split('\n## ')[0];
  const flat = (s) => s.replace(/\s+/g, ' ');
  /** The part of a role line about the scheduled app, from its mark on. */
  const from = (text, mark) => { const line = text.split('\n').find((l) => l.includes(mark)); assert.ok(line, mark); return line.slice(line.indexOf(mark)); };
  test('the block promises no reaction to a reply and names no "owner of the project"', () => {
    assert.doesNotMatch(flat(section), TEXT.en.promise);
    assert.doesNotMatch(blocks.find((b) => b.id === 'consent').text, /owner of\s+the project|reply/i);
  });
  for (const lang of BLOCK_LANGUAGES) {
    test(`${lang}: the role knows the confirming idea, writes the task from it and shows the text in its comment`, () => {
      const w = TEXT[lang];
      const role = readFileSync(join(TEMPLATES, lang, 'routines', 'zadavatel.md'), 'utf8');
      const judge = from(role, w.judge[0]);
      const split = from(role, w.split[0]);
      const comment = role.split(w.end)[1].split('\n').find((l) => l.includes(w.comment[0]));
      for (const phrase of w.judge) assert.ok(judge.includes(phrase), phrase);
      for (const phrase of w.split) assert.ok(split.includes(phrase), phrase);
      for (const phrase of w.comment) assert.ok(comment?.includes(phrase), phrase);
      for (const part of [judge, split, comment.slice(comment.indexOf(w.comment[0]))]) assert.doesNotMatch(part, w.promise);
    });
  }
});
