// T89g (#1077): sensitive topics written in the other languages of the wizard: found whatever the language of the page is, an ordinary idea in the same language stays silent.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { sensitiveTopics } from '../sensitive.mjs';
import { MORE } from '../texts/index.mjs';

const topics = (idea, more) => sensitiveTopics({ idea, ...more }).map((t) => t.topic);

/** language -> topic -> ideas a person may write. */
const IDEAS = {
  da: { payroll: ['Beregn løn til medarbejderne', 'Lønsedler til butikken'], health: ['Mit helbred dag for dag', 'Liste over patienter', 'Notere blodtryk'], attendance: ['Fremmøde i klubben', 'Timeregistrering for holdet'], evaluation: ['Vurdering af medarbejdere', 'Medarbejdersamtaler hvert år'], recruitment: ['Sortere ansøgere', 'Jobansøgninger til lageret'] },
  nb: { payroll: ['Regne ut lønn til de ansatte', 'Lønnsslipper'], health: ['Helseopplysninger om barna', 'Pasientliste', 'Notere blodtrykket'], attendance: ['Oppmøte på kurset', 'Timelister for laget'], evaluation: ['Vurdere ansatte', 'Medarbeidersamtaler'], recruitment: ['Sammenligne søkere', 'Jobbsøknader'] },
  sv: { payroll: ['Räkna ut lön till personalen', 'Lönespecifikationer', 'Löner'], health: ['Min hälsa varje dag', 'Sjukdomar i familjen', 'Läkemedelslista'], attendance: ['Närvaro på kursen', 'Tidrapporter för laget'], evaluation: ['Bedömning av medarbetare', 'Utvecklingssamtal'], recruitment: ['Jämföra arbetssökande', 'Rekrytering till lagret'] },
  fi: { payroll: ['Laske työntekijöiden palkat', 'Palkkalaskelmat', 'Tuntipalkka'], health: ['Terveystiedot perheelle', 'Potilaslista', 'Verenpaineen seuranta'], attendance: ['Läsnäolot kurssilla', 'Työajan seuranta'], evaluation: ['Arvioida työntekijöitä', 'Oppilaiden arviointi'], recruitment: ['Työhakemukset yhteen paikkaan', 'Hakijoiden vertailu'] },
  nl: { payroll: ['Salarissen berekenen', 'Loonstroken voor het team'], health: ['Gezondheidsgegevens van het gezin', 'Ziektedagen van de kinderen', 'Bloeddruk bijhouden'], attendance: ['Aanwezigheid bij de les', 'Urenregistratie voor het team'], evaluation: ['Beoordeling van medewerkers', 'Leerlingen beoordelen'], recruitment: ['Sollicitaties sorteren', 'Kandidaat kiezen'] },
  fr: { payroll: ['Calculer les salaires', 'Fiches de paie'], health: ['Suivi de ma santé', 'Données de santé', 'Les maladies des enfants'], attendance: ['Feuille de présence', 'Heures travaillées par semaine', 'Pointage du personnel'], evaluation: ['Évaluation des employés', 'Noter mes élèves'], recruitment: ['Trier les candidatures', "Entretiens d'embauche"] },
  es: { payroll: ['Calcular la nómina', 'Sueldos del equipo', 'Salarios'], health: ['Datos de salud de mi familia', 'Lista de pacientes', 'Presión arterial'], attendance: ['Control de asistencia', 'Horas trabajadas'], evaluation: ['Evaluar a mis empleados', 'Evaluación de desempeño'], recruitment: ['Comparar candidatos', 'Selección de personal'] },
  it: { payroll: ['Calcolare gli stipendi', 'Buste paga'], health: ['Dati sulla salute', 'Elenco dei pazienti', 'Malattie dei bambini'], attendance: ['Presenze al corso', 'Ore lavorate'], evaluation: ['Valutazione dei dipendenti', 'Valutare gli studenti'], recruitment: ['Confrontare i candidati', 'Colloqui di lavoro'] },
  'pt-BR': { payroll: ['Calcular salários', 'Folha de pagamento'], health: ['Dados de saúde da família', 'Lista de pacientes', 'Pressão arterial'], attendance: ['Folha de ponto', 'Lista de presença', 'Horas trabalhadas'], evaluation: ['Avaliação de funcionários', 'Avaliar meus alunos'], recruitment: ['Organizar currículos', 'Processo seletivo'] },
  pl: { payroll: ['Obliczanie wynagrodzeń', 'Lista płac', 'Wypłaty dla pracowników', 'wyplata co miesiac'], health: ['Dane o zdrowiu dzieci', 'Lista pacjentów', 'Choroby w rodzinie'], attendance: ['Obecność na zajęciach', 'Ewidencja czasu pracy'], evaluation: ['Ocena pracowników', 'Oceniać uczniów'], recruitment: ['Porównać kandydatów', 'Rekrutacja do magazynu'] },
  ja: { payroll: ['従業員の給与を計算するアプリ', 'バイトの時給の計算'], health: ['家族の健康記録', '患者のリスト', '毎日の血圧をつけたい'], attendance: ['勤怠管理', 'タイムカードの代わり'], evaluation: ['社員を評価するアプリ', '人事評価のまとめ'], recruitment: ['応募者の一覧', '履歴書を比較したい'] },
  ko: { payroll: ['직원급여를 계산하는 앱', '아르바이트 월급 정리'], health: ['가족 건강 기록', '환자 목록', '매일 혈압을 적기'], attendance: ['근태 관리', '수업 출석을 확인'], evaluation: ['직원을 평가하는 앱', '인사평가 정리'], recruitment: ['지원자 비교', '이력서를 정리하는 앱'] },
  'zh-TW': { payroll: ['計算員工薪資的應用程式', '兼職時薪'], health: ['家人的健康紀錄', '病患名單', '每天記錄血壓'], attendance: ['團隊出勤表', '員工上下班打卡'], evaluation: ['員工績效考核', '給學生的作業評分'], recruitment: ['整理應徵者', '比較履歷'] },
};
/** Films, recipes, games, trips and a few words that look like a topic of another language. */
const ORDINARY = {
  da: ['Bedømme film, vi har set', 'Opskrifter til hele familien', 'Det lønner sig at køre med tog', 'Et spil med ansigter og point', 'Liste over bøger'],
  nb: ['Vurdere filmer vi har sett', 'Oppskrifter for familien', 'Lønner det seg å ta toget?', 'Pensjonatet ved sjøen', 'Bokliste'],
  sv: ['Betygsätta filmer', 'Bokning av salar', 'Recept för hela familjen', 'En lista med böcker', 'Lon och lat för varje plats'],
  fi: ['Arvioida elokuvia', 'Reseptit perheelle', 'Luettelo kirjoista', 'Palkinnot pelissä', 'Matkan suunnittelu'],
  nl: ['Films beoordelen', 'Recepten voor het gezin', 'Een lijst met boeken', 'Een route zonder heuvels', 'Beoordeling van restaurants'],
  fr: ['Noter les films que nous avons vus', 'Un plat par jour', 'Le plat du jour du restaurant', 'Liste de livres', 'Qui paie quoi dans le groupe', "Entretien annuel de la voiture"],
  es: ['Valorar las películas que hemos visto', 'Recetas para la familia', 'Placa del coche', 'Lista de libros', 'Quién paga la cena', 'Entrenador personal: evaluar rutas'],
  it: ['Valutare i film che abbiamo visto', 'Ricette per la famiglia', 'Chi paga la cena', 'Elenco di libri', 'La nomina del presidente', 'Convertire una valuta'],
  'pt-BR': ['Avaliar os filmes que vimos', 'Receitas para a família', 'Jornal do bairro', 'Lista de livros', 'O ponto de ônibus mais perto', 'Placa do carro'],
  pl: ['Ocena filmów, które widzieliśmy', 'Przepisy dla rodziny', 'Plac zabaw w okolicy', 'Lista książek', 'Ocean i ryby', 'Godziny otwarcia sklepów'],
  ja: ['見た映画を評価するアプリ', '家族のレシピ', '本のリスト', '旅行の計画', 'レストランの評価をまとめる'],
  ko: ['본 영화를 평가하는 앱', '가족 요리법', '책 목록', '출근길에 듣는 음악', '여행 계획'],
  'zh-TW': ['為看過的電影評分', '家庭食譜', '書單', '景點打卡地圖', '投資績效圖表', '旅行計畫'],
};

describe('sensitive topics in the other languages', () => {
  test('every language has its ideas and ordinary sentences here', () => { for (const list of [IDEAS, ORDINARY]) assert.deepEqual(Object.keys(list).sort(), Object.keys(MORE).sort()); });
  for (const lang of Object.keys(IDEAS)) {
    test(`${lang}: found, whatever the language of the page is, in a file and without a composed form too`, () => {
      for (const [topic, ideas] of Object.entries(IDEAS[lang])) for (const idea of ideas) {
        for (const page of [lang, 'en', 'cs', undefined]) assert.deepEqual(topics(idea, { lang: page }), [topic], idea);
        assert.deepEqual(topics('Seznam', { file: idea.toUpperCase() }), [topic], idea);
        assert.deepEqual(topics(idea.normalize('NFD')), [topic], `${idea} (NFD)`);
      }
    });
    test(`${lang}: an ordinary idea says nothing, neither does the same text in a file or a column`, () => {
      for (const text of ORDINARY[lang]) for (const more of [{ idea: text }, { idea: 'Seznam', file: text }, { idea: 'Seznam', columns: [[text]] }]) assert.deepEqual(topics(more.idea, more), [], text);
    });
  }
  test('a bare "health" counts in a table of people, not in a budget', () => {
    for (const [name, health, food] of [['Navn', 'Helbred', 'Mad'], ['Namn', 'Hälsa', 'Mat'], ['Nimi', 'Terveys', 'Ruoka'], ['Naam', 'Gezondheid', 'Eten'], ['Nom', 'Santé', 'Repas'], ['Nombre', 'Salud', 'Comida'], ['Nome', 'Salute', 'Cibo'], ['Nome', 'Saúde', 'Comida'], ['Imię', 'Zdrowie', 'Jedzenie'], ['氏名', '健康', '食費'], ['이름', '건강', '식비'], ['姓名', '健康', '餐費']]) {
      assert.deepEqual(topics('Seznam', { columns: [[name, `${health} (1-5)`]] }), ['health'], name);
      if (health !== 'Helbred') assert.deepEqual(topics('Seznam', { columns: [[food, health]] }), [], food);
    }
    assert.deepEqual(topics('Seznam', { columns: [['部署', '健康']], titles: [['社員一覧']] }), ['health']);
  });
  test('a pair never spans two sentences, and long text without spaces takes no quadratic time', () => {
    assert.deepEqual(topics('社員のリスト。映画の評価。'), []);
    assert.deepEqual(topics('Lista empleados. Evaluar películas.'), []);
    const started = performance.now();
    for (const word of ['社員', '직원', '員工', 'evaluar ', 'løn', '評価']) assert.ok(topics(word.repeat(100_000)).length <= 1);
    assert.ok(performance.now() - started < 5000);
  });
});
