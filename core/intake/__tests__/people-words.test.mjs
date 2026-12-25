// T89g (#1077): the warning comes for ordinary words too ("santé des enfants", "voti degli studenti"), language by topic; a cell without sentences fails.
import { createRequire } from 'node:module';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SENSITIVE_TOPICS, sensitiveTopics } from '../sensitive.mjs';
import { ORDINARY, SENSITIVE } from './sentences.mjs';

const langs = createRequire(import.meta.url)('../../../wizard/js/langs.js');

const topics = (idea) => sensitiveTopics({ idea }).map((t) => t.topic);
/** The sentences of the review of #1097, all of them silent before. */
const REVIEW = {
  health: ['santé des enfants', 'salud de los niños', 'salute dei bambini', 'saúde das crianças', 'zdrowie dzieci', 'gezondheid van kinderen', 'barns helse', 'barns hälsa', 'børns sundhed', 'lasten terveys', '子供の健康', '아이들의 건강', '兒童健康', 'health of children',
    'santé des élèves', 'santé des employés', 'salud de los alumnos', 'salud de los empleados', 'salute degli alunni', 'salute dei dipendenti', 'saúde dos alunos', 'saúde dos funcionários', 'zdrowie uczniów', 'zdrowie pracowników', 'gezondheid van leerlingen', 'gezondheid van medewerkers',
    'elevenes helse', 'ansattes helse', 'elevernas hälsa', 'personalens hälsa', 'elevernes sundhed', 'medarbejdernes helbred', 'oppilaiden terveys', 'työntekijöiden terveys', '生徒の健康', '従業員の健康', '학생 건강', '직원 건강', '學生健康', '員工健康', 'health of pupils', 'health of our employees',
    'santé des patients', 'salud de los pacientes', 'salute dei pazienti', 'zdrowie pacjentów', 'patienternes helbred', 'potilaiden terveys', '患者の健康', '환자의 건강', '病患的健康'],
  evaluation: ['notes des élèves', 'voti degli studenti', 'betyg för elever', '學生成績', 'elevernes karakterer', 'elevenes karakterer', 'oppilaiden arvosanat', 'cijfers van leerlingen', 'notas de los alumnos', 'notas dos alunos', 'oceny uczniów', '生徒の成績', '학생 성적', 'známky žáků', 'grades of my students', 'Noten der Schüler'],
  attendance: ['liste de présence', 'présence des élèves', 'pasar lista'],
  payroll: ['la nomina mensual', 'zarobki', 'paie mensuelle', 'uurlonen'],
  recruitment: ['solicitudes de trabajo'],
};
/** The same words about something else. */
const NEAR = [
  'puntuar películas con mis compañeros de piso', 'La nomina del presidente', 'Noter les films avec mes élèves', 'Oceniać filmy z kolegami', 'Betygsätta filmer med kollegor', "Films beoordelen met collega's", 'Arvioida elokuvia kollegoiden kanssa', 'Valutare film con i colleghi', 'Avaliar filmes com os colegas',
  '家族の健康レシピ', '人気の健康レシピ', '아이디어와 건강 요리', '家庭健康飲食', 'A game with a health bar for kids', 'Hälsa på hos barnen', 'Notes de cours', 'Notas de clase', 'Prise de notes pour étudiants', 'Contratar un seguro', 'Contratar um seguro', 'Fichar jugadores en un juego', 'Średnia ocen filmów', 'Average grade of hiking trails', 'Neue Rezepte einstellen', 'Timer for personal training',
];

describe('sensitive topics in ordinary words', () => {
  test('the table has every language of the wizard and every topic, at least two sentences in each cell', () => {
    for (const list of [SENSITIVE, ORDINARY]) assert.deepEqual(Object.keys(list).sort(), [...langs.LANGS].sort());
    for (const [lang, cells] of Object.entries(SENSITIVE)) for (const topic of Object.keys(SENSITIVE_TOPICS)) assert.ok(new Set(cells[topic]).size >= 2, `${lang} ${topic}`);
  });
  for (const [lang, cells] of Object.entries(SENSITIVE)) {
    test(`${lang}: every sentence warns about its topic`, () => { for (const [topic, list] of Object.entries(cells)) for (const s of list) assert.ok(topics(s).includes(topic), `${topic}: ${s}`); });
    test(`${lang}: an ordinary sentence stays silent`, () => { for (const s of ORDINARY[lang]) assert.deepEqual(topics(s), [], s); });
  }
  for (const [topic, list] of Object.entries(REVIEW)) test(`${topic}: what the review found missing`, () => { for (const s of list) assert.ok(topics(s).includes(topic), s); });
  test('the same words about films, food, notes and services stay silent', () => { for (const s of NEAR) assert.deepEqual(topics(s), [], s); });
});
