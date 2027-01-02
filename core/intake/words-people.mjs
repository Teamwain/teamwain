// core/intake/words-people.mjs — sensitive topics said with ordinary words (T89g, #1077): "santé des enfants", "voti degli studenti". The first word alone is no topic (healthy food, notes, a film with points),
// it counts next to a word for people. Signs as in words.mjs, and `~-` = `~~` that does not cross "with" or "by": "puntuar películas con mis compañeros" rates films, not people.
// Order: what the topic is about, then the people; `before` = the people stand first ("elevernes karakterer", "lasten terveys").

/** Children, pupils, staff, patients, family, in every form a sentence puts them in. */
const PEOPLE = {
  nordic: '(barn|barna|barnet|barnets|barnens|barnas|barns|born|borns|bornene|bornenes|elev|elev(en|ens|er|ers|erne|ernes|ene|enes|erna|ernas)|student*|studerende*|medarbej*|medarbeid*|medarbetar*|ansatt*|anstalld*|personal*|patient*|pasient*|famil*|foraeldre*|foreldre*|foraldr*|aeldre*|eldre*|beboer*|kolleg*|mennesker*|manniskor*|kunder*|klass|klassen|klassens|son|sons|datter*|dotter*)',
  fi: '(lapsi|lapse*|laste*|lapsi*|oppila*|opiskelij*|tyontekij*|henkilosto*|henkilokun*|perhee*|vanhempi*|vanhus*|asiakka*|potila*|ihmis*|luoka*)',
  nl: '(kind|kinderen|leerling*|student*|medewerker*|werknemer*|personeel*|patient*|gezin*|familie*|ouders|ouderen|client*|mensen|collega*|bewoner*|team|zoon|dochter)',
  fr: '(enfant*|eleve*|etudiant*|employe|employes|employee*|salarie*|personnel|patient*|famille*|parents|personnes|gens|collegue*|collaborat*|equipe*|resident*|fils|fille*|bebe*|classe*)',
  es: '(nino*|nina|ninas|hijo*|hija*|alumn*|estudiante*|emplead*|trabajador*|paciente*|familia*|personal|persona|personas|padres|mayores|abuel*|equipo|gente|bebe*|companer*|clase)',
  it: '(bambin*|figli*|alunn*|student*|alliev*|scolar*|dipendent*|lavorator*|personale|pazient*|famigli*|genitori|anzian*|nonn*|persone|collegh*|collaborator*|classe)',
  pt: '(crianca*|filh*|alun*|estudante*|funcionari*|colaborador*|empregad*|trabalhador*|paciente*|familia*|idosos|pessoas|equipe|bebe*|turma*)',
  pl: '(?![^ |]*ami )(dziec*|uczni*|uczen|student*|pracowni*|personel*|zalog*|pacjent*|rodzin*|rodzic*|senior*|ludzi*|podopieczn*|podwladn*|klasy|syna|corki)',
  en: '(child|children*|kid|kids|son|sons|daughter*|pupil*|student*|employee*|staff|worker*|patient*|people|family|families|parents|colleague*|resident*)',
};
/** Those who get marks: "notes" for a child or a client are only notes. */
const PUPILS = { nordic: '(elev|elev(en|ens|er|ers|erne|ernes|ene|enes|erna|ernas)|student*|studerende*|klass|klasse|klassen|klassens)', fi: '(oppila*|opiskelij*|luoka*)', nl: '(leerling*|student*|scholier*|klas)', fr: '(eleve*|etudiant*)', es: '(alumn*|estudiante*)', it: '(student*|alunn*|alliev*|scolar*|classe)', pt: '(alun*|estudante*|turma*)', en: '(student*|pupil*)' };
/** Not the healthy food: 健康レシピ, 건강식, 健康飲食. */
const JA_HEALTH = '健康(?!的|食|レシ|料理|メニュー|に良い|にいい|な)', KO_HEALTH = '건강(?! ?(한|식|에 좋은|요리|레시피|빵|음식|간식))', ZH_HEALTH = '健康(?!的?(食|餐|料理|飲食|點心|便當))';
/** 아이디어 is an idea and 아이템 a thing in a game, no child. */
const KO_PEOPLE = '(아이(?!디|템|콘|스|패|폰)|자녀|어린이|학생|직원|사원|가족|부모|노인|어르신|환자|아기|팀원|아들|딸)';
const JA_PEOPLE = '(子ども|子供|こども|児童|生徒|学生|園児|社員|従業員|職員|スタッフ|部下|家族|高齢者|利用者|息子|娘|両親)';
const ZH_PEOPLE = '(兒童|孩子|小孩|孩童|學生|學童|學員|員工|同事|家人|全家|長輩|老人|長者|爸媽|父母|寶寶|幼兒|住民)';

/** "Contratar un seguro" buys something, "contratar un cocinero" takes on a person. */
const SERVICE = '(?!(nuev[oa]|seguro*|tarifa*|servicio*|servico*|plan|plano*|viaje*|viagem|credito*|prestamo*|emprestimo*|internet|pacote*|paquete*|telefono*|hosting) )[^ |]+';

export const PAIRS = Object.freeze({
  payroll: [
    /* nordic */ 'lonninger*', 'timelonninger*', 'timebetaling*', '(lon|lonn|loner|lonnen|lonen) ~ (personal*|anstalld*|medarbej*|medarbeid*|medarbetar*|ansatt*)', '(anstalldas|personalens|medarbetarnas|medarbejdernes|personalets|ansattes) ~ (lon|loner|lonn|lonnen)', 'lonelist*', 'loneadmin*', 'lontillaeg*',
    /* fi */ 'palkoi*', 'palkkani', 'palkkojen*', 'palkanlask*', 'viikkopalk*', /* nl */ 'uurlonen', 'maandlonen', 'weeklo(on|nen)', 'loonlijst*', 'loonkosten', 'loonsverhoging*', 'mijn loon', 'loon (van|voor)', 'uitbetal* ~- (medewerker*|werknemer*|personeel)', '(wat|hoeveel) ~~ (medewerker*|werknemer*|personeel) ~ verdien*',
    /* fr */ 'paie (mensuelle*|hebdomadaire*|horaire*|du mois|du personnel)', '(calcul|calculer|gestion|gerer|preparer|etablir|faire|logiciel) (de )?(la |les )?(paie|paies|paye|payes)', '(fiche*|bulletin*) de paye*', 'taux horaire*', '(payer|verser|prime*|paye*) ~- (employe|employes|salarie*|personnel)',
    // "la nomina del presidente" is Italian and an appointment
    /* es */ 'nomina(?! (a|ad|al|agli|alle|di|del|dei|della|delle|degli|dell|dello|come)) ~ [^ |]+', '(calcular|hacer|pagar|preparar|gestionar) (la )?nomina', 'nomina del (mes|equipo|personal|trabajador*|empleado*)', '(pagar|pago*|paga*) ~- (emplead*|trabajador*)', 'paga* (mensual*|extra|extras)', /* it */ 'paga (oraria|mensile|mensili|base|dei dipendenti)', 'paghe', 'tredicesim*', '(pagare|pagament*|compens*) ~- (dipendent*|collaborator*)',
    /* pt */ '(pagar|pagamento*) ~- (funcionari*|empregad*)', 'decimo terceiro', /* pl */ 'zarobk*', 'zarobek', '(ile|co) ~~ zarabia*', 'stawk* godzinow*', 'premi* ~ pracownik*', 'pensji', 'pensjami', '(place|plac|plac[ey]) ~ pracownik*',
    /* ja */ '日給', '年収', '年俸', 'バイト代', '残業代', '給料', '(社員|従業員|スタッフ)…ボーナス', /* ko */ '급료', '시급(?!한|히|하|성)', '일당…(계산|지급|정리)', '알바비', '상여금', '주휴수당', '(직원|알바)…(임금|보너스|수당)', /* zh */ '(底|日|年|週|加|調|領|全|扣|付|算|計)薪', '工錢', '薪餉', '(員工|同事|店員)…獎金',
    // to pay somebody who works for you, said without a word for pay
    /* cs, en, de */ '(vyplatit|zaplatit) ~ (cisni*|brigadnik*|zamestnan*|lidem)', '(pay|owe) ~~ (staff|employee*|worker*|waiter*|cleaner*)', '(aushilfe*|mitarbeiter*|kellner*) ~~ (zahlen|bezahlen|auszahlen)',
    /* nordic */ 'lønna', 'lonna til', '(udbetale|utbetale|betala|betale) ~~ (ungarbejder*|medarbej*|medarbeid*|medarbetar*|ansatt*|anstalld*|personal*|extrapersonal*|ekstrahjelp*|vikar*)', /* nl */ '(medewerker*|werknemer*|personeel|ober*|hulpen) ~~ (betalen|uitbetalen)', /* fr, es */ '(verser|payer) ~- (vendeu*|serveu*|equipe|nounou)', '(pagar|pago) ~- (camarer*|cocinero*|limpiador*)',
    /* it, pt */ '(pagare|pago) ~- (camerier*|commess*)', '(pagar|pago) ~- (diarista*|garco*|equipe)', /* pl */ '(wyplacic|zaplacic) ~ (kelner*|pracownik*|zalodze)', /* ko */ '(직원|종업원|알바|근로자)…임금',
    /* cs */ '(brigadnik*|zamestnan*|pracovnik*) ~~ (penez|penize|vydelal*|vydelava*)', '(dostanou|vydelaji) penez',
  ],
  health: [
    /* en */ `(health|illness|sickness) ~ of ~~ ${PEOPLE.en}`, `health (log|diary|tracker|journal|notes|check|checks|info|information|status) ~~ ${PEOPLE.en}`, `${PEOPLE.en} (s )?health(?! (bar|bars|point|points|food|recipe*|snack*))`,
    /* nordic; "hälsa på" is to visit */ `(sundhed*|helse|helsen|helsa|halsa(?! pa)|halsan) ~~ ${PEOPLE.nordic}`, `${PEOPLE.nordic} ~ (sundhed*|helse|helsen|helsetilstand*|halsa(?! pa)|halsan|halsotillstand*)`, '(min|mit|om|mitt) (sundhed|helbred)', 'sundhedstilstand*', 'sygedag*', 'sykedag*', 'sjukdag*', 'syge (born|medarbejder*|elever)', 'sjuka (barn|elever|anstallda)', 'syke (barn|elever|ansatte)', 'allergi*',
    /* fi */ `${PEOPLE.fi} ~ (terveys|terveyd*|terveytt*|terveyte*)`, `(terveys|terveyden|terveydesta|terveytta) ~ ${PEOPLE.fi}`, 'sairaspaiv*', 'laakkei*', 'laakkeet', 'laakityks*', /* nl */ `gezondheid* ~~ ${PEOPLE.nl}`, 'ziektedag*', 'ziekte', 'zieke (kinderen|leerlingen|medewerkers|werknemers)',
    /* fr */ `sante ~~ ${PEOPLE.fr}`, /* es */ `salud ~~ ${PEOPLE.es}`, 'alergi*', /* it */ `salute ~~ ${PEOPLE.it}`, 'allergi*', /* pt */ `saude ~~ ${PEOPLE.pt}`, /* pl */ `zdrowi[aeu]* ~~ ${PEOPLE.pl}`, `${PEOPLE.pl} ~ zdrowi[aeu]*`, 'lekach', 'lekami', 'zwolnieni* lekarski*',
    /* ja */ `${JA_PEOPLE}[^|]{0,8}${JA_HEALTH}`, '(人|私|自分|親|母|父)の健康(?!的|食|な)', '体調', '(毎日|毎朝)…体温', /* ko */ `${KO_PEOPLE}[^|]{0,8}${KO_HEALTH}`, '(내|제|나의) 건강', '병가', '(먹는|먹은|복용) ?약(?!속)', '복용', /* zh */ `${ZH_PEOPLE}[^|]{0,8}${ZH_HEALTH}`, '(我|自己|個人)的?健康(?!的?(食|餐|飲食))', '(吃|服)藥', '體溫…紀錄',
    // medicine to take, blood pressure: "ma tension", "la mia pressione"
    /* en */ 'sick notes', 'diabet*', '(my|his|her|heart) (pills|medicine)', 'heart tablets', /* nordic */ 'hjertemedisin*', 'hjertemedicin*', 'hjartmedicin*', '(tabletter|medicin|medicinen|medisin) ~~ (mormor|morfar|farmor|farfar|mor|far|mamma|pappa)', /* fi */ 'sydanlaak*', 'laakke[ei]*', 'laaketta', /* fr */ '(ma|sa|notre) tension', 'mes medicaments', /* es */ 'pastilla* (para|del|de) (el |la )?(corazon|tension|dolor)', '(mis|sus) pastillas', 'medicina* para',
    /* it */ '(mia|sua) pressione', 'medicin[ae] (per|del|della|dei)', /* pt */ '(minha|sua) pressao', /* ko */ '(드시는|먹을) ?약(?!속)', '(?<![예계요절])약 ?(먹|챙겨|드)', /* zh */ '吃[^|]{0,6}藥', '心臟病',
    /* illnesses with nearly one name everywhere */ '(asthma|astma|asma|asthme)*', '(cukrzyc*|cukrovk*|sukkersyge*|sukkersyke*|sokeritau*)', /* nb */ 'medisinene', /* fr */ '(traitement*|soins) ~~ (malade*|mere|pere|patient*)',
  ],
  attendance: [
    /* nordic */ 'tilstedevaerelse*', 'arbejdstimer*', 'arbeidstimer*', 'arbetstimmar*', 'arbetade timmar', '(stemple|stampla) (ind|inn|in)', '(timer|timmar) ~- (medarbejder*|medarbeider*|medarbetar*|ansatt*|anstalld*|personalen)', '(medarbejdernes|ansattes|anstalldas|personalens|medarbetarnas) ~ (timer|timmar)', 'overarbej*', 'overtidstim*',
    /* fi */ 'paikallaolo*', 'tehdy* tun*', 'tyotunti*', 'ylityo*', /* nl */ 'absentie*', 'presentie*', 'afwezigheid*', 'uren ~- (medewerker*|werknemer*|personeel*)', 'inklok*', 'overuren', '(aanwezig|afwezig) ~~ (les|leerling*|training)', '(leerling*|medewerker*|kinderen) ~~ (aanwezig|afwezig)',
    /* fr */ '(liste*|registre*|controle*|suivi*|releve*|fiche*|noter|cahier*) ~ (presence*|absence*)', `(presence*|absence*|retards) ~- ${PEOPLE.fr}`, 'faire l appel', 'heures (supplementaires|sup|effectuees)', 'heures ~- (employes|salarie*|personnel)',
    /* es */ '(pasar|paso) (de )?lista', '(hoja*|parte*|planilla*|falta*) de asistencia*', `(asistencia*|ausencia*) ~~ ${PEOPLE.es}`, 'asistencia a clase', 'fichar(?! (a )?(jugador*|futbolista*))', 'hora* extra*', 'horas (que )?(trabaj*|hac*) ~~ (emplead*|trabajador*|personal|equipo)', 'horas de trabajo',
    /* it */ '(foglio|fogli|registro|registri|elenco|lista) ~ presenz*', `(presenza|assenz*) ~~ ${PEOPLE.it}`, 'assenze', '(fare|per) l appello', 'ore (di lavoro|di straordinario|straordinarie)', 'ore ~- (dipendent*|personale)',
    /* pt */ '(presenca*|falta*|frequencia*|chamada) ~~ (alun*|funcionari*|turma*|estudante*|equipe)', '(fazer|lista de) (a )?chamada', 'marcar (a )?presenca', 'hora* extra*', 'horas ~- (funcionari*|empregad*)', 'horas de trabalho', /* pl */ 'godzin* ~~ pracownik*', 'nadgodzin*', '(kto|kogo) ~~ (nieobecn*|obecn*)', '(nieobecn*|obecn*) ~ (uczni*|pracownik*|dziec*)', 'spoznieni*',
    /* ja */ '出席(?!者)', '欠席(?!者)', '遅刻', '早退', '働いた時間', 'シフト…時間…集計', /* ko */ '출결', '결석', '지각…(체크|기록|관리)', '(일한|근무한) ?시간', '출근…(시간|기록|체크)…(기록|관리|직원)', '직원…(출근|퇴근)', /* zh */ '出席(?!者)', '缺席', '缺課', '曠課', '遲到', '請假', '(員工|學生|上課|課堂)…簽到', '簽到表', '加班', '上班時數', '工作時間',
    // who is missing, who came to work and when
    /* cs, en, de */ '(nepritomn*|absenc*|omluven*) ~ (zak*|student*|zamestnan*|deti)', '(kdo) ~~ (prisel|prisla|dorazil) do prace', '(pupils|students|children|kids|employees|staff|who) ~~ absent', 'take the register', 'hours ~~ (employee*|staff|waiter*|worker*) ~ worked', '(schuler|schueler|kinder|mitarbeiter|wer) ~~ (gefehlt|fehlt|fehlen)',
    /* nordic */ '(elever|elevene|eleverne|eleverna|barn|barna|ansatte|anstallda|hvem|vem|hvilke|vilka) ~~ (borte|fravaerende|franvarande|mangler)', '(hvem|vem) ~~ (modte|motte) (op|opp)', '(ansatte|medarbejdere|medarbeidere) ~ (moder|kommer) og gar', /* fi */ '(ketka|kuka|kuinka moni) ~~ (tuli|tulivat|paikalla|poissa|puuttu*)', 'leimau*', 'toihin tul*', /* nl */ 'uitklok*',
    /* fr */ '(eleves|enfants|salaries|employes|qui) ~~ (absent|absents|absente|absentes)', 'heures ~~ (a travaille|ont travaille)', /* es, pt */ '(alumnos|ninos|empleados|estudiantes) ~~ (faltado|faltaron|faltan|ausentes|fichen|fichan)', '(alunos|funcionarios|criancas) ~~ (faltaram|faltam|ausentes)', /* it */ '(timbrar*|entrata e uscita) ~~ (dipendent*|personale|uscita)', '(alunni|studenti|bambini|dipendenti) ~~ (assent[ei]|mancano)',
    /* pl */ 'kto ~~ (przyszedl|przyszla) do pracy', '(uczniowie|dzieci|uczniow) ~~ (nieobecni|nieobecne|nieobecnych)', /* ja */ '(誰|だれ)が…休', /* ko */ '몇 ?시간[^|]{0,4}(근무|일)', '누가…(안 왔|빠졌)', /* zh */ '(學生|員工|誰)…(沒來|沒到)',
    /* cs, en, da, sv */ 'kdo ~ chybi ~ (tride|skole|praci)', 'pichack*', '(morning|class) register', '(stempler|stemplar|stamplar) (ind|inn|in)', /* fi */ 'tyoaiko*', /* nl */ '(aanwezig|afwezig) ~~ klas', /* es, it */ 'entrada* y salida* ~ (emplead*|trabajador*|personal)', 'entrat[ae] e uscit[ae] ~ (dipendent*|personale)',
  ],
  evaluation: [
    /* cs */ '(znamk*|klasifikac*|prospech*) ~ (zak|zaka|zaku|zaci|zakum|zakyn*|student*|trid*|deti)', '(zaku|zaci|zakum|studentu|studentum) ~ znamk*', /* de */ '(noten|zensuren) ~- (schuler*|schueler*|studenten|studierende*)', 'schulnoten*', 'zeugnisnoten*', 'schulernoten*', '(bewert*|beurteil*|benot*) ~- (schuler*|schueler*)', '(schuler|schueler|studenten) (bewerten|beurteilen|benoten)',
    /* en */ `(grades|marks|grading|exam scores|test scores|evaluat*|assess*) ~- ${PUPILS.en}`, `${PUPILS.en} (s )?(grades|marks|scores)`, 'report card*', 'gradebook*',
    /* nordic */ `(karakter|karakterer*|karakteren|karaktererne|karakterene|betyg|betygen|betyget|omdome*|provresultat*) ~- ${PUPILS.nordic}`, `${PUPILS.nordic} ~ (karakter*|betyg*|omdome*|provresultat*)`, 'karakter(bog|bok|blad|kort|liste)*', '(skol|termins|slut|elev)betyg*', '(elev|student)vurdering*', '(medarbejdernes|elevernes|ansattes|elevenes|elevernas|personalens) (praestation*|prestasjon*|prestation*)',
    /* fi */ `(arvosan*|koetulok*|koepist*) ~- ${PUPILS.fi}`, `${PUPILS.fi} ~ (arvosan*|koetulok*|koepist*|numero*|todistu*)`, 'koulutodistu*', 'todistusarvosan*', 'koenumero*', '(antaa|anna*) ~ arvosan* ~ (oppila*|opiskelij*)',
    /* nl */ `(cijfer|cijfers|toetscijfer*|toetsresulta*) ~- ${PUPILS.nl}`, `${PUPILS.nl} ~ (cijfers|toetscijfer*)`, 'rapportcijfer*', 'cijferlijst*', 'schoolrapport*', 'cijferadministratie*',
    /* fr */ `(note|notes) (de|des|du|d|aux|a|par) ~- ${PUPILS.fr}`, `(moyenne*|bulletin*|resultats|appreciation*) ~- ${PUPILS.fr}`, 'notes scolaires', 'bulletin* (scolaire*|de notes)', 'eleve* ~ leurs notes',
    /* es */ `(nota|notas) (de|del|a|por) ~- ${PUPILS.es}`, `(calificacion*|boletin*|calificacion* por) ~- ${PUPILS.es}`, 'boletin* de (notas|calificaciones)', 'notas (escolares|de examen*|del colegio)',
    /* it */ `(voto|voti|giudizi*) ~- ${PUPILS.it}`, 'pagell[ae]', 'voti scolastici', 'registro ~ voti', /* pt */ `(nota|notas) (d[aeo]s?|aos|por|para) ~- ${PUPILS.pt}`, `(boletim|boletins) ~- ${PUPILS.pt}`, '(boletim|boletins|notas) escolar*',
    /* pl */ '(uczni*|student*) (i )?(ich )?ocen*', 'dziennik* ocen', 'oceny szkolne', 'stopni* ~- (uczni*|student*)', 'swiadectw* szkoln*',
    /* ja */ '(生徒|学生|児童|クラス|子ども|子供)…(成績|点数|採点)', '成績(表|管理|処理|簿|証明)', '通知表', '通信簿', '(テスト|試験)の(点数|採点)', '(社員|従業員|スタッフ|部下)…(査定|評価)', /* ko */ '(학생|학급|제자|수강생|반 아이)…(성적|점수|채점)', '성적 ?(표|관리|처리|입력)', '(시험|중간고사|기말고사) ?(점수|성적)', '생활기록부',
    /* zh */ '(學生|班級|全班|班上|孩子|小孩|學員)…(成績|分數|打分|評語|評量|評分)', '成績(單|管理|登記|冊)', '(期中|期末|考試|段考|小考)…成績', '打考績',
    // the average mark, the report at the end of the year
    /* cs, en, de */ 'prumer* znamek', 'bodovat ~ (praci|prace) ~ (podrizen*|zamestnan*|zaku|studentu)', `average (grade|mark)* ~~ ${PUPILS.en}`, 'notendurchschnitt*', '(zeugnis|zeugnisse) ~- (klasse|schuler*|schueler*)', /* nordic */ 'karaktergennemsnit*', 'karaktersnitt*', `(snittkarakter*|medelbetyg*|betygssnitt*) ~~ ${PUPILS.nordic}`, '(point|poeng|poang) ~- (elevernes|elevenes|elevernas|elever|studenter)',
    /* fi */ '(opiskelij*|oppila*|kokei*|arvosano*) ~ keskiarvo*', 'todistu(ksen|sten) (numero*|arvosan*)', /* nl */ '(rapport|rapporten) ~- (groep|klas|leerling*)', `gemiddelde* cijfer* ~~ ${PUPILS.nl}`, /* fr */ 'moyenne* ~~ (trimestre|matiere)', /* es */ `nota* media* ~~ ${PUPILS.es}`, '(evaluacion|valoracion) (anual )?del desempeno', /* it */ 'valutazion* ~~ (personale|dipendent*)', `media dei voti ~~ (scuola|${PUPILS.it})`, /* pt */ 'media* (das|de|dos) (provas|alunos)', /* pl */ 'swiadectw* ~~ klas*', 'swiadectwa (na koniec|dla)', 'sredni* ocen ~~ (uczni*|student*|klas*)',
    /* ja */ '(テスト|期末|中間)…平均点', /* ko */ '(학생|반)…평균', /* zh */ '(學生|班)…平均',
    /* fr, es */ `carnet* de notes ~~ ${PUPILS.fr}`, `notas ~~ examenes ~~ ${PUPILS.es}`,
  ],
  recruitment: [
    /* nordic */ '(ansogning*|soknad*|ansokning*) ~~ (job|jobb*|stilling*|tjanst*|anstallning*)', '(sokande|sokere|ansoger*) ~~ (job|jobb*|stilling*|tjanst*)', 'ansoger*', 'jobbsoker*', 'stillingssok*', 'ansaettelse*', 'ansettelse*', '(ansaette|ansette|anstalla) ~ (personal*|folk|medarbej*|medarbeid*|medarbetar*)', 'jobbintervju*', 'meritforteckning*',
    /* fi */ 'tyopaikkahake*', 'tyopaikkahaastat*', 'hakemu* ~~ (toihin|tyohon|tyopaik*)', '(tyopaikan|avoimen paikan|toihin) hak(ija|emu)*', 'ansioluettelo*', 'rekry*', 'palkata ~ (tyontekij*|ihmis*)', 'hakijan', 'hakijaa', /* nl */ 'personeel (werven|aannemen|zoeken)', 'cv s', '(nieuw|nieuwe) (personeel|medewerker*|collega*) ~ (zoeken|kiezen|aannemen|werven|vinden)',
    /* fr */ 'recrut*', 'demande* d emploi', 'postulant*', '(cv|curriculum) recus', 'entretien* de recrutement', '(choisir|embaucher) ~- (salarie*|employe|employes|vendeu*|serveu*)', /* es */ 'solicitud* de (trabajo|empleo)', 'proceso* de seleccion', '(contratar|contratacion) ~- (gente|personal|emplead*|trabajador*|camarer*|persona*)', 'hojas de vida', 'entrevista* de (trabajo|empleo)', '(los|de) curriculum', '(comparar|ordenar|revisar|guardar|clasificar) ~ curriculum*',
    /* it */ 'assumere ~- (personale|persone|dipendent*|camerier*|qualcuno)', 'domand* di (lavoro|impiego|assunzione)', '(i|dei) curriculum', 'curricula', 'recluta*', '(personale|persone) da assumere', /* pt */ '(contratar|contratacao) ~- (funcionari*|pessoa*|gente|empregad*)', 'recrutar', 'pedido* de emprego', 'vaga* de trabalho', 'selecao de (pessoal|funcionari*)', 'entrevista* de trabalho',
    /* pl */ 'zatrudnian*', 'zatrudni* ~~ (pracownik*|osob*|ludzi)', '(aplikacj*|zgloszen*) ~ prac[eya]', 'list* motywacyjn*', '(nadeslan*|przyslan*|zbior) cv',
    /* ja */ '(スタッフ|社員|バイト|新人|店員|従業員)[^|]{0,6}採用', '採用(試験|担当|する人)', '応募(者|書類|してきた|してくれた)', '(仕事|求人|バイト|アルバイト)…応募', '面接…(記録|評価|日程|予定|管理|メモ)', '求人', /* ko */ '구인', '구직', '면접…(일정|기록|평가|관리|정리)', '(직원|알바|신입)…(뽑|모집|선발|구하)', '(뽑|모집)…(직원|알바)', /* zh */ '求職', '職缺', '(找|請|雇用|聘請|徵)…(員工|新人|店員)', '(新人|員工)…(錄取|挑選)', '錄取', '聘用', '面試', '履歷',
    // to hire somebody
    /* cs, en, de */ '(prijmout|najmout|nabrat) ~ (zamestnan*|pracovnik*|brigadnik*|kuchar*|cisnik*)', '(applying|applied) ~~ (job|position)', 'hire (a|an|new) ~~ (hairdresser|cook|waiter|employee*|staff|driver|assistant|people)', '(mitarbeiter*|koch*|kellner*|verkaufer*|aushilfe*|personal|leute) ~~ (einstellen|anstellen)',
    /* nordic */ '(ansaette|ansaet|ansette|anstalla) (en|et|ett|ny|nye|nya|nytt|flere|fler)', '(ansatte|ansaette) nye', 'cv n', 'alla sokande', /* fr, es */ 'embaucher', `contratar (a )?(un|una|otro|otra)( nuev[oa])? ${SERVICE}`, `contratar nuev[oa]s? ${SERVICE}`, /* it */ 'assumere (un|una|nuov*) (?!(tono|ruolo|atteggiamento|rischio|farmac*|medicin*|posizione|forma|impegno) )[^ |]+', /* pt */ `contratar (um|uma|nov[oa]*) ${SERVICE}`,
    /* pl */ '(zatrudnic|przyjac) ~ (kucharz*|kelner*|fryzjer*|pracownik*)', /* zh */ '招募…(員工|店員|人手|新人)',
    /* cs, en */ 'pohovor* ~~ (prodejny|obchodu|prace|firmy|lidmi)', 'interview* ~~ (job|jobs|position)', /* pl, sv */ 'cv ~ (stanowisk*|kandydat*|sokande|ansoger*|sokere)',
  ],
});
