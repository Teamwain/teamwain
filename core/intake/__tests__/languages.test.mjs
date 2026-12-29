// T89g (#1077): the reader in every language of the wizard: nothing left in English, nothing missing, the same consents, and sensitive topics known in all of them.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { redactSecrets } from '#core/redact/index.mjs';
import { createRequire } from 'node:module';
import { privateDescription } from '../private.mjs';
import { SENSITIVE_TOPICS, sensitiveTopics } from '../sensitive.mjs';
import { MORE } from '../texts/index.mjs';
import { describeExcel, readExcel } from '../xlsx/index.mjs';
import { cleaner } from '../xlsx/clean.mjs';
import { TEXTS, say } from '../xlsx/texts.mjs';
import { workbook } from './build.mjs';

const { LANGS } = createRequire(import.meta.url)('../../../wizard/js/langs.js');
const OWN = Object.keys(MORE);
const topics = (idea) => sensitiveTopics({ idea }).map((t) => t.topic);
const holders = (text) => (text.match(/\{\w+\}/g) ?? []).sort();

/** Words that really are the same as in English; anything else equal to it was forgotten. */
const SAME = {
  quote: ['nl', 'pt-BR', 'ja', 'ko', 'zh-TW'], options: ['fr'], 'kind.name': [], 'kind.email': ['da', 'nl', 'pl', 'fr', 'it', 'pt-BR'], 'kind.date': ['fr'], 'kind.text': ['sv'], 'kind.percent': ['nl'], 'type.text': ['sv'], 'type.date': ['fr'], 'type.percent': ['nl'],
  'unread.images': ['fr'], 'private.macro': ['nl', 'fr', 'es', 'it', 'pt-BR'], 'private.module': ['nl', 'fr'], 'private.file': ['it'],
};
function checkReader(lang, texts) {
  assert.deepEqual(Object.keys(texts).sort(), Object.keys(TEXTS.en).sort(), `${lang}: the same keys`);
  for (const [key, en] of Object.entries(TEXTS.en)) {
    const text = texts[key];
    assert.ok(text.trim(), `${lang} ${key}`);
    assert.deepEqual(holders(text), holders(en), `${lang} ${key}: placeholders`);
    if (OWN.includes(lang)) assert.equal(text === en && !SAME[key]?.includes(lang), false, `${lang} ${key}: "${en}" left in English?`);
    // a name of the file stands between marks that clean.mjs takes out of it, so it cannot close them
    for (const [, open, close] of text.matchAll(/(\S)\s?\{(?:name|macro|text)\}\s?(\S)/g)) if (/[\p{Pi}\p{Pf}"「」『』„]/u.test(open)) assert.equal(cleaner()(`a${open}${close}b`), 'ab', `${lang} ${key}`);
    assert.equal(redactSecrets(text), text, `${lang} ${key}: looks like a secret`);
  }
  for (const [kind, n] of [['sheet', 1], ['macro', 2], ['column', 'C'], ['number', 1]]) assert.ok(texts['private.intro'].includes(texts[`private.${kind}`].replace('{n}', n)), `${lang}: the introduction names the labels as they are`);
}

describe('the texts of the reader', () => {
  test('every language of the wizard has them', () => assert.deepEqual(Object.keys(TEXTS).sort(), [...LANGS].sort()));
  for (const lang of LANGS) test(`${lang}: complete, with the same placeholders, not in English`, () => checkReader(lang, TEXTS[lang]));
  test('mutations: a lost key, a forgotten English sentence, a lost placeholder and a mark a file can write are caught', () => {
    const { intro, ...lost } = TEXTS.fr;
    for (const bad of [lost, { ...TEXTS.fr, intro: TEXTS.en.intro }, { ...TEXTS.fr, sheets: 'Feuilles.' }, { ...TEXTS.fr, quote: '「{text}」' }]) assert.throws(() => checkReader('fr', bad), assert.AssertionError);
  });
  test('a description in any language hides the same places and no word of its own sentences', async () => {
    const book = await readExcel(workbook({ sheets: [{ name: 'Zelenka', rows: [['Jméno', 'Novák'], ['Jana', 48200], ['Petr', { f: 'B2*48200' }]] }] }), { keepValues: true });
    const shape = (lang) => { const { text, hidden } = privateDescription(book, { lang }); return [hidden.map((h) => [h.id, h.kind]), text.split('…').length - TEXTS[lang]['private.intro'].split('…').length, text.split('\n').length]; };
    for (const lang of LANGS) {
      assert.deepEqual(shape(lang), shape('en'), lang);
      for (const text of [privateDescription(book, { lang }).text, describeExcel(book, lang)]) assert.doesNotMatch(text, /\{\w+\}|undefined/, lang);
      assert.ok(privateDescription(book, { lang }).text.includes(say(lang, 'private.values')), lang);
    }
  });
});

/** Changed a text? Raise the `version` of its topic in sensitive.mjs, then the pin: apps ask again only when the version moves. */
const PINS = {
  payroll: '1:32b581ce7b31',
  health: '1:17f78dac3196',
  attendance: '1:22ef4055a259',
  evaluation: '1:2d560acef560',
  recruitment: '2:b375034936ef',
};
describe('the warnings and consents', () => {
  const ofTopic = (topic, lang) => ({ ...MORE[lang].topics[topic], lang });
  test('every topic in every language, no English, no text shared by two topics; the versions are the ones of the Czech and English sentences', () => {
    for (const lang of OWN) {
      assert.deepEqual(Object.keys(MORE[lang].topics), Object.keys(SENSITIVE_TOPICS), lang);
      const all = Object.values(MORE[lang].topics).flatMap((t) => [t.warning, t.consent]);
      assert.equal(new Set(all).size, 10, lang);
      for (const [topic, { version, warning, consent }] of Object.entries(SENSITIVE_TOPICS)) {
        assert.deepEqual(Object.keys(MORE[lang].topics[topic]).sort(), ['consent', 'warning']);
        for (const l of ['cs', 'en', 'de']) assert.ok(!all.includes(warning[l]) && !all.includes(consent[l]), `${lang} ${topic}`);
        const [found] = sensitiveTopics({ idea: consent.en, lang }).filter((t) => t.topic === topic);
        assert.deepEqual(found, { topic, version, ...MORE[lang].topics[topic] });
        assert.ok(topics(found.consent).includes(topic), `${lang} ${topic}: the consent names its own data`);
        assert.ok(found.consent.length <= 500, 'the wizard takes no longer sentence (MAX_SENTENCE)');
      }
    }
  });
  test('the consent is one sentence of the person: it starts the same in every topic', () => {
    const START = { da: 'Jeg ved, at appen kommer til at arbejde med ', nb: 'Jeg vet at appen kommer til å arbeide med ', sv: 'Jag vet att appen kommer att arbeta med ', fi: 'Tiedän, että sovellus käsittelee ', nl: 'Ik weet dat de app met ', fr: "Je sais que l'appli travaillera avec ", es: 'Sé que la app trabajará con ', it: "So che l'app lavorerà con ", 'pt-BR': 'Sei que o app vai trabalhar com ', pl: 'Wiem, że aplikacja będzie pracować z ', ja: 'アプリが', ko: '앱이 ', 'zh-TW': '我知道這個應用程式會處理' };
    for (const lang of OWN) for (const topic of Object.keys(SENSITIVE_TOPICS)) assert.ok(ofTopic(topic, lang).consent.startsWith(START[lang]), `${lang} ${topic}`);
  });
  test('a text cannot change without its version', () => {
    const pins = Object.fromEntries(Object.entries(SENSITIVE_TOPICS).map(([topic, { version }]) => [topic, `${version}:${createHash('sha256').update(JSON.stringify(OWN.map((lang) => MORE[lang].topics[topic]))).digest('hex').slice(0, 12)}`]));
    assert.deepEqual(pins, PINS);
  });
});
