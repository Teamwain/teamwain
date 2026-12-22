// T89a: the format of the building blocks, the generated index and their delivery by `init` / `sync`.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { cli, initIn, read, tmp, tree } from '../../init/__tests__/helpers.mjs';
import { manifestText, parseManifest, MANIFEST_FILE } from '#core/init/manifest.mjs';
import { CONFIG_PROFILE_IDS } from '#core/profiles/catalog.mjs';
import { BLOCK_LANGUAGES, BLOCK_MAX_LINES, BLOCKS_TARGET, blockFiles, forLanguage, indexText, parseBlock, readBlocks } from '../blocks.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const TEMPLATES = join(ROOT, 'templates');
const blocks = readBlocks(TEMPLATES);
const one = blocks[0].text;
const INSTALLED = blockFiles(TEMPLATES, 'en').map((f) => f.path);
const NO_QUESTION = { cs: /^Bez otázky[^?]*30 dní[^?]*$/, en: /^No question[^?]*30 days[^?]*$/, de: /^Keine Frage[^?]*30 Tage[^?]*$/ };

describe('format', () => {
  test('the five web-pwa blocks parse and carry a question in every language', () => {
    assert.deepEqual(blocks.map((b) => b.id), ['export-print', 'import-data', 'photos', 'reminders', 'trash']);
    for (const b of blocks) {
      assert.deepEqual(b.profiles, ['web-pwa']);
      // the trash is added without asking: its `asks` says so and tells what the person gets
      for (const l of BLOCK_LANGUAGES) assert.match(b.asks[l], b.id === 'trash' ? NO_QUESTION[l] : /\?$/, `${b.id} ${l}`);
    }
  });
  test('a broken header, a missing section and a too long block are errors', () => {
    assert.throws(() => parseBlock('# no header\n'), /missing header/);
    assert.throws(() => parseBlock(one.replace(/^asks\.de: .*\n/m, '')), /missing field "asks.de"/);
    assert.throws(() => parseBlock(one.replace('version: 1', 'version: 0')), /bad version/);
    assert.throws(() => parseBlock(one.replace('version: 1', 'version: 1\nextra: x')), /unknown or repeated/);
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

describe('T89e: rules a recipe must not lose', () => {
  const part = (id, name) => blocks.find((b) => b.id === id).text.split(`\n## ${name}\n`)[1].split('\n## ')[0];
  const RULES = {
    'import-data': {
      Steps: ['**Add or replace?**', '**Match columns:**', 'a list of **every** bad row', '"Imported 120, skipped 3"', '**one** IndexedDB transaction', '**Undo the whole import:**', '**Compare totals:**', 'The file holds no total to compare with',
        'count its days from 30 Dec 1899, or from 1 Jan 1904 only when `date1904` is `1` or `true`', 'with `t="inlineStr"` the text is in `<is>`', 'take the column from `r`',
        'kept aside for undo (step 9), not deleted', 'compare with the records in it too', 'A match there is never added again', 'also from the trash',
        'replaced records whole, with their ids, items and\n   photos', 'They do not go to the trash', 'Remove them for good only when undo ends',
        'turns a `Blob` into `{}`, so store each as base64', 'Restore **replaces** all data, never adds to it, and keeps ids and links'],
      Test: ['Code `007` stays `007`', 'Decimal comma: `12,5`', 'The same file twice: the second time adds 0', 'A write that fails halfway', 'a file without a saved result',
        '"Replace" over a record with a photo and items, reload, undo', 'it adds 0 and says the row is in the trash. Bring it back: one record', '`date1904="0"` does not move dates',
        'Backup, clear, restore with a record that has a photo and items'],
      Never: ['Send the file or its content anywhere', 'Skip, shorten or guess a value silently'],
    },
    trash: {
      Steps: ['**One** function returns the records that are not deleted', '"12 days left"', '"Bring back" and "Delete now"', 'Clean up when the app opens', '`TRASH_DAYS = 30`', 'What belongs to the record goes with it',
        'with the same `deletedWith` id', 'an import recognising repeats read everything', 'a match in the trash and tell the person', 'also items deleted on their own earlier, whatever their `deletedWith`'],
      Test: ['on day 29 the record is in the trash, on day 31 it is not', 'not in the list, the total, the search or the export', 'comes back with the same items', 'a thing with the same name exists', 'leave no item without its record', 'there is one record with that code'],
      Never: ['Empty the trash early'],
    },
    photos: { Steps: ['If the app has a trash (block `trash`), only the final removal does'] },
  };
  for (const [id, sections] of Object.entries(RULES)) for (const [name, phrases] of Object.entries(sections)) {
    test(`${id}: ${name}`, () => { for (const phrase of phrases) assert.ok(part(id, name).includes(phrase), phrase); });
  }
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
