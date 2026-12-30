// T217 (#1452), T224 (#1473), T232 (#1504), T242 (#1538), T250 (#1561), T255 (#1574): every text in locales/, the accounts, the README of a new app and the messages the train writes in its code address the reader formally in every sentence ("vy", "Sie"; site/content/LANGUAGES.md). An informal text stays only by name, with the reason.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { parseIssueForm } from '../../setup/issue-form.mjs';
import { LOCALES_DIR } from '../index.mjs';

const ROOT = join(LOCALES_DIR, '..');
/** T250: every catalog, so a new one is checked from its first day. */
const AREAS = readdirSync(join(LOCALES_DIR, 'cs')).map((file) => file.replace(/\.json$/, ''));
/** T242: texts for people outside locales/: `accounts` = templates/setup/accounts.json, `readme-<app>` = the README of a new app. */
const STARTERS = readdirSync(join(ROOT, 'templates/starter-app')).filter((app) => existsSync(join(ROOT, 'templates/starter-app', app, 'README.cs.md')));
const PLACES = [...AREAS, 'accounts', 'front', ...STARTERS.map((app) => `readme-${app}`)]; // `front` = the README of Teamwain itself, the first page anybody sees
/** A module outside core/ (development repo only), by its URL as in core/dispatch/__tests__/started.test.mjs. */
const outside = (path) => import(new URL(`../../../${path}`, import.meta.url).href);
const { SKIP_IN_SNAPSHOT } = await outside('scripts/release/__tests__/dev-repo.mjs');
const json = (...path) => JSON.parse(readFileSync(join(ROOT, ...path), 'utf8'));

const EXCEPTIONS = {
  'front.46': 'what a person says to their AI, in quotes',
  'office.idea.body': 'the words of the person to the AI, not ours to the person; the same text as WORDS.readyBody in wizard/js/office.js',
  'setup.form.label.design': 'parseIssueForm finds the field in the body of the issue by this label: another one would not be known in an issue that is already there',
  'setup.design.poradceHint': 'quotes the name of the field (setup.form.label.design) as the form shows it; the rest of the sentence is formal (test below)',
  'cli.init.attention.pages': '`dir` is the name of an option, not the German "to you"',
  'cli.routines.usage': 'the same: `--dir` in the synopsis of a command',
  'doctor.gate.noTeamwainWorkflows': '"Schreib-Token" (a token with the right to write) is a noun, not an order',
  'setup.pages.runHeading': 'guideFile looks for this heading in the README of the project',
  'dispatch.answer.unblockedDefaults': 'quotes the answer of the person („použij výchozí“), which core/dispatch/ready.mjs reads',
  'profiles.task.sharedLater': 'a sentence of the first task, the AI reads it',
  'connections.task.open': 'a line of the task the AI reads',
  ...Object.fromEntries(['approval.personReturn.unsure', 'wizard.building.change.elsewhere'].map((k) => [k, 'quotes the word the person starts their comment with („Oprav:“), which core/approval/wish-words.mjs reads'])),
  'queue.cmd.never.own': 'said to the AI that writes the task (CH29): what to leave out and what to tell the person',
  'wizard.handover.later': 'a line of the brief the AI reads (TO_AI in scripts/wizard/__tests__/wording.test.mjs)',
  ...Object.fromEntries(['connections.lead', 'wizard.file.local', 'wizard.file.text.use'].map((k) => [k, '"Bevor ich … beginne", "ich lese … und sende" are about us, not an order'])),
  'wizard.ai.claude.message': 'the message the person sends to Claude; the prompt inside it is for the AI and stays word for word (scripts/wizard/__tests__/wording.test.mjs)',
  'wizard.building.pages.private': 'quotes the heading setup.pages.runHeading; the rest is held to the rules by scripts/wizard/__tests__/wording.test.mjs',
  ...Object.fromEntries(['inventory.description', 'inventory.firstWin', 'catalog.title'].map((k) => [`wizard.build.example.${k}`, '"Suche" (a search) is a noun, not an order'])),
  ...Object.fromEntries(['issue.title', 'issue.body.step1', 'issue.body.step2', 'issue.body.stop'].map((k) => [`setup.${k}`, 'a task the AI reads'])),
  ...Object.fromEntries(['routines.shared.intro', 'routines.shared.outro', 'routines.chrome.text', 'design.source.link', 'design.source.none', 'design.source.screenshots', 'design.source.screenshotsNoNote', 'startMode.message', 'startMode.role.intro', 'startMode.role.stop'].map((k) => [`setup.${k}`, 'instructions for the AI'])),
  ...Object.fromEntries(['step0', 'stop', 'doNot', 'report'].map((k) => [`mobile.trial.fix.${k}`, 'a section of the task the AI reads'])),
};

/** Code with Czech sentences for a person written right in it (they are not in locales/). */
const CODE = ['core/train', 'adapters/deploy-firebase', 'adapters/sessions-github-copilot', 'adapters/deploy-command', 'adapters/deploy-none', 'adapters/deploy-pages',
  'core/dispatch', 'core/findings', 'core/queue/issue-repo-check.mjs', 'core/gate/gate-status.mjs', 'core/doctor/checks-app-walk.mjs', 'core/messages/skip-reasons.mjs', 'core/security/endpoint-probe-report.mjs', 'core/setup/guide.mjs'];
const VERDICT = 'names the verdict „oprav“ of a review, the heading other code reads; no order to the reader';
/** A string in the code that stays informal: its file, the words it is known by, the reason. */
const CODE_EXCEPTIONS = [
  { file: 'core/train/rollback-alert.mjs', words: 'release: rollback SELHAL — zkontroluj produkci', reason: 'postAlert finds the open issue by this exact title: another title opens a second issue in a project that already has one' },
  { file: 'adapters/sessions-github-copilot/lib/constants.mjs', words: '## Povinný výstup (platí nad šablonou výše)', reason: 'instructions for the AI, not for a person' },
  { file: 'core/dispatch/dispatch-label.mjs', words: 'poslední recenze hlavy je „oprav“', reason: VERDICT },
  { file: 'core/dispatch/dispatch-opravar.mjs', words: 'nové „RECENZE — oprav“, ale Opravář vyčerpal pokusy', reason: VERDICT },
  { file: 'core/dispatch/stall-watch.mjs', words: 'nové „RECENZE — oprav“, ale Opravář vyčerpal pokusy', reason: VERDICT },
  { file: 'core/dispatch/factory-state.mjs', words: 'RECENZE — oprav, čeká Opravář', reason: VERDICT },
  { file: 'core/dispatch/factory-state.mjs', words: 'oprav', reason: VERDICT }, // the bare word, twice
  { file: 'core/dispatch/factory-state.mjs', words: 'oprav', reason: VERDICT },
  { file: 'core/dispatch/bin/hlidka-fakta.mjs', words: 'RECENZE — oprav (komentář {}) bez značky', reason: VERDICT },
  { file: 'core/dispatch/bin/hlidka-fakta.mjs', words: 'zjisti ručně', reason: 'the facts for the hourly task, the AI reads them' },
];

/** Informal orders the rules of the website do not list (they know the pronouns and the common verbs). Whole words. */
const ORDERS = {
  cs: ['klepni', 'spusť', 'dej', 'smaž', 'nemaž', 'oprav', 'odeber', 'založ', 'požádej', 'popros', 'pošli', 'doplň', 'ulož', 'najdi', 'zvol', 'nahraď', 'udělej', 'schval', 'neschvaluj', 'schvaluj', 'projdi', 'vyřeš', 'nastav', 'obnov', 'zapni', 'změň', 'neměň', 'nespouštěj', 'nepřidávej', 'nevkládej', 'nezakládej', 'nedělej', 'vyplň', 'zaškrtni', 'ověř', 'vracej', 'nasazuj', 'zjisti', 'uvolni', 'přepni', 'slij', 'sluč', 'porovnej', 'rozhodni', 'pusť', 'rozděl', 'použij', 'pushni', 'commitni', 'srovnej', 'neupravuj', 'piš', 'zkrať', 'vyplň', 'zneplatni', 'nahraj', 'dokonči', 'vytvoř', 'odpověz', 'odešli', 'zapiš', 'nepoužívej', 'neposílej', 'nezavírej', 'ti', 'ty', 'tě', 'sis',
    // T242: the command line, the doctor and the README of a new app
    'uprav', 'předávej', 'připoj', 'odstraň', 'nenechávej', 'nainstaluj', 'pojmenuj', 'opiš', 'přejdi', 'přejmenuj', 'spouštěj', 'vygeneruj', 'omez', 'zaregistruj', 'otestuj', 'povol', 'aktivuj', 'nedávej', 'nasaď', 'ukaž', 'nekopíruj', 'zamkni', 'posuň', 'vypni', 'přiřaď',
    // T250: the rest of the catalogs
    'přesuň', 'zapoj', 'označ', 'vyměň', 'propoj', 'drž', 'nezapínej', 'předej', 'zastav', 'zruš', 'maž', 'zopakuj', 'prodluž', 'vyjmenuj', 'odkaž', 'ukliď', 'vynech', 'zvedni', 'nečti', 'nestav', 'bys',
    // T255: the checks of a task, the findings and the Dispatcher
    'zúž', 'seřaď', 'rozšiř', 'zatáhni', 'napiš', 'zkus', 'ignoruj'],
  de: ['Öffne', 'Lösche', 'Prüfe', 'Klicke', 'Tippe', 'Drücke', 'Wähle', 'Warte', 'Führe', 'Beschreibe', 'Entferne', 'Behebe', 'Ergänze', 'Speichere', 'Eröffne', 'Schicke', 'Gib', 'Lass', 'Sieh', 'Lies', 'Setze', 'Schließe', 'Fülle', 'Erstelle', 'Starte', 'Ersetze', 'Suche', 'Nutze', 'Zeig', 'Beantworte', 'Erledige', 'Bearbeite', 'Bestätige', 'Schütze', 'Kürze sie', 'Sende', 'Verbinde', 'Kopiere', 'Füge', 'Lege', 'Trage', 'Schalte', 'Committe', 'sag', 'hol', 'beginne', 'vergleiche', 'sende', 'füge', 'prüfe', 'wähle', 'melde dich', 'Aktiviere', 'Korrigiere', 'Richte', 'Ändere', 'Schreib', 'Schreibe', 'Erlaube', 'Stelle in', 'Nimm', 'Verwende', 'Antworte', 'Probiere', 'Mach', 'Bitte jemanden', 'lege', 'trage', 'starte', 'nimm', 'gib', 'schreib', 'lösche', 'mach', 'antworte', 'probiere', 'öffne', 'drücke', 'schick', 'speichere',
    'nutze', 'setze', 'führe', 'fülle', 'übergib', 'trag', 'korrigiere', 'bestätige', 'kopiere', 'installiere', 'wechsle', 'Wechsle', 'ändere', 'nenne', 'Beginne', 'aktiviere', 'Benenne', 'verschiebe', 'Verschiebe', 'Erzeuge', 'erzeuge', 'beschränke', 'Beschränke', 'lade', 'hole', 'gleiche sie', 'veröffentliche', 'Veröffentliche', 'halte', 'Halte', 'verlange', 'weise', 'Weise der', 'zeige', 'richte', 'Stelle ein', 'Stelle ihn', 'Stelle sie', 'Stelle die Datei', 'Stelle die Migration', 'Stelle das',
    'lies', 'geh', 'Geh', 'hänge', 'behalte', 'genehmige', 'schließe', 'verlängere', 'Verkürze', 'verkürze', 'verlinke', 'Verdrahte', 'verdrahte', 'versteh', 'Baue', 'Installiere', 'Übergib', 'liste', 'verwende', 'entscheide', 'ersetze', 'passe', 'Passe', 'löse', 'Hole', 'ergänze', 'schalte', 'Hol', 'sieh', 'stoppe', 'versuch', 'Versuche es', 'versuche', 'hebe', 'kürze', 'schreibe', 'Kürze in'],
};

/** "vytvoříš", "sloučíš", "uděláš": any Czech verb in the second person, by its ending. */
const SECOND_PERSON = { pattern: '(?<!\\p{L})(?!(?:[Vv]áš|[Nn]áš|[Nn]ejspíš|[Ss]píš)(?!\\p{L}))\\p{L}+(?:íš|áš|eš)(?!\\p{L})', message: 'an informal verb' };
/** "Ich füge hinzu", "sende ich": the speaker about themselves, the same form as an order. */
const ABOUT_ME = /(?<!\p{L})(?:[Ii]ch \p{L}+e|\p{L}+e ich)(?!\p{L})/gu;
/** "stelle", "entferne": an order, unless we speak about ourselves ("Ich entferne sie"). */
const NOT_ABOUT_US = { pattern: '(?<!\\p{L}|[Ii]ch )(?:stelle|entferne)(?!\\p{L})', message: 'an informal order' };

describe('the reader is addressed formally', { skip: SKIP_IN_SNAPSHOT }, () => {
  const informal = async (lang, texts) => {
    const { wordingProblems } = await outside('site/build/wording.mjs');
    const address = json('site', 'content', 'rules.json').language[lang].filter((r) => r.message.startsWith('the reader is'));
    assert.ok(address.length, `${lang}: the rules of the website have the address`);
    const rules = { language: { [lang]: [...address, { words: ORDERS[lang], exact: lang === 'de', message: 'an informal order' }, lang === 'cs' ? SECOND_PERSON : NOT_ABOUT_US] } };
    return [...new Set(wordingProblems(lang, { pages: new Map(), ui: texts }, rules).map((p) => p.field))];
  };
  /** The strings of one language in accounts.json: everything under a key `<lang>`. */
  const accountsOf = (lang, node = json('templates/setup/accounts.json'), path = 'accounts', mine = false) => {
    if (typeof node === 'string') return mine ? [[path, node]] : [];
    return node && typeof node === 'object' ? Object.entries(node).flatMap(([key, value]) => accountsOf(lang, value, `${path}.${key}`, mine || key === lang)) : [];
  };
  /** The lines of a README, a code block left out (it holds commands and examples). */
  const readmeOf = (place, file) => {
    let code = false;
    return readFileSync(join(ROOT, file), 'utf8').split('\n').flatMap((line, i) => {
      if (/^\s*```/.test(line)) { code = !code; return []; }
      return code || !line.trim() ? [] : [[`${place}.${i + 1}`, line]];
    });
  };
  /** Every text for people; a placeholder `{dir}` is not a word of the text. */
  const textsOf = (lang) => Object.fromEntries([
    ...AREAS.flatMap((area) => Object.entries(json('locales', lang, `${area}.json`)).map(([key, text]) => [`${area}.${key}`, text])),
    ...accountsOf(lang), ...readmeOf('front', `README.${lang}.md`), ...STARTERS.flatMap((app) => readmeOf(`readme-${app}`, `templates/starter-app/${app}/README.${lang}.md`)),
  ].map(([key, text]) => [key, text.replace(/\{\w+\}/g, '{}')]).map(([key, text]) => [key, lang === 'de' ? text.replace(ABOUT_ME, 'ich') : text]));
  /** One pronoun and orders per language: every one of them alone has to be found. */
  const PLANTED = { cs: ['To je tvoje appka.', 'Klepni sem.', 'Pak změnu schval.', 'Potom to dokončíš.'], de: ['Das ist dein Projekt.', 'Öffne die App.', 'Das machst du selbst.'] };

  for (const lang of ['cs', 'de']) {
    test(`${lang}: only the named exceptions are informal`, async () => {
      assert.deepEqual((await informal(lang, textsOf(lang))).filter((key) => !(key in EXCEPTIONS)), []);
    });
    test(`${lang}: a planted informal sentence is found in every place`, async () => {
      const texts = textsOf(lang);
      for (const area of PLACES) for (const planted of PLANTED[lang]) {
        const key = Object.keys(texts).find((k) => k.startsWith(`${area}.`) && !(k in EXCEPTIONS));
        assert.deepEqual(await informal(lang, { [key]: `${texts[key]} ${planted}` }), [key], `${area}: ${planted}`);
      }
    });
  }

  test('every exception is still informal in at least one language', async () => {
    const found = [...await informal('cs', textsOf('cs')), ...await informal('de', textsOf('de'))];
    assert.deepEqual(Object.keys(EXCEPTIONS).filter((key) => !found.includes(key)), []);
  });
  test('T232: the hint about the design names the field exactly as the form does, the rest of it is formal', async () => {
    for (const lang of ['cs', 'de', 'en']) {
      const { 'design.poradceHint': hint, 'form.label.design': label } = json('locales', lang, 'setup.json');
      const quoted = lang === 'en' ? `"${label}"` : `„${label}“`;
      assert.ok(hint.includes(quoted), `${lang}: ${hint}`);
      if (lang !== 'en') assert.deepEqual(await informal(lang, { hint: hint.replace(quoted, '') }), [], lang);
    }
  });
  /** Every string of a module, the comments left out; `{}` stands for a value put into it. With `lang` only the texts under a key of that name (`de: '…'`). */
  const stringsOf = (file, source, lang) => {
    const out = [];
    const visit = (node, mine = !lang) => {
      if (mine && ts.isStringLiteralLike(node)) out.push(node.text);
      else if (mine && ts.isTemplateExpression(node)) out.push([node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('{}'));
      const under = mine || (ts.isPropertyAssignment(node) && node.name.text === lang);
      ts.forEachChild(node, (child) => visit(child, under));
    };
    visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest));
    return out;
  };
  /** The informal strings of one module. */
  const informalIn = async (file, source) => { const all = stringsOf(file, source); return (await informal('cs', { ...all })).map((i) => all[Number(i)]); };
  const modules = () => CODE.flatMap((dir) => (dir.endsWith('.mjs') ? [dir] : readdirSync(join(ROOT, dir), { recursive: true }).map((f) => `${dir}/${f.replaceAll('\\', '/')}`))).filter((f) => f.endsWith('.mjs') && !f.includes('/__tests__/'));

  /** "Tell Chat" in the three languages: only the author of Teamwain has a "Chat". */
  const TELL_CHAT = { cs: /(?<!\p{L})(?:řekn\p{L}+|napiš\p{L}*) Chatu(?!\p{L})/iu, de: /Chat Bescheid|sag\p{L}* (?:es )?(?:dem )?Chat(?!\p{L})/iu, en: /\btell (?:the )?Chat\b/i };
  test('T232, T242: nobody is sent to "Chat", in no text and in no message written in the code', () => {
    for (const lang of ['cs', 'de', 'en']) for (const file of readdirSync(join(ROOT, 'locales', lang))) {
      assert.deepEqual(Object.entries(json('locales', lang, file)).filter(([, text]) => TELL_CHAT[lang].test(text)), [], `${lang}/${file}`);
    }
    for (const file of modules()) assert.deepEqual(stringsOf(file, readFileSync(join(ROOT, file), 'utf8')).filter((x) => TELL_CHAT.cs.test(x)), [], file);
    for (const [lang, old] of Object.entries({ cs: ['běh spadl → řekněte Chatu', 'řekni Chatu', 'napiš Chatu', 'napište Chatu'], de: ['→ sagen Sie Chat Bescheid'], en: ['→ tell Chat'] })) for (const text of old) assert.match(text, TELL_CHAT[lang]);
  });
  test('T242: an installation issue with the sentence of an older wizard is read exactly like a new one', async () => {
    const { ISSUE_INTRO, issueBody } = await outside('worker/src/input.mjs');
    const OLD = { cs: 'Nic tu neupravuj. Až bude hotovo, napíšu ti sem.', de: 'Bitte ändere hier nichts. Wenn alles fertig ist, schreibe ich dir hier.' };
    for (const [lang, old] of Object.entries(OLD)) {
      const body = issueBody({ projectLanguage: lang, sessions: 'claude-routines', deploy: 'pages' });
      const before = body.replace(ISSUE_INTRO[lang].text, old);
      assert.notEqual(before, body);
      const read = parseIssueForm(body);
      assert.deepEqual([read.errors, read.warnings, read.answers.deploy], [[], [], 'pages'], lang);
      assert.deepEqual(parseIssueForm(before), read, lang);
    }
  });

  test('cs: the sentences written in the code are formal, only the named strings are not', async () => {
    const found = [];
    for (const file of modules()) for (const text of await informalIn(file, readFileSync(join(ROOT, file), 'utf8'))) found.push({ file, text });
    const nameOf = ({ file, text }) => CODE_EXCEPTIONS.find((e) => e.file === file && (e.words === 'oprav' ? text === e.words : text.includes(e.words)));
    assert.deepEqual(found.filter((f) => !nameOf(f)), []);
    assert.deepEqual(found.map((f) => nameOf(f).words).sort(), CODE_EXCEPTIONS.map((e) => e.words).sort(), 'every exception is still needed, once');
  });
  test('T255, de: the German sentences written in the code are formal too', async () => {
    const informalDe = async (file, source) => { const all = stringsOf(file, source, 'de').map((x) => x.replace(ABOUT_ME, 'ich')); return (await informal('de', { ...all })).map((i) => all[Number(i)]); };
    for (const file of modules()) assert.deepEqual(await informalDe(file, readFileSync(join(ROOT, file), 'utf8')), [], file);
    const file = 'core/doctor/checks-app-walk.mjs', source = readFileSync(join(ROOT, file), 'utf8');
    assert.ok(stringsOf(file, source, 'de').length > 0);
    assert.deepEqual(await informalDe(file, source.replace('Sie können sie löschen', 'Du kannst sie löschen')).then((x) => x.length), 1);
  });
  test('cs: a planted order in a string of the train is found, in a comment it is not', async () => {
    const file = 'core/train/cli/window-run.mjs';
    const source = readFileSync(join(ROOT, file), 'utf8');
    assert.deepEqual(await informalIn(file, `${source}\nexport const planted = (n) => \`okno \${n} → spusť znovu\`;\n`), ['okno {} → spusť znovu']);
    assert.deepEqual(await informalIn(file, `${source}\n// spusť znovu\n/* řekni Chatu */\n`), []);
  });
});
