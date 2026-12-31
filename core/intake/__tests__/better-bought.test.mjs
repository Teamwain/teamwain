// T163 (#1364): "this is better bought" - the words find it in three languages, ordinary ideas stay silent, the sentences name nothing that gets old, a "yes" builds.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPlan, parseQuestion, readReply, renderQuestion } from '#core/connections/format.mjs';
import { PLAN_LIMITS } from '#core/connections/plan.mjs';
import { BETTER_BOUGHT } from '../better-bought.mjs';
import { SENSITIVE_TOPICS, sensitiveTopics } from '../sensitive.mjs';
import { absolute } from './build.mjs';

const LANGS = ['cs', 'en', 'de'];
/** The search of sensitive.mjs itself, not a copy of it: the module keeps it private, so the test loads its source with one more export. */
const source = readFileSync(new URL('../sensitive.mjs', import.meta.url), 'utf8');
const { compile, simplify } = await import(`data:text/javascript,${encodeURIComponent(`${absolute(source)}\nexport { compile, simplify };`)}`);
const MATCHERS = Object.entries(BETTER_BOUGHT).map(([topic, { words }]) => [topic, words.map(compile)]);
const found = (idea) => MATCHERS.filter(([, list]) => list.some((re) => re.test(simplify(idea)))).map(([topic]) => topic);

const BOUGHT = {
  cs: [['Fakturace pro živnostníka', 'invoicing'], ['Chci vystavovat zákazníkům faktury', 'invoicing'], ['Appka na účetnictví malé firmy', 'accounting'], ['Připravit daňové přiznání', 'accounting'], ['Hromadné rozesílání e-mailů členům spolku', 'mailing']],
  en: [['Invoicing for a sole trader', 'invoicing'], ['Create invoices for my customers', 'invoicing'], ['Bookkeeping for a small company', 'accounting'], ['Fill in my tax return', 'accounting'], ['Send bulk e-mails to our members', 'mailing']],
  de: [['Rechnungen an Kunden schreiben', 'invoicing'], ['Rechnungsstellung für Selbstständige', 'invoicing'], ['Buchhaltung für eine kleine Firma', 'accounting'], ['Meine Steuererklärung vorbereiten', 'accounting'], ['Newsletter an unsere Kunden verschicken', 'mailing']],
};
const ORDINARY = {
  cs: ['Kontrola došlých faktur', 'Přehled zaplacených faktur', 'Přehled vystavených faktur', 'Sklad náhradních dílů', 'Plán dovolených', 'Kniha jízd', 'Dětská kasička', 'Podklady pro účetní', 'Podklady pro účetnictví', 'Účtenky z nákupů', 'Seznam lidí a příprava textu dopisu', 'Hromadný postup výroby', 'Rozpočet domácnosti', 'Poslat jeden e-mail, když dojde zboží'],
  en: ['Check of received invoices', 'An overview of paid invoices', 'There is an issue with invoices from suppliers', 'Spare parts in stock', 'A holiday planner', 'A logbook of trips', 'A piggy bank for children', 'Receipts for accounting', 'A household budget', 'A list of people and a draft of a letter', 'Send one e-mail when goods run out'],
  de: ['Kontrolle der Eingangsrechnungen', 'Übersicht bezahlter Rechnungen', 'Lager für Ersatzteile', 'Urlaubsplan', 'Ein Fahrtenbuch', 'Eine Spardose für Kinder', 'Belege für die Buchhaltung', 'Haushaltsbuch', 'Eine Liste von Personen und ein Briefentwurf', 'Eine E-Mail senden, wenn Ware fehlt'],
};
const texts = Object.entries(BETTER_BOUGHT).flatMap(([topic, t]) => LANGS.map((lang) => ({ topic, lang, why: t.why[lang], instead: t.instead[lang] })));

describe('words', () => {
  for (const lang of LANGS) {
    test(`${lang}: five ideas get the sentence`, () => { for (const [idea, topic] of BOUGHT[lang]) assert.deepEqual(found(idea), [topic], idea); });
    test(`${lang}: ordinary ideas do not`, () => {
      assert.ok(ORDINARY[lang].length >= 10);
      for (const idea of ORDINARY[lang]) assert.deepEqual(found(idea), [], idea);
    });
  }
  test('what we offer instead is not advised against', () => { for (const { instead } of texts) assert.deepEqual(found(instead), [], instead); });
  test('pay stays where it was', () => {
    for (const idea of ['Výpočet mezd brigádníků', 'A payroll app', 'Lohnabrechnung']) { assert.deepEqual(found(idea), [], idea); assert.deepEqual(sensitiveTopics({ idea }).map((t) => t.topic), ['payroll'], idea); }
    assert.deepEqual(Object.keys(BETTER_BOUGHT).filter((topic) => topic in SENSITIVE_TOPICS), []);
  });
});

describe('sentences', () => {
  test('one sentence why and one what instead, in three languages, never shared', () => {
    for (const { topic, lang, why, instead } of texts) for (const text of [why, instead]) assert.match(text, /^\p{Lu}[^.!?]+\.$/u, `${topic} ${lang}`);
    assert.equal(new Set(texts.flatMap((t) => [t.why, t.instead])).size, texts.length * 2);
  });
  test('no number, no link, no law', () => {
    for (const { topic, lang, why, instead } of texts) assert.doesNotMatch(`${why} ${instead}`, /\d|http|www|§|zákon|\blaw\b|gesetz/i, `${topic} ${lang}`);
  });
  const PLAN = { does: ['Ukáže seznam.'], who: 'Jen vy.', data: 'Smyšlené údaje.', undo: 'Smazané se vrátí.', check: 'Seznam se vypíše.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam.'], not: [] };
  const YES = { cs: 'ano, postavit', en: 'yes, build it', de: 'ja, bauen' };
  test('as the advice of the plan it stays whole, and "yes, build it" is a yes like any other', () => {
    for (const { topic, lang, why, instead } of texts) {
      const advice = `${why} ${instead}`;
      assert.ok(advice.length <= PLAN_LIMITS.advice, `${topic} ${lang}: ${advice.length}`);
      const comment = renderQuestion({ plan: { ...PLAN, advice } }, { files: 0, lang });
      assert.ok(isPlan(comment));
      assert.deepEqual([parseQuestion(comment).plan.advice, parseQuestion(comment).questions], [advice, []], `${topic} ${lang}`);
      assert.equal(readReply(YES[lang], 0, { plan: true, advice: true }).yes, true, lang);
    }
  });
});
