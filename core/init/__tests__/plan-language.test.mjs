// T7g (issue #202): `buildPlan` picks `templates/<lang>/{routines,rules}` by `project.language` and falls back to cs for a file that has no translation yet.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPlan, localizedFiles, tokenContext, TEMPLATES_DIR } from '../plan.mjs';
import { PLAN_LIMITS } from '#core/connections/plan.mjs';
import { TOKEN_IDS, emit } from '#core/protocol/tokens.mjs';
import { PERSON_TOLD_KIND, personToldFor } from '#core/dispatch/head-facts.mjs';
import { SAMPLE_CONFIG, SAMPLE_VARS } from '#core/templates/__tests__/sample.mjs';

const plan = (language) => {
  const config = language === undefined ? SAMPLE_CONFIG : { ...SAMPLE_CONFIG, project: { ...SAMPLE_CONFIG.project, language } };
  const p = buildPlan(config, { vars: SAMPLE_VARS, ref: 'a'.repeat(40) });
  assert.deepEqual([p.missing, p.errors.filter((e) => !e.startsWith('workflows/'))], [[], []], 'routines and rules render (the workflow values are not part of this test)');
  return Object.fromEntries(p.files.map((f) => [f.path, f]));
};
const REVIEW = '.claude/routines/recenzent.md';
const FIXER = '.claude/routines/opravar.md';

describe('buildPlan: template language', () => {
  test('no language and cs give the same files, byte for byte (an existing project is unchanged)', () => {
    const none = plan(undefined);
    const cs = plan('cs');
    assert.deepEqual(Object.keys(none), Object.keys(cs));
    for (const path of Object.keys(none)) assert.equal(none[path].text, cs[path].text, path);
    assert.match(cs[REVIEW].text, /^# Routine „Recenzent“/);
    assert.ok(cs[REVIEW].text.includes('## RECENZE — oprav'), 'cs headings are the literals of today');
  });
  test('en renders the translated routines with the en protocol headings from the registry', () => {
    const en = plan('en');
    assert.match(en[REVIEW].text, /Routine "Reviewer"|Routine "Recenzent"/);
    assert.ok(en[REVIEW].text.includes(emit('review.fix', 'en')), 'review heading');
    assert.ok(en[FIXER].text.includes(emit('heading.reportOpravar', 'en')), 'fixer report heading');
    assert.ok(!en[REVIEW].text.includes('## RECENZE'), 'no cs heading in the en review routine');
    assert.ok(!en[FIXER].text.includes('## REPORT pro Chat'), 'no cs heading in the en fixer routine');
    assert.ok(!en[REVIEW].text.includes('{{'), 'every placeholder is rendered');
  });
  test('since T7h every agent template has an en file: same file list as cs, en text differs, nothing is left unrendered', () => {
    const en = plan('en');
    const cs = plan('cs');
    assert.deepEqual(Object.keys(en), Object.keys(cs));
    for (const path of Object.keys(en)) {
      if (!/^\.claude\/(routines|rules)\//.test(path)) continue;
      assert.notEqual(en[path].text, cs[path].text, `${path} is translated`);
      assert.ok(!en[path].text.includes('{{'), `${path} is rendered`);
    }
  });

  test('every language tells the Reviewer to run the check of weakened tests and both roles know the exception (T182, #1388)', () => {
    for (const language of ['cs', 'en', 'de']) {
      const files = plan(language);
      const point = /^5\. \*\*Test[\s\S]*?(?=^6\. )/m.exec(files[REVIEW].text)?.[0] ?? '';
      for (const part of ['core/risk/bin/weak-tests.mjs --base origin/', ' --head <head.sha>`', '`✅ weak-tests`', '`override "<', '`Test-Removal-Ok`', '⚠️', 'fail closed', { cs: 'JS a TS', en: 'JS and TS', de: 'JS und TS' }[language], '`Cannot find module`']) assert.ok(point.includes(part), `${language}: ${part}`);
      const [alone, crash] = {
        cs: ['samotný `override` je také jen ⚠️ připomínka, ne pád;', 'konec 1 bez řádku `<druh> "<soubor>"` i bez řádku `override` (třeba `Cannot find module`)'],
        en: ['`override` alone is also only a ⚠️ remark, not a crash;', 'exit 1 without a line `<kind> "<file>"` and without a line `override` (for example `Cannot find module`)'],
        de: ['`override` allein ist ebenfalls nur eine ⚠️ Anmerkung, kein Absturz;', 'Exit 1 ohne eine Zeile `<Art> "<Datei>"` und ohne eine Zeile `override` (etwa `Cannot find module`)'],
      }[language];
      assert.ok(point.includes(`${alone} ${crash}`), `${language}: an override alone is no crash`);
      assert.match(files[FIXER].text, /`weak-tests`.*`Test-Removal-Ok: <[^>]+>`/, language);
    }
  });

  test('a Fixer that repairs the line of screens adds a commit, the preview runs only on a push (T233, #1505)', () => {
    const cases = {
      cs: ['řádek `Obrazovky:`, uprav ho před pushem a přidej i commit', 'jinak se nové obrázky nevyfotí'],
      en: ['the line `Screens:` in the PR description, edit it before the push and add a commit too', 'otherwise no new pictures are taken'],
      de: ['die Zeile `Screens:`, ändere sie vor dem Push und füge auch einen Commit hinzu', 'sonst entstehen keine neuen Bilder'],
    };
    for (const [language, parts] of Object.entries(cases)) {
      const line = plan(language)[FIXER].text.split('\n').find((l) => l.includes('git commit --allow-empty')) ?? '';
      for (const part of parts) assert.ok(line.includes(part), `${language}: ${part}`);
    }
  });

  test('the Chat watch tells a person about a stopped change once and never decides (T236, #1520)', () => {
    const cases = {
      cs: ['**nerozhoduješ, jen upozorníš.**', 'jiný verdikt = nic nepiš', '**jeden** komentář (podruhé na téže hlavě ne)', '- Co se nepodařilo ověřit:', '- Kde se podívat:', 'jiná odpověď novou recenzi nespustí', 'Potom sundejte štítek `needs-human`', '- Když místo odpovědi přibude nová verze změny: štítek `needs-human` sundejte také', 'nezakládej ho', 'obě věty o štítku'],
      en: ['**you do not decide, you only tell.**', 'another verdict = write nothing', '**one** comment to the PR (never a second one on the same head)', '- What could not be verified:', '- Where to look:', 'any other reply does not start a new review', 'Then remove the label `needs-human`', '- If a new version of the change arrives instead of an answer: remove the label `needs-human` too', 'do not create it', 'both sentences about the label'],
      de: ['**du entscheidest nicht, du informierst nur.**', 'ein anderes Verdikt = nichts schreiben', '**einen** Kommentar in den PR (nie einen zweiten auf demselben Head)', '- Was nicht geprüft werden konnte:', '- Wo Sie nachsehen:', 'eine andere Antwort startet kein neues Review', 'Entfernen Sie danach das Label `needs-human`', '- Wenn statt einer Antwort eine neue Version der Änderung kommt: entfernen Sie das Label `needs-human` ebenfalls', 'lege es nicht an', 'beide Sätze über das Label'],
    };
    for (const [language, parts] of Object.entries(cases)) {
      const text = plan(language)['.claude/routines/hlidka-chatu.md'].text;
      const point = /^3b\. [\s\S]*?(?=^4\. )/m.exec(text)?.[0] ?? '';
      const at = parts.map((part) => point.indexOf(part));
      assert.ok(at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])), `${language}: ${at}`);
      const message = /```\n([\s\S]*?)```/.exec(point)?.[1].replace(/^ {3}/gm, '') ?? '';
      assert.ok(message.includes(`<!-- ${PERSON_TOLD_KIND}:<`) && message.includes(`\`${emit('heading.chatDecision', language)}\``), `${language}: the mark and the exact heading`);
      assert.ok(!message.startsWith('#'), `${language}: the message is no review, report or decision`);
      const sha = 'a'.repeat(40);
      const written = { user: { login: 'own' }, created_at: '2026-11-12T12:00:00Z', body: message.replace(/(<!-- [a-z-]+:)<[^>]+>/, `$1${sha}`) };
      assert.equal(personToldFor({ head: { sha }, comments: [written] }, ['own']), written, `${language}: the message in the form of the guide is recognised`);
      const forbidden = /[^.]*`chat-ok`[^.]*\./.exec(point.slice(point.indexOf('`upozornit-cloveka`')).split(parts[0])[1])?.[0] ?? '';
      for (const id of ['heading.chatDecision', 'heading.review']) assert.ok(forbidden.includes(`\`${emit(id, language)}\``), `${language}: must not write ${id}`);
      assert.match(text, /^ {3}- `upozornit-cloveka`.*3b/m, language);
      const only = { // T238 (#1536): woken for the message, a smaller model must not go on to review risk B
        cs: '**Na jiném modelu než Opus napiš jen tuto zprávu a skonči: jiné PR neber, ani podle NIKDY 3.**',
        en: '**On any model other than Opus write only this message and stop: take no other PR, not even under NEVER 3.**',
        de: '**Auf jedem anderen Modell als Opus schreibe nur diese Nachricht und höre auf: nimm keinen anderen PR, auch nicht nach NIEMALS 3.**',
      };
      assert.ok(/^ {3}- `upozornit-cloveka`.*$/m.exec(text)[0].includes(only[language]), `${language}: only the message`);
    }
  });

  test('for risk B the owner also reads what can go wrong, for risk A nothing is added; the Reviewer compares the sentence with the change (T207, #1418)', () => {
    const cases = {
      cs: { section: '`### Pro tebe`', limit: 'nejvýš 3 krátké věty (u rizika B 4)', only: '(4) **jen u rizika B**', say: '„Co se může pokazit: … Kdyby se to stalo: …“', noWayBack: '„Vrátit to jedním krokem nejde“ a proč', notA: '**U rizika A větu (4) nepiš**, ani „nic se pokazit nemůže“', paragraph: 'v témže odstavci', banned: 'V této sekci jsou zakázané',
        review: ['jen u rizika B:**', 'chybí, je obecná („může se objevit chyba“) nebo změně neodpovídá → opravitelné ❌', 'U rizika A ji nechtěj'] },
      en: { section: '`### For you`', limit: 'at most 3 short sentences (4 for risk B)', only: '(4) **only for risk B**', say: '"What can go wrong: … If it happens: …"', noWayBack: '"It cannot be undone in one step" and why', notA: '**For risk A do not write sentence (4)**, not even "nothing can go wrong"', paragraph: 'in the same paragraph', banned: 'Forbidden in this section',
        review: ['only for risk B:**', 'missing, general ("an error may appear") or not matching the change → a fixable ❌', 'For risk A do not ask for it'] },
      de: { section: '`### Für dich`', limit: 'höchstens 3 kurze Sätze (bei Risiko B 4)', only: '(4) **nur bei Risiko B**', say: '„Was schiefgehen kann: … Falls es passiert: …“', noWayBack: '„Das lässt sich nicht in einem Schritt zurücknehmen“ und warum', notA: '**Bei Risiko A schreib Satz (4) nicht**, auch nicht „nichts kann schiefgehen“', paragraph: 'im selben Absatz', banned: 'In diesem Abschnitt verboten',
        review: ['nur bei Risiko B:**', 'fehlt er, ist er allgemein („es kann ein Fehler auftreten“) oder passt er nicht zur Änderung → behebbares ❌', 'Bei Risiko A verlange ihn nicht'] },
    };
    for (const [language, c] of Object.entries(cases)) {
      const files = plan(language);
      const rule = files['.claude/routines/implementator.md'].text.split('\n').find((l) => l.includes('(T80c)')) ?? '';
      // In this order: the three sentences, then the fourth one for B, then nothing for A, then the words forbidden in all of them.
      const at = [c.section, c.limit, '(1)', '(2)', '(3)', c.only, c.paragraph, c.say, c.noWayBack, c.notA, c.banned].map((part) => rule.indexOf(part));
      assert.ok(at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])), `${language}: ${at}`);
      const point = /^3\. \*\*REPORT (?:a|and|und) [\s\S]*?(?=^4\. )/m.exec(files[REVIEW].text)?.[0] ?? '';
      for (const part of ['(T207)', c.section, c.say, c.noWayBack, ...c.review]) assert.ok(point.includes(part), `${language}: ${part}`);
    }
  });

  test('rows about single people: the plan says everybody sees only their own, the assignment has a test of two people; a price list gets nothing (T190, #1396)', () => {
    const cases = {
      cs: { yes: '„přehled dovolených“ ji dostane', no: '„ceník“ ne', say: '„Každý vidí jen své, vedoucí všechno.“', all: 'nápad neříká, že je mají vidět všichni',
        parts: ['propojená tabulka', 'jen když ji appka čte přes `env.COMPANY`', 'Platí, až to správce zapne na stránce Propojení.', `po ${PLAN_LIMITS.area} znacích`, 'sloupec s e-mailem, kterým se lidé přihlašují', 'je to otázka', 'při každém čtení', '`{ signIn }`', 'sama nefiltruje', 'seznam vedoucích nemá', 'neukládá, nesdílí mezi požadavky a nenabízí dál přes `publish`', 'odpoví podle přihlášení, které dostala', 'nic z předchozího', 'chybu appka ukáže (test)', 'vlastní databáze', 'každý jiný projekt', 'na serveru, nikdy jen na obrazovce', 'neobsahuje Petrův', 'adresou nebo obsahem požadavku', 'vedoucí dostane oba', 'bez přihlášení nepřijde žádný (test)'] },
      en: { yes: '"an overview of holidays" gets it', no: '"a price list" does not', say: '"Everybody sees only their own, the manager sees everything."', all: 'the idea does not say that everybody should see them',
        parts: ['connected table', 'only when the app reads it through `env.COMPANY`', 'It holds once the administrator switches it on on the page Connections.', `after ${PLAN_LIMITS.area} characters`, 'a column with the e-mail people sign in with', 'it is a question', 'with every read', '`{ signIn }`', 'does not filter the rows itself', 'has no list of managers', 'does not store, does not share between requests and does not offer on through `publish`', 'answers by the sign-in it was given', 'nothing of the one before', 'the app shows an error (test)', 'own database', 'every other project', 'on the server, never only on the screen', "does not hold Petr's", 'by the address or the content of the request', 'the manager gets both', 'without a sign-in none comes (test)'] },
      de: { yes: 'bekommt ihn „eine Urlaubsübersicht“', no: '„eine Preisliste“ nicht', say: '„Jeder sieht nur seine eigenen, die Leitung alles.“', all: 'die Idee nicht sagt, dass alle sie sehen sollen',
        parts: ['verbundene Tabelle', 'nur wenn die App sie über `env.COMPANY` liest', 'Das gilt, sobald der Administrator es auf der Seite Verbindungen einschaltet.', `nach ${PLAN_LIMITS.area} Zeichen`, 'eine Spalte mit der E-Mail, mit der man sich anmeldet', 'ist es eine Frage', 'bei jedem Lesen', '`{ signIn }`', 'filtert die Zeilen nicht selbst', 'hat keine Liste der Leitung', 'speichert sie nicht, teilt es nicht zwischen Anfragen und bietet es nicht über `publish` weiter an', 'antwortet nach der Anmeldung, die sie bekommen hat', 'nichts von der vorherigen', 'einen Fehler zeigt die App an (Test)', 'eigene Datenbank', 'jedes andere Projekt', 'auf dem Server nach der angemeldeten Person, nie nur auf dem Bildschirm', 'nicht die von Petr', 'über die Adresse oder den Inhalt der Anfrage', 'die Leitung bekommt beide', 'ohne Anmeldung kommt keine (Test)'] },
    };
    for (const [language, c] of Object.entries(cases)) {
      const { text } = plan(language)['.claude/routines/zadavatel.md'], from = text.indexOf('(T190)'), rule = text.slice(from, text.indexOf('\n', from));
      assert.ok(from > 0, language);
      const [first] = rule.split(' (1) '); // when it holds and what the plan says; below it what goes into the assignment
      for (const part of [c.all, '`who`', c.say, c.yes, c.no]) assert.ok(first.includes(part), `${language}: ${part}`);
      const at = c.parts.map((part) => rule.indexOf(part, first.length));
      assert.ok(at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])), `${language}: ${at}`);
      assert.ok(rule.includes(emit('section.criteria', language)), language);
    }
  });

  test('the `template` name stays language-neutral (the manifest records `routines/<file>`)', () => {
    assert.equal(plan('en')[REVIEW].template, 'routines/recenzent.md');
    assert.equal(plan('cs')[REVIEW].template, 'routines/recenzent.md');
  });
  test('hooks and settings.json are language-neutral', () => {
    assert.equal(plan('en')['.claude/settings.json'].text, plan('cs')['.claude/settings.json'].text);
  });
});

describe('localizedFiles / tokenContext', () => {
  test('lists cs names plus the translated ones; the language folder wins', () => {
    const cs = localizedFiles(TEMPLATES_DIR, 'routines', 'cs');
    const en = localizedFiles(TEMPLATES_DIR, 'routines', 'en');
    assert.deepEqual([...en.keys()], [...cs.keys()]);
    assert.ok(cs.get('recenzent.md').includes(`${join('templates', 'cs')}`));
    assert.ok(en.get('recenzent.md').includes(`${join('templates', 'en')}`));
    assert.ok(en.get('implementator.md').includes(`${join('templates', 'en')}`), 'translated in T7h');
    // the per-file fallback to cs still works for a file that has no translation (a new cs file before its translation)
    const dir = mkdtempSync(join(tmpdir(), 'tpl-fallback-'));
    for (const [lang, name] of [['cs', 'a.md'], ['cs', 'b.md'], ['en', 'b.md']]) { mkdirSync(join(dir, lang, 'routines'), { recursive: true }); writeFileSync(join(dir, lang, 'routines', name), 'x'); }
    const mixed = localizedFiles(dir, 'routines', 'en');
    assert.ok(mixed.get('a.md').includes(join('cs', 'routines')), 'fallback');
    assert.ok(mixed.get('b.md').includes(join('en', 'routines')), 'the language folder wins');
    assert.deepEqual([...localizedFiles(TEMPLATES_DIR, 'routines', 'xx').keys()], [...cs.keys()], 'an unknown language = cs only');
    assert.equal(localizedFiles(TEMPLATES_DIR, 'nonexistent', 'en').size, 0);
  });
  test('tokenContext has every registry id as a nested path with the text of the language', () => {
    for (const lang of ['cs', 'en']) {
      const ctx = tokenContext(lang);
      for (const id of TOKEN_IDS) assert.equal(id.split('.').reduce((o, k) => o[k], ctx), emit(id, lang), `${lang} ${id}`);
    }
  });
  test('the cs routine files in the repo are the files of the old `templates/routines` (names unchanged)', () => {
    const names = [...localizedFiles(TEMPLATES_DIR, 'routines', 'cs').keys()];
    assert.deepEqual(names, ['bezpecnostni-hlidka.md', 'dorovnani.md', 'hlidka-chatu.md', 'hodinova.md', 'implementator.md', 'nocni-smena.md', 'opravar.md', 'recenzent.md', 'revizor-zadani.md', 'zadavatel.md']);
    assert.ok(readFileSync(join(TEMPLATES_DIR, 'cs', 'routines', 'recenzent.md'), 'utf8').startsWith('# Routine „Recenzent“'));
  });
});
