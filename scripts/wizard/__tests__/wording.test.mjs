// T101f (#1161): the wizard speaks by the rules of the website (site/content/LANGUAGES.md, rules.json › language): the same check, no second list of rules.
// And the published texts get the spaces that do not break, while a message for an AI stays as it is written.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { typeset } from '#core/i18n/typography.mjs';
import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';
import { catalogOf, filePage } from '../file-page.mjs';
import { stageWizard } from '../stage.mjs';
import { json, wiz } from './helpers.mjs';

const { LANGS } = wiz('langs');
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)]));

/** What the wizard said before, one or more per language: the old address of the reader, or where the address was right, the old quotation marks. The mark of approval alone in English. */
const BEFORE = {
  en: { 'notoken.copilot.allowed': 'Copilot assignment is allowed ✓' },
  cs: { 'sky.project.big': 'Appka bude tvoje.', 'err.busy': 'Počkej minutu a zkus to znovu.', 'gate.badText': 'Napište nám a pošleme ti nový.', 'project.step1.text': 'Uvidíš ho jen ty a ten, koho pozveš.' },
  de: { 'sky.project.big': 'Die App gehört dir.', 'make.title': 'Was soll deine App können?', 'server.title': 'Hast du einen eigenen Server (Linux)?' },
  fr: { 'build.file.ready': 'Description de tes fichiers', 'file.lead': 'Tu le vois en premier.' },
  es: { 'build.devices.computer': 'En el ordenador', 'build.devices.phone': 'En el móvil', 'sky.project.big': 'La app será vuestra.' },
  it: { 'sky.project.big': 'L\'app sarà vostra.', 'file.ask': '"{name}" potrebbe essere il nome di una persona.' },
  pl: { 'build.file.kept': 'Pliki zostały u ciebie.', 'building.done.1.file': 'Claude czyta twój pomysł i pliki', 'sky.project.big': 'Aplikacja będzie Wasza.' },
  nl: { 'sky.project.big': 'De app is van jullie.', 'project.step2.text': 'Druk op GitHub op “Install”.' },
  'pt-BR': { 'build.devices.phone': 'No telemóvel', 'file.ask': '"{name}" pode ser o nome de uma pessoa.' },
  sv: { 'file.ask': '"{name}" kan vara namnet på en person.' },
  da: { 'project.step2.text': 'Tryk på “Install” på GitHub.' },
  nb: { 'file.ask': '"{name}" kan være navnet på en person.' },
  fi: { 'file.ask': '"{name}" voi olla henkilön nimi.' },
  ja: { 'sky.project.big': 'アプリはあなたのものです。', 'build.file.ready': 'あなたのファイルの説明' },
  ko: { 'sky.project.big': '앱은 여러분의 것입니다.', 'build.file.ready': '당신의 파일 설명', 'building.claude.demo.message': '내 프로젝트 {name}을 연결해 줘.' },
  'zh-TW': { 'sky.project.big': '應用程式屬於你。' },
};

/** The prompt of the hourly task inside the message for Claude is a command for a machine. In cs and de it is word for word the one Teamwain also writes into the project (core/init/__tests__/connector-guard.test.mjs), so it keeps its form. */
const PROMPT = /„[^“]*hodinova\.md[^“]*“/;
/** One text quotes the heading of the guide in the project, which still says "du" in German: a person looks for exactly those words. Only the quoted heading is left out, the rest of the text is checked. */
const HEADING = { key: 'building.pages.private', text: `„${json('locales/de/setup.json')['pages.runHeading']}“` };
const forPeople = (lang, dict) => {
  const out = { ...dict };
  if (['cs', 'de'].includes(lang)) out['ai.claude.message'] = dict['ai.claude.message'].replace(PROMPT, '');
  if (lang === 'de') out[HEADING.key] = dict[HEADING.key].replace(HEADING.text, '');
  return out;
};

describe('the rules of the website hold in the wizard', { skip: SKIP_IN_SNAPSHOT }, () => {
  const problems = async (lang, dict) => {
    const { wordingProblems } = await import('../../../site/build/wording.mjs');
    return wordingProblems(lang, { pages: new Map(), ui: forPeople(lang, dict) }, json('site/content/rules.json'));
  };
  for (const lang of LANGS) test(`${lang}: no text breaks them, and what was there before does`, async () => {
    assert.deepEqual(await problems(lang, cat[lang]), []);
    if (['cs', 'de'].includes(lang)) assert.match(cat[lang]['ai.claude.message'], PROMPT);
    if (lang === 'de') {
      assert.ok(cat.de[HEADING.key].includes(HEADING.text));
      assert.deepEqual((await problems('de', { ...cat.de, [HEADING.key]: `${cat.de[HEADING.key]} Dein Projekt` })).map((p) => p.field), [HEADING.key], 'only the heading is excused');
    }
    assert.ok(BEFORE[lang], 'every language has a text of the old kind');
    for (const [key, text] of Object.entries(BEFORE[lang])) {
      assert.ok(Object.hasOwn(cat[lang], key), key);
      assert.deepEqual([...new Set((await problems(lang, { ...cat[lang], [key]: text })).map((p) => p.field))], [key], text);
    }
  });
});

describe('the published texts', () => {
  const TO_AI = ['ai.claude.message', 'ai.claude.when.day', 'build.advisor.message', 'build.advisor.webMessage', 'build.example.booking.description', 'notoken.claude.text', 'file.text.use', 'file.consent.description', 'file.consent.public', 'handover.data.note', 'handover.title', 'handover.title.wish', 'handover.said', 'handover.data', 'handover.later', 'handover.consent', 'file.text.idea', 'file.text.pain'];
  test('Czech, Polish and French: the marks nobody types, also in the page for a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 't101f-'));
    try {
      stageWizard(dir);
      for (const lang of LANGS) {
        const published = JSON.parse(readFileSync(join(dir, `locales/${lang}/wizard.json`), 'utf8'));
        assert.deepEqual(published, catalogOf(lang), lang);
        assert.deepEqual(Object.keys(published), Object.keys(cat[lang]), lang);
        for (const key of TO_AI) assert.equal(published[key], cat[lang][key], `${lang}: ${key} goes to an AI or into the project`);
        for (const key of ['project.lead', 'file.lead']) assert.equal(published[key], typeset(cat[lang][key], lang), `${lang}: ${key}`);
      }
      const page = (lang) => JSON.parse(readFileSync(join(dir, `locales/${lang}/wizard.json`), 'utf8'));
      assert.match(page('cs')['sky.idea.under'], / a\u00a0vy rozhodnete/);
      assert.match(page('pl')['build.file.kept'], /u\u00a0Ciebie/);
      assert.match(page('fr')['make.title'], /créer\u202f\?/);
      assert.deepEqual(page('en'), cat.en);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    for (const lang of LANGS) for (const key of ['file.consent.description', 'file.consent.public']) assert.ok(filePage(lang).includes(`${JSON.stringify(key)}:${JSON.stringify(cat[lang][key])}`), `${lang}: the record of the consent has ${key} word for word`);
    assert.ok(filePage('cs').includes(JSON.stringify(catalogOf('cs')['file.drop'])) && catalogOf('cs')['file.pain.label'] === cat.cs['file.pain.label']);
  });
  test('the files hold ordinary spaces: the marks come from one place', () => {
    for (const lang of LANGS) for (const [key, text] of Object.entries(cat[lang])) assert.doesNotMatch(text, /[\u00a0\u202f]/, `${lang}: ${key}`);
  });
  test('one letter holds on to the code behind it', () => {
    assert.equal(typeset('Viz k `x` a `y z`', 'cs'), 'Viz k\u00a0`x` a\u00a0`y z`');
    assert.equal(typeset('Voir « `x` » ; `a ;`', 'fr'), 'Voir «\u00a0`x`\u00a0»\u202f; `a ;`');
  });
});
