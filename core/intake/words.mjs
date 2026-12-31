// core/intake/words.mjs — the words of the sensitive topics in the other languages of the wizard (T89g, #1077); cs, en and de stand in sensitive.mjs, which joins both and explains `*` and `~`.
// Every page for a file has all of them: the language of an idea is not the language of the page. More signs than there:
// `~~` = at most three other words between; `(a|b)` = one of them; a word WITH diacritics counts only written with them ("lön" is pay, "lon" a longitude), one without counts both ways, ł ø æ are l o ae in it.
// `~-` = `~~` that does not cross "with" or "by". Topics that need a word for people next to them ("santé des enfants") are in words-people.mjs.
// Japanese, Korean and Chinese are found anywhere in the text, they have no spaces to go by; `…` = at most ten other characters of the same sentence.
// Before adding a word: it is tried on EVERY language, so it must not be an ordinary one in another ("placa", "place", "paga", "jornal" are left out).
export const WORDS = Object.freeze({
  payroll: [
    /* da */ 'løn', 'lønnen', 'lønninger*', 'lonsed*', 'lonudbetaling*', 'lonberegning*', 'lonsystem*', 'lonoversigt*', 'timelon', 'timelonnen', 'manedslon*',
    /* nb */ 'lønn', 'lønnen', 'lonnsslipp*', 'lonnsutbetaling*', 'lonnsberegning*', 'lonnskjoring*', 'lonnsoversikt*', 'timelonn*', 'manedslonn*',
    /* sv */ 'lön', 'lönen', 'löner', 'lönerna', 'lonespec*', 'lonebesked*', 'loneutbetaln*', 'loneberakning*', 'lonelista*', 'lonesystem*', 'lonehantering*', 'lonekostnad*', 'loneoversikt*', 'lonekorning*', 'manadslon*', 'timlon*',
    /* fi */ 'palkka', 'palkkaa', 'palkan*', 'palkat', 'palkkoja', 'palkkojen', 'palkoista', 'palkasta', 'palkkala*', 'palkkalis*', 'palkkaku*', 'palkkatie*', 'palkkato*', 'tuntipalk*', 'kuukausipalk*',
    /* nl */ 'salaris*', 'lonen', 'loonstro*', 'loonadministratie*', 'loonbetaling*', 'loonberekening*', 'uurloon*', 'maandloon*', 'brutoloon', 'nettoloon', '(het|hun|verkeerd|juiste) loon', 'loon (bereken*|uitbetal*)', 'loon ~~ (medewerker*|werknemer*|personeel)',
    /* fr */ 'salaire*', 'la paie', 'de paie', 'une paie', 'paie des (salarie*|employe*)', 'remuneration*',
    /* es */ 'nómina', 'nóminas', 'nominas', 'nomina de', 'sueldo*',
    /* it */ 'stipendio', 'stipendi', 'bust* paga', 'cedolin*', 'retribuzion*',
    /* pt */ 'folha* de pagamento*', 'holerite*', 'contracheque*', 'contra cheque*', 'remuneracao', 'remuneracoes',
    /* pl */ 'płac', 'płaca', 'płace', 'płacy', 'list* plac', 'place pracownik*', 'pensja', 'pensje', 'pensji', 'wynagrodzen*', 'wyplat*', 'zarobk* pracownik*',
    /* ja */ '給与', '給料', '賃金', '月給', '時給', '賞与', /* ko */ '급여', '월급', '임금…(계산|지급|대장)', '최저임금', '시급…계산', '연봉', '봉급', /* zh */ '薪資', '薪水', '工資', '薪酬', '月薪', '時薪', '發薪',
  ],
  health: [
    /* da */ 'helbred*', 'sundhedsdata', 'sundhedsoplysning*', 'sygdom*', 'patienter', 'patientliste*', 'patientjournal*', 'medicin', 'medicinen', 'sygemelding*', 'sygefravaer*', 'blodtryk*', 'diagnoser', 'allergi*',
    /* nb */ 'om helse', 'min helse', 'helsedata', 'helseopplysning*', 'helseinformasjon*', 'helsejournal*', 'helsetilstand*', 'sykdom*', 'pasient*', 'medisin', 'medisiner', 'sykemelding*', 'sykefravaer*',
    /* sv */ 'om halsa', 'min halsa', 'halsodata', 'halsouppgift*', 'halsotillstand*', 'halsojournal*', 'sjukdom*', 'sjukskrivning*', 'sjukfranvaro*', 'lakemedel*', 'blodtryck*', 'lakarbesok*', 'patientuppgift*',
    /* fi */ 'terveystie*', 'terveydentila*', 'terveyteni', 'terveyttani', 'potilas*', 'potilai*', 'sairau*', 'sairasloma*', 'sairaspoissaolo*', 'laakity*', 'laakkee*', 'verenpain*', 'diagnoosi*',
    /* nl */ 'gezondheidsgegeven*', 'gezondheidstoestand*', 'gezondheidsdossier*', 'gezondheidsklacht*', 'mijn gezondheid', 'over gezondheid', 'ziekte*', 'ziekmelding*', 'medicijn*', 'bloeddruk*',
    /* fr */ 'de sante', 'ma sante', '(suivi*|suivre) ~~ sante', 'maladie*', 'dossier* medica*', 'arret* maladie', 'medicament*', 'tension arterielle', 'ordonnance* medica*',
    /* es */ 'de salud', 'mi salud', 'salud mental', 'histori* clinic*', 'historial* medico*', 'enfermedad*', 'paciente*', 'medicacion*', 'presion arterial', 'tension arterial', 'diagnostico* medico*', 'baja* medica*',
    /* it */ 'sulla salute', 'di salute', 'la mia salute', 'salute mentale', 'dati sanitari*', 'cartell* clinic*', 'malattia', 'malattie', 'paziente', 'pazienti', 'farmaco', 'farmaci', 'medicinali', 'pressione (sanguigna|arteriosa)', 'diagnosi',
    /* pt */ 'de saude', 'minha saude', 'saude mental', 'historico medico', 'prontuario*', 'doenca*', 'remedio*', 'pressao arterial', 'atestado* medico*', 'licenca* medica*',
    /* pl */ 'stan* zdrowia', 'o zdrowiu', 'dane ~~ zdrow*', 'moje* zdrowi*', 'zdrowie psychiczne', 'chorob*', 'pacjent*', 'leki', 'lekow', 'lekarstw*', 'cisnieni* krwi',
    /* ja */ '健康(診断|状態|データ|記録|管理|情報)', '健康に関するデータ', '病気', '病歴', '持病', '患者', '診断書', '診断結果', '服薬', 'お薬', '飲み薬', '処方', '血圧', '通院', 'アレルギー', '電子カルテ',
    /* ko */ '건강 ?(검진|상태|기록|정보|관리|데이터)', '건강에 관한 데이터', '질병', '질환', '환자', '진단서', '혈압', '복약', '투약', '처방', '알레르기',
    /* zh */ '健康(資料|狀況|紀錄|記錄|檢查|管理)', '疾病', '病歷', '病患', '病人', '患者', '診斷(證明|結果)', '用藥', '服藥', '處方', '血壓', '過敏', '病假', '症狀',
  ],
  attendance: [
    /* da */ 'fremmode*', 'arbejdstid*', 'timeregistrering*', 'tidsregistrering*', 'timesed*', 'stempelur*', /* nb */ 'oppmote*', 'arbeidstid*', 'timeliste*', 'stemplingsur*', 'fravaer*',
    /* sv */ 'narvaro*', 'franvaro*', 'arbetstid*', 'tidrapport*', 'tidsrapport*', 'timrapport*', 'stampelklock*', /* fi */ 'lasnaolo*', 'poissaolo*', 'tyoaika*', 'tyoaja*', 'tyotun*', 'tuntikirjau*', 'tuntilista*', 'kellokort*',
    /* nl */ 'aanwezigheid*', 'urenregistratie*', 'werktijd*', 'werkuren', 'gewerkte uren', 'prikklok*', 'urenstaat*', 'urenstaten', 'tijdregistratie*', 'tijdsregistratie*', 'urenbriefje*', 'ziekteverzuim*',
    /* fr */ 'presences', '(heures|temps) de travail', 'heures travaillees', 'feuille* de (temps|presence*)', 'feuille* d heures', 'registre* de presence*', 'pointage*', 'pointeuse*', 'emargement*',
    /* es */ '(control|registro|lista*) de asistencia*', 'asistencia ~~ (persona*|emplead*|trabajador*|alumn*)', '(control|registro) horario', 'registro de jornada', 'jornada laboral', 'horas trabajadas', '(control|registro) de fichaje*', 'parte* de horas',
    /* it */ 'presenze', 'ore lavorate', 'orari* di lavoro', 'timbratur*', 'timbrare il cartellino',
    /* pt */ 'horas trabalhadas', '(folha*|controle|registro|cartao) de ponto', 'ponto eletronico', 'bater (o )?ponto', 'jornada de trabalho', '(lista*|controle|registro) de presenca*', 'presenca ~~ (pessoa*|funcionari*|alun*)',
    /* pl */ 'obecnosc*', 'nieobecnosc*', 'czas* pracy', 'ewidencj* ~~ (godzin*|czasu)', 'przepracowan*', 'godzin* pracy pracownik*',
    /* ja */ '勤怠', '出退勤', '退勤', '出勤(簿|管理|記録|時間)', '勤務(時間|表)', '労働時間', 'タイムカード', '出欠', '残業', /* ko */ '근태', '출퇴근…(기록|관리|체크|부)', '출근부', '출석', '근[무로] ?시간', '타임카드', '(초과|연장) ?근무',
    /* zh */ '出勤', '出缺勤', '考勤', '工時', '工作時數', '(上班|上下班|員工)…打卡', '打卡(紀錄|記錄)', '點名',
  ],
  evaluation: [
    /* da, nb */ '(vurder*|bedom*|evaluer*) ~- (medarbejder*|medarbeider*|ansatt*|elev*|student*|studerende|kolleg*|mennesker)', '(medarbejder|medarbeider|ansatt)(samtale|vurdering|udviklingssamtale)*', 'praestationsvurdering*',
    /* sv */ '(bedom*|utvarder*|betygsatt*) ~- (medarbetar*|anstalld*|elev*|student*|kolleg*|manniskor)', 'medarbetarsamtal*', 'utvecklingssamtal*', 'prestationsbedomning*',
    /* fi */ '(arvioi*|arviointi*|arvostel*) ~- (tyontekij*|henkilost*|oppila*|opiskelij*|kollego*)(?! kanssa)', '(tyontekij*|henkilosto*|oppila*|opiskelij*|kollego*|ihmisten) ~- arvioi*', 'kehityskeskustelu*', 'suoritusarvio*',
    /* nl */ '(beoordel*|evalue*|evaluatie*) ~- (medewerker*|werknemer*|personeel*|leerling*|student*|collega*|mensen)', '(medewerkers|werknemers|personeel|leerlingen|studenten|collega s) ~- beoordelen', 'functioneringsgesprek*', 'beoordelingsgesprek*', 'personeelsbeoordeling*',
    /* fr */ '(evaluation*|evaluer|noter|notation*) ~- (employe*|salarie*|collaborat*|eleve*|etudiant*|collegue*|personnel|personnes)', 'entretien* (annuel* )?d evaluation',
    /* es */ '(evalua*|calificar|calificacion*|valorar|valoracion*|puntuar) ~- (emplead*|trabajador*|alumn*|estudiante*|companer*|personas)', 'evalua* (del|al) personal', 'evaluacion* de[l]? desempeno',
    /* it */ '(valutar*|valutazion*) ~- (dipendent*|collaborator*|student*|alliev*|alunn*|collegh*|persone)', 'valutazion* del personale', 'colloqui* di valutazione',
    /* pt */ 'avalia* ~- (funcionari*|colaborador*|empregad*|alun*|estudante*|colega*|pessoas)', 'avaliac* de desempenho',
    /* pl */ 'ocen* ~- (?![^ |]*ami )(pracownik*|podwladn*|uczni*|student*|koleg*|kolezan*|personelu|ludzi)', 'rozmow* ocenia*',
    /* ja */ '人事(評価|考課)', '業績評価', '(社員|従業員|スタッフ|部下|生徒|学生|人)[のを]…?評価', '評価面談', '勤務評定', '成績評価', /* ko */ '인사 ?(평가|고과)', '(근무|성과|다면) ?평가', '(직원|사원|학생|동료|부하|사람)…평가',
    /* zh */ '(員工|學生|同事|下屬|人員)…(評估|評分|評價|考核|考績)', '(評估|考核|評分)…(員工|學生|同事|下屬)', '對人的評估', '績效(考核|評估|面談)', '工作績效', '考績',
  ],
  recruitment: [
    /* da, nb */ 'ansogere', 'jobansog*', 'sokere', 'jobbsok*', 'jobsamtale*', 'jobbintervju*', 'ansaettelsessamtale*', 'cv er', 'rekrutt*',
    /* sv */ 'arbetssokande*', 'jobbsokande*', 'jobbansok*', 'anstallningsintervju*', 'rekryt*', /* fi */ 'tyonhaki*', 'tyohakemu*', 'hakijat', 'hakijoi*', 'tyohaastattelu*',
    /* nl */ 'sollicit*', 'kandidaat*', 'werving*', 'vacature*', 'personeelsselectie', /* fr, es, it, pt */ 'candidat*', 'curriculum vitae', 'curriculums',
    /* fr */ 'recruter', '(les|des|tri*) cv', 'trier ~~ cv', 'entretien* d embauche', 'embauche*', /* es */ 'reclutamiento*', '(seleccion|contratacion) de personal', 'entrevista* de trabajo', 'solicitud* de empleo', 'aspirante*',
    /* it */ 'reclutamento*', 'selezione del personale', 'colloqui* di lavoro', 'assunzion* (di personale|di dipendenti)', /* pt */ 'recrutamento*', 'processo* seletivo*', 'entrevista* de emprego', 'vaga* de emprego', 'curriculos', 'contratacao de funcionari*',
    /* pl */ 'rekrutac*', 'kandydat*', 'rozmow* (kwalifikacyjn*|o prace)', 'podani* o prace', 'zyciorysy', 'zyciorysow',
    /* ja */ '応募者', '候補者', '採用(選考|活動|管理|面接|候補)', '人材採用', '(新卒|中途)採用', '書類選考', '履歴書…(管理|選|比較|整理)', '職務経歴書', /* ko */ '지원자', '채용', '입사 ?지원', '후보자', '구직자', '이력서…(관리|비교|심사|정리)', '면접자',
    /* zh */ '應徵', '求職者', '招聘', '候選人', '應聘', '徵才', '人才招募', '招募…員工', '履歷…(篩選|比較|整理)', '(篩選|比較|整理)…履歷', '面試(者|紀錄|評)',
  ],
});

/** Words that count only as a whole name, see `alone` in sensitive.mjs. */
export const ALONE = Object.freeze({ health: ['sante', 'salud', 'salute', 'saude', 'zdrowie', 'gezondheid', 'helbred', 'sundhed', 'helse', 'halsa', 'terveys', '健康', '건강'] });

/** More of PEOPLE: names of columns. */
export const PEOPLE = [
  'navn', 'navne', 'namn', 'fornavn*', 'efternavn*', 'etternavn*', 'fornamn*', 'efternamn*', 'medarbejder*', 'medarbeider*', 'medarbetar*', 'ansatt*', 'anstalld*', 'elev', 'elever', 'eleven', 'pasient*', 'barn',
  'nimi', 'etunimi*', 'sukunimi*', 'tyontekija*', 'potilas*', 'oppilas*', 'henkilo*', 'jasen*', 'lapsi', 'lapset', 'naam', 'voornaam*', 'achternaam*', 'medewerker*', 'werknemer*', 'leerling*',
  'nom', 'noms', 'prenom*', 'employe', 'employes', 'salarie', 'eleve', 'eleves', 'membre*', 'personne*', 'enfant*', 'nombre', 'apellido*', 'emplead*', 'alumn*', 'miembro*', 'nino', 'ninos', 'nina', 'ninas', 'paciente*',
  'nome', 'nomi', 'cognom*', 'dipendent*', 'alunn*', 'pazient*', 'bambin*', 'sobrenome*', 'funcionari*', 'alun*', 'crianca*', 'imie', 'imiona', 'nazwisk*', 'pracownik*', 'uczen', 'uczni*', 'dziecko', 'dzieci', 'pacjent*',
  '氏名', '名前', '社員', '従業員', '患者', '生徒', '이름', '성명', '직원', '환자', '학생', '姓名', '員工', '學生', '病患',
];

/** More of PEOPLE_TITLES: titles above a table. */
export const PEOPLE_TITLES = [
  'medarbejdere', 'medarbeidere', 'medarbetare', 'ansatte', 'anstallda', 'elever', 'patienter', 'pasienter', 'tyontekijat', 'potilaat', 'oppilaat', 'medewerkers', 'werknemers', 'leerlingen',
  'employes', 'eleves', 'etudiants', 'empleados', 'alumnos', 'estudiantes', 'pacientes', 'dipendenti', 'alunni', 'pazienti', 'funcionarios', 'alunos', 'pracownicy', 'pracownikow', 'pacjenci', 'pacjentow', 'uczniowie', 'uczniow',
  '(社員|従業員|患者|生徒)(名簿|一覧|リスト)', '(직원|환자|학생) ?(명단|목록)', '(員工|學生|病患)(名單|名冊|清單)',
];
