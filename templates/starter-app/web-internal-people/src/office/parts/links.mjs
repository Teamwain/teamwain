// Connections (T103e, #1203; Filip 26. 12. 2026): an app may read data of another app or of a file in Microsoft 365. Nothing is connected by itself; an administrator allows each connection, which columns, and stops it with one tap. Only reading.
import { isAud } from '../../access-jwt.mjs';
import { allApps, saveSetting, setting } from '../data.mjs';
import { FILE_COLUMNS, textIn } from '../drive.mjs';
import { ADDRESS, NUMBER, findGoogle, googleScript, googleToken, idIn, oneSheet } from '../google.mjs';
import { GUID, backOf, fail, finishSignIn, isFileLink, isListLink, issuerOf, listsScript, officeToken, setupScript, startSignIn } from '../microsoft.mjs';
import { part } from '../part.mjs';
import { CALENDAR_ACTIONS, CALENDAR_WORDS, calendarColumn, calendarForm, calendarValue, isCalendar } from './calendars.mjs';
import { KEYED_ACTIONS, MORE, dropboxPage, ending, keyedPart } from './keyed.mjs';
import { ADMIN, allLinks, allSets, askLink, columnsOk, decide, hasSheets, keepMarks, keepSecret, linkOn, nameOk, putSet, readSet, unmarked } from '../shared.mjs';
import { SAID, fileOf, gridOf, remember, round } from '../sources.mjs';
import { guessNames, LIMITS, namesAt } from '../tabular.mjs';
import { act, button, check, esc, field, form, head, link, row, rows, section, waiting, when } from '../ui.mjs';
import { words } from '../words.mjs';

const T = words({
  title: ['Propojení', 'Connections', 'Verbindungen'], note: ['Appka smí číst jen to, co jí tady povolíte. Zrušíte to jedním klepnutím.', 'An app may read only what you allow here. One tap stops it.', 'Eine App darf nur lesen, was Sie hier erlauben. Ein Tippen beendet es.'],
  reads: ['{reader} čte: {title}', '{reader} reads: {title}', '{reader} liest: {title}'], only: ['Jen čte: {columns}', 'Only reads: {columns}', 'Liest nur: {columns}'], stop: ['Zrušit', 'Stop', 'Beenden'], none: ['Zatím nic propojeného není.', 'Nothing is connected yet.', 'Noch nichts ist verbunden.'],
  wants: ['{reader} chce číst: {title}', '{reader} wants to read: {title}', '{reader} möchte lesen: {title}'], fromAi: ['Navrhla to AI.', 'Suggested by the AI.', 'Von der KI vorgeschlagen.'], sees: ['Uvidí jen: {columns}', 'It will see only: {columns}', 'Sie sieht nur: {columns}'], secret: ['Pozor, v těch údajích jsou mzdy, zdraví nebo hodnocení lidí.', 'Careful, there are wages, health or reviews of people in that data.', 'Achtung, darin sind Löhne, Gesundheit oder Beurteilungen.'], holds: ['Jsou v tom citlivé údaje.', 'There are sensitive data in it.', 'Darin sind sensible Daten.'], marks: ['Appka pak bude označená, že pracuje s citlivými údaji, i kdybyste propojení zrušili.', 'The app will then be marked as working with sensitive data, even if you stop the connection.', 'Die App ist dann als App mit sensiblen Daten markiert, auch wenn Sie die Verbindung beenden.'], allow: ['Povolit', 'Allow', 'Erlauben'], refuse: ['Nepovolit', 'Do not allow', 'Nicht erlauben'], pick: ['Vybrat údaje', 'Choose the data', 'Daten auswählen'],
  make: ['Propojit', 'Connect', 'Verbinden'], reader: ['Appka, která bude číst', 'The app that will read', 'Die App, die liest'], what: ['Co bude číst', 'What it will read', 'Was sie liest'], noReader: ['Data tu máte, chybí appka, která je bude číst. Přidáte ji na stránce Lidé.', 'The data are here, what is missing is an app to read them. Add it on the page People.', 'Die Daten sind da, es fehlt eine App, die sie liest. Fügen Sie sie auf der Seite Personen hinzu.'], noSets: ['Zatím není co číst. Připojte něco z Microsoft 365 nebo Googlu, nebo ať appka něco nabídne.', 'There is nothing to read yet. Connect something from Microsoft 365 or Google, or let an app offer something.', 'Es gibt noch nichts zu lesen. Verbinden Sie etwas aus Microsoft 365 oder Google oder lassen Sie eine App etwas anbieten.'],
  m365: ['Soubory a seznamy z Microsoft 365', 'Files and lists from Microsoft 365', 'Dateien und Listen aus Microsoft 365'], m365Note: ['Word, Excel, PowerPoint, PDF, celá složka nebo seznam ze SharePointu, Teams či OneDrivu. Uvidíme jen to, co tu připojíte, a obsah neměníme.', 'Word, Excel, PowerPoint, PDF, a whole folder or a list from SharePoint, Teams or OneDrive. We see only what you connect here and do not change what is in it.', 'Word, Excel, PowerPoint, PDF, ein ganzer Ordner oder eine Liste aus SharePoint, Teams oder OneDrive. Wir sehen nur, was Sie hier verbinden, und ändern den Inhalt nicht.'],
  m365Link: ['Odkaz (v Microsoft 365: Kopírovat odkaz)', 'Link (in Microsoft 365: Copy link)', 'Link (in Microsoft 365: Link kopieren)'], sheet: ['List v Excelu (nevyplněné = první)', 'Sheet in Excel (empty = the first one)', 'Blatt in Excel (leer = das erste)'], connect: ['Připojit', 'Connect', 'Verbinden'], connectNote: ['Otevře se Microsoft a zeptá se vás, jestli to smíme číst. Vaše přihlášení si nenecháme. Připojený soubor, složka nebo seznam pak má v Microsoftu vlastní práva: kdo dostane přístup k celému webu až později, musí ho tam dostat zvlášť.', 'Microsoft opens and asks you whether we may read it. We do not keep your sign-in. The connected file, folder or list then has rights of its own at Microsoft: whoever gets access to the whole site later has to get it there separately.', 'Microsoft öffnet sich und fragt, ob wir es lesen dürfen. Ihre Anmeldung behalten wir nicht. Die verbundene Datei, der Ordner oder die Liste hat danach eigene Rechte bei Microsoft: Wer später Zugriff auf die ganze Website bekommt, muss ihn dort extra erhalten.'],
  setup: ['Nejdřív jednou zapněte Microsoft 365', 'First switch on Microsoft 365 once', 'Zuerst einmal Microsoft 365 einschalten'], setupNote: ['Udělá to správce Microsoft 365 ve firmě: otevře shell.azure.com, vloží text a pošle vám dvě čísla. Nedáváte tím přístup k žádnému souboru.', 'The administrator of Microsoft 365 in the company does it: opens shell.azure.com, pastes the text and sends you two numbers. This gives no access to any file.', 'Das macht der Microsoft-365-Administrator der Firma: Er öffnet shell.azure.com, fügt den Text ein und schickt Ihnen zwei Nummern. Damit geben Sie keinen Zugriff auf Dateien.'], tenant: ['Číslo firmy (Tenant)', 'Number of the company (Tenant)', 'Nummer der Firma (Tenant)'], client: ['Číslo aplikace (Application)', 'Number of the application (Application)', 'Nummer der Anwendung (Application)'], save: ['Uložit', 'Save', 'Speichern'], noAddress: ['Správa ještě nezná svoji adresu, dokončete nastavení podle README.', 'The administration does not know its address yet, finish the setup by the README.', 'Die Verwaltung kennt ihre Adresse noch nicht, schließen Sie die Einrichtung laut README ab.'], m365Off: ['Odpojit Microsoft 365', 'Disconnect Microsoft 365', 'Microsoft 365 trennen'],
  'state-new': ['Čeká na načtení (do 5 minut)', 'Waits to be read (within 5 minutes)', 'Wartet auf das Lesen (innerhalb von 5 Minuten)'], 'state-ok': ['Načteno {at}, řádků: {rows}', 'Read {at}, rows: {rows}', 'Gelesen {at}, Zeilen: {rows}'], idle: ['Připraveno, zatím ho žádná appka nečte', 'Ready, no app reads it yet', 'Bereit, noch keine App liest sie'], 'state-lost': ['Nejde to přečíst, nejspíš nám tam skončil přístup. Appky teď ta data nedostanou. Připojte to znovu.', 'It cannot be read, most likely our access to it has ended. The apps get no data of it now. Connect it again.', 'Es ist nicht lesbar, vermutlich ist unser Zugriff erloschen. Die Apps bekommen die Daten jetzt nicht. Verbinden Sie es erneut.'], 'state-broken': ['Chybí sloupec, který jste potvrdili, nebo to není tabulka. Appky teď jeho data nedostanou.', 'A column you confirmed is missing, or it is no table. The apps get no data of it now.', 'Eine bestätigte Spalte fehlt, oder es ist keine Tabelle. Die Apps bekommen die Daten jetzt nicht.'],
  contentNote: ['Obsah souborů zaškrtněte, jen když ho appka opravdu potřebuje. Platí i pro soubory, které přibudou později. Bez něj vidí jen názvy.', 'Tick what is in the files only when the app really needs it. It holds for files that are added later too. Without it an app sees only the names.', 'Wählen Sie den Inhalt der Dateien nur, wenn die App ihn wirklich braucht. Das gilt auch für Dateien, die später dazukommen. Ohne ihn sieht eine App nur die Namen.'], wide: ['Je tu hodně sloupců. Vyberte nejvýš 40.', 'There are many columns. Choose 40 at most.', 'Es gibt viele Spalten. Wählen Sie höchstens 40.'],
  confirm: ['Zkontrolujte, co appky uvidí: {name}', 'Check what the apps will see: {name}', 'Prüfen Sie, was die Apps sehen: {name}'], confirmNote: ['Než to uděláte, nenabídneme z něj nic žádné appce ani AI.', 'Until you do, nothing of it is offered to any app or to the AI.', 'Bis dahin bieten wir nichts daraus einer App oder der KI an.'], look: ['Zkontrolovat sloupce', 'Check the columns', 'Spalten prüfen'], firstRows: ['Ukázka', 'A sample', 'Vorschau'], here: ['Názvy jsou tady', 'The names are here', 'Die Namen stehen hier'], noNames: ['Soubor názvy sloupců nemá', 'The file has no names of columns', 'Die Datei hat keine Spaltennamen'], areNames: ['Tohle jsou názvy sloupců. Jména lidí ani čísla tu být nesmí.', 'These are the names of the columns. No names of people and no figures may be here.', 'Das sind die Spaltennamen. Namen von Personen oder Zahlen dürfen hier nicht stehen.'], letters: ['Sloupce označíme písmeny jako v Excelu.', 'The columns get letters as in Excel.', 'Die Spalten bekommen Buchstaben wie in Excel.'], isSecret: ['Jsou v něm mzdy, zdraví nebo hodnocení lidí', 'It holds wages, health or reviews of people', 'Er enthält Löhne, Gesundheit oder Beurteilungen'], confirmed: ['Potvrdit', 'Confirm', 'Bestätigen'], m365Remove: ['Odebráním to přestaneme číst. Právo u Microsoftu tím nezmizí; úplně ho zruší správce Microsoft 365, když tam smaže aplikaci „Company office“.', 'Removing means we stop reading it. The right at Microsoft does not disappear by it; the administrator of Microsoft 365 ends it completely by deleting the application "Company office" there.', 'Nach dem Entfernen lesen wir es nicht mehr. Das Recht bei Microsoft verschwindet dadurch nicht; ganz beendet es der Microsoft-365-Administrator, indem er dort die Anwendung „Company office“ löscht.'],
  google: ['Soubory z Googlu', 'Files from Google', 'Dateien von Google'], googleNote: ['Tabulka, Dokument, Prezentace, jiný soubor, celá složka nebo sdílený disk. Uvidíme jen to, co s námi někdo z firmy nasdílí, a obsah neměníme. Připojit to tu pak může každý správce, i když to sám v Googlu nevidí.', 'A sheet, a document, slides, another file, a whole folder or a shared drive. We see only what somebody in the company shares with us and do not change what is in it. Every administrator may then connect it here, even one who cannot see it in Google.', 'Eine Tabelle, ein Dokument, eine Präsentation, eine andere Datei, ein ganzer Ordner oder eine geteilte Ablage. Wir sehen nur, was jemand in der Firma mit uns teilt, und ändern den Inhalt nicht. Verbinden kann es hier dann jeder Administrator, auch wenn er es in Google selbst nicht sieht.'],
  tapAll: ['Klepnutím se označí celý text, pak Ctrl+C (na Macu Cmd+C).', 'One click marks the whole text, then Ctrl+C (Cmd+C on a Mac).', 'Ein Klick markiert den ganzen Text, dann Strg+C (Cmd+C auf dem Mac).'], googleFull: ['Google nedovolil založit nový projekt, nejspíš jich máte plný počet. Napište ID projektu ze seznamu, ve kterém nic není, nebo stiskněte Enter a skončíme:', 'Google does not allow a new project, you probably have as many as you may. Type the ID of a project from the list that has nothing in it, or press Enter to stop:', 'Google erlaubt kein neues Projekt, wahrscheinlich ist die Höchstzahl erreicht. Geben Sie die ID eines leeren Projekts aus der Liste ein oder drücken Sie Enter zum Beenden:'],
  googleSetup: ['Nejdřív jednou zapněte Google', 'First switch on Google once', 'Zuerst einmal Google einschalten'], googleSetupNote: ['Udělá to správce Googlu ve firmě: otevře shell.cloud.google.com, vloží text a pošle vám číslo a adresu. Nedáváte tím přístup k žádnému souboru.', 'The administrator of Google in the company does it: opens shell.cloud.google.com, pastes the text and sends you a number and an address. This gives no access to any file.', 'Das macht der Google-Administrator der Firma: Er öffnet shell.cloud.google.com, fügt den Text ein und schickt Ihnen eine Nummer und eine Adresse. Damit geben Sie keinen Zugriff auf Dateien.'],
  number: ['Číslo (Number)', 'The number (Number)', 'Nummer (Number)'], address: ['Adresa (Address)', 'The address (Address)', 'Adresse (Address)'], googleLink: ['Odkaz z Disku Google', 'Link from Google Drive', 'Link aus Google Drive'], shareFirst: ['Nejdřív to v Googlu nasdílejte jako čtenáři s adresou {address}, stejně jako s kolegou. Nejde to? Správce Googlu musí povolit sdílení mimo firmu.', 'First share it in Google as a viewer with {address}, like with a colleague. It does not work? The administrator of Google has to allow sharing outside the company.', 'Teilen Sie es zuerst in Google als Betrachter mit {address}, wie mit einem Kollegen. Es geht nicht? Der Google-Administrator muss das Teilen außerhalb der Firma erlauben.'],
  notShared: ['K tomuhle se nedostaneme. Nasdílejte to v Googlu jako čtenáři s adresou {address} a zkuste to znovu.', 'We cannot get to this. Share it in Google as a viewer with {address} and try again.', 'Darauf haben wir keinen Zugriff. Teilen Sie es in Google als Betrachter mit {address} und versuchen Sie es erneut.'], badGoogle: ['Tohle není odkaz na soubor ani složku na Disku Google.', 'This is not a link to a file or a folder in Google Drive.', 'Das ist kein Link zu einer Datei oder einem Ordner in Google Drive.'], googleRefused: ['Google nás nepustil. Zkontrolujte číslo a adresu; po prvním zapnutí to může trvat pár minut.', 'Google did not let us in. Check the number and the address; right after the setup it may take a few minutes.', 'Google hat uns nicht hineingelassen. Prüfen Sie Nummer und Adresse; direkt nach dem Einrichten kann es ein paar Minuten dauern.'], later: ['Teď to neodpovídá. Zkuste to za chvíli znovu.', 'There is no answer right now. Try again in a while.', 'Gerade kommt keine Antwort. Versuchen Sie es gleich noch einmal.'],
  spent: ['Na tohle teď nezbývá místo: hlídáme hodně appek a Cloudflare nám zdarma dovolí jen málo dotazů najednou. Zkoušíme to znovu každou hodinu. S placeným Cloudflare to zaškrtněte v Nastavení.', 'There is no room for this now: we watch many apps and the free Cloudflare allows only a few questions at once. We try again every hour. With a paid Cloudflare tick it in Settings.', 'Dafür ist gerade kein Platz: Wir überwachen viele Apps, und das kostenlose Cloudflare erlaubt nur wenige Anfragen auf einmal. Wir versuchen es jede Stunde erneut. Mit bezahltem Cloudflare haken Sie es in den Einstellungen an.'], whichSheet: ['Odkaz vede na konkrétní list tabulky. Napište jeho název do pole List a zkuste to znovu.', 'The link leads to one sheet of the table. Write its name into the field Sheet and try again.', 'Der Link führt zu einem bestimmten Blatt. Schreiben Sie dessen Namen in das Feld Blatt und versuchen Sie es erneut.'], big: ['Je to moc velké. Přečteme soubor do 20 MB a dokument Googlu do 10 MB.', 'It is too big. We read files up to 20 MB and documents of Google up to 10 MB.', 'Das ist zu groß. Wir lesen Dateien bis 20 MB und Google-Dokumente bis 10 MB.'], closed: ['Vidíme to, ale vlastník zakázal stahování. V Googlu ho musí u sdílení povolit čtenářům.', 'We can see it, but its owner does not allow downloads. They have to allow it for viewers in the sharing of Google.', 'Wir sehen es, aber der Besitzer erlaubt keinen Download. Er muss ihn in Google bei der Freigabe für Betrachter erlauben.'],
  googleRemove: ['Odebráním to přestaneme číst. Sdílení v Googlu zůstane, dokud ho tam nezrušíte.', 'Removing means we stop reading it. The sharing in Google stays until you end it there.', 'Nach dem Entfernen lesen wir es nicht mehr. Die Freigabe in Google bleibt, bis Sie sie dort beenden.'], googleOff: ['Odpojit Google', 'Disconnect Google', 'Google trennen'],
  'state-files': ['Načteno {at}, souborů: {rows}', 'Read {at}, files: {rows}', 'Gelesen {at}, Dateien: {rows}'], many: ['Je toho moc. Přečteme nejvýš 2 000 souborů nebo asi 30 složek, u tabulky nebo seznamu 20 000 řádků, u seznamu 12 sloupců s lidmi nebo z jiného seznamu. Připojte jen menší část.', 'It is too much. We read 2,000 files or about 30 folders at most, of a table or a list 20,000 rows, and of a list 12 columns with people or from another list. Connect only a smaller part.', 'Das ist zu viel. Wir lesen höchstens 2.000 Dateien oder etwa 30 Ordner, bei einer Tabelle oder Liste 20.000 Zeilen, bei einer Liste 12 Spalten mit Personen oder aus einer anderen Liste. Verbinden Sie nur einen kleineren Teil.'], denied: ['Microsoft přihlášení nepustil. U seznamu musí správce Microsoft 365 nejdřív udělat ještě jeden krok, je dole na stránce Propojení.', 'Microsoft refused the sign-in. For a list the administrator of Microsoft 365 has to do one more step first, it is at the bottom of the page Connections.', 'Microsoft hat die Anmeldung abgelehnt. Für eine Liste muss der Microsoft-365-Administrator zuerst noch einen Schritt machen, er steht unten auf der Seite Verbindungen.'],
  lists: ['Chci číst i seznamy ze SharePointu', 'I want to read lists of SharePoint too', 'Ich möchte auch SharePoint-Listen lesen'], listsNote: ['Správce Microsoft 365 vloží tenhle text na shell.azure.com, stačí jednou. K žádnému seznamu tím přístup nedává, ten povolíte až u každého zvlášť.', 'The administrator of Microsoft 365 pastes this text at shell.azure.com, once is enough. It gives no access to any list, you allow each of them on its own.', 'Der Microsoft-365-Administrator fügt diesen Text einmal auf shell.azure.com ein. Zugriff auf eine Liste gibt er damit nicht, den erlauben Sie für jede einzeln.'],
  'c-Name': ['Název', 'Name', 'Name'], 'c-Folder': ['Složka', 'Folder', 'Ordner'], 'c-Type': ['Druh', 'Type', 'Art'], 'c-Size': ['Velikost', 'Size', 'Größe'], 'c-Changed': ['Změněno', 'Changed', 'Geändert'], 'c-Content': ['Obsah souborů', 'What is in the files', 'Inhalt der Dateien'],
  remove: ['Odebrat', 'Remove', 'Entfernen'], badLink: ['Tohle není odkaz na soubor, složku ani seznam v SharePointu, Teams nebo OneDrivu.', 'This is not a link to a file, a folder or a list in SharePoint, Teams or OneDrive.', 'Das ist kein Link zu einer Datei, einem Ordner oder einer Liste in SharePoint, Teams oder OneDrive.'], again: ['Přihlášení vypršelo. Zkuste to znovu.', 'The sign-in ran out. Try again.', 'Die Anmeldung ist abgelaufen. Versuchen Sie es erneut.'], refused: ['Microsoft nás nepustil. Zkontrolujte, že správce Microsoft 365 dokončil zapnutí; hned po něm to může trvat pár minut.', 'Microsoft did not let us in. Check that the administrator of Microsoft 365 finished the setup; right after it this may take a few minutes.', 'Microsoft hat uns nicht hineingelassen. Prüfen Sie, ob der Microsoft-365-Administrator die Einrichtung abgeschlossen hat; direkt danach kann es ein paar Minuten dauern.'], fileError: ['Tohle nejde připojit. Musí to být soubor, složka nebo seznam, který smíte upravovat, a Excel nebo CSV musí mít tabulku.', 'This cannot be connected. It must be a file, a folder or a list you may edit, and an Excel or CSV file has to hold a table.', 'Das kann nicht verbunden werden. Es muss eine Datei, ein Ordner oder eine Liste sein, die Sie bearbeiten dürfen, und eine Excel- oder CSV-Datei muss eine Tabelle enthalten.'],
  found: ['data jsou zpátky', 'the data are back', 'die Daten sind wieder da'], foundNote: ['„{name}“ už zase čteme. Nemusíte nic dělat.', 'We read "{name}" again. There is nothing you have to do.', 'Wir lesen „{name}“ wieder. Sie müssen nichts tun.'],
  lost: ['appka ztratila zdroj dat', 'an app lost its source of data', 'eine App hat ihre Datenquelle verloren'], lostNote: ['„{name}“ nejde přečíst, appky teď ta data nedostanou. Co s tím, je na stránce Propojení.', '"{name}" cannot be read, the apps get no data of it now. The page Connections says what to do.', '„{name}“ ist nicht lesbar, die Apps bekommen die Daten jetzt nicht. Was zu tun ist, steht auf der Seite Verbindungen.'],
  movedName: ['Pozor, některý z těch názvů teď vede na jiný sloupec než dřív.', 'Careful, one of these names now leads to another column than before.', 'Achtung, einer dieser Namen führt jetzt zu einer anderen Spalte als vorher.'], movedNow: ['Sloupce se mezitím změnily. Podívejte se na ně znovu a pak povolte.', 'The columns have changed meanwhile. Look at them again, then allow.', 'Die Spalten haben sich inzwischen geändert. Sehen Sie sie noch einmal an und erlauben Sie dann.'], preview: ['Ukázka je jen z prvních 40.', 'The preview shows only the first 40.', 'Die Vorschau zeigt nur die ersten 40.'], far: ['Čteme jen prvních {n} sloupců, v souboru jich je víc. Co potřebujete, dejte víc doleva.', 'We read only the first {n} columns, the file has more. Move what you need further to the left.', 'Wir lesen nur die ersten {n} Spalten, die Datei hat mehr. Rücken Sie, was Sie brauchen, weiter nach links.'],
  from: ['Odkud bere data', 'Where it takes data from', 'Woher sie Daten nimmt'], offers: ['Co nabízí ostatním', 'What it offers to others', 'Was sie anderen anbietet'],
  ...MORE, ...CALENDAR_WORDS,
});
/** The columns of a folder and of a calendar have the same names for every app; people read them in their language. `l` = a connection, a table or a source. */
const called = (t, l, c) => (l.what === 'files' && FILE_COLUMNS.includes(c) ? t(`c-${c}`) : (l.calendar ?? isCalendar(l)) ? calendarColumn(t, c) : c);
const list = (t, l, columns = l.columns) => columns.map((c) => called(t, l, c)).join(', ');
/** The columns a connection allows, for the papers of IT. */
export const allowedIn = (lang, l) => list(T(lang), l, l.allowed);
/** A text for the terminal of an administrator. No script on our pages, so one click marks all of it (style.mjs). */
const copyable = (t, text) => `<pre class="all">${esc(text)}</pre><p><small>${esc(t('tapAll'))}</small></p>`;
const REASON = { refused: 'refused', again: 'again', file: 'fileError', right: 'fileError', setup: 'noAddress', many: 'many', big: 'big', denied: 'denied' };
/** How much we read differs from suite to suite. */
const tooMuch = (f) => (isCalendar(f) ? 'many-calendar' : ['notion', 'slack'].includes(f.kind) ? `many-${f.kind}` : 'many');
const num = (f, k) => (/^\d{1,12}$/.test(f.get(k)) ? Number(f.get(k)) : null);

const linkRow = (t, l) => row(t('reads', { reader: l.reader, title: l.title }), `${t('only', { columns: list(t, l, l.allowed) })}${l.sensitive ? ` ${t('holds')}` : ''}`, act('link-stop', { aud: l.aud, set: l.set_id }, t('stop')));
const columnBoxes = (t, l, chosen) => l.columns.map((c) => `<label class="check"><input type="checkbox" name="column" value="${esc(c)}"${chosen.includes(c) ? ' checked' : ''}>${esc(called(t, l, c))}</label>`).join('');
function askCard(t, l) {
  const note = `${l.why ? `${l.why} ` : ''}${l.from_ai ? `${t('fromAi')} ` : ''}${l.moved ? `${t('movedName')} ` : ''}${l.sensitive ? `${t('secret')} ${t('marks')} ` : ''}${t('sees', { columns: list(t, l, l.allowed) })}${l.what === 'files' && l.allowed.includes('Content') ? ` ${t('contentNote')}` : ''}`;
  const hidden = { aud: l.aud, set: l.set_id, ...(l.keys ? { seen: l.keys } : {}) }, quick = `<form method="post" class="buttons"><input type="hidden" name="action" value="link-allow"><input type="hidden" name="aud" value="${l.aud}"><input type="hidden" name="set" value="${l.set_id}">${l.keys ? `<input type="hidden" name="seen" value="${esc(l.keys)}">` : ''}${l.allowed.map((c) => `<input type="hidden" name="column" value="${esc(c)}">`).join('')}${button(t('allow'), { main: true })}</form>`;
  return waiting(t('wants', { reader: l.reader, title: l.title }), note, quick + act('link-stop', hidden, t('refuse'))) + `<details><summary>${esc(t('pick'))}</summary>${form('link-allow', hidden, columnBoxes(t, l, l.allowed) + button(t('allow')))}</details>`;
}

/** What is connected from one suite, and the field for the next link. `extra` stands under it. */
async function suitePart({ db, lang }, t, kind, { note, connect, extra = '', add = null }) {
  const files = (await db.prepare('SELECT f.*, s.rows FROM sources f LEFT JOIN sets s ON s.source = f.id WHERE f.kind = ? ORDER BY f.name').bind(kind).all()).results;
  const say = (f) => (!f.names ? t('confirmNote') : f.state === 'ok' ? (f.rows === null ? t('idle') : t(f.what === 'files' ? 'state-files' : 'state-ok', { at: when(f.checked_at, lang), rows: f.rows })) : t(!SAID.includes(f.why) ? `state-${f.state}` : f.why === 'many' ? tooMuch(f) : f.why));
  return section(t(kind), (files.length ? rows(files.map((f) => row(f.name + (f.sheet ? ` · ${f.sheet}` : ''), say(f), link(`/source?id=${f.id}`, t('look')) + act('source-remove', { id: f.id }, t('remove')), { state: { ok: 'ok', lost: 'bad', broken: 'bad' }[f.state] ?? 'off' }))) + `<p><small>${esc(t(`${kind}Remove`))}</small></p>` : '')
    + (add ?? form(`${kind}-add`, {}, field(t(`${kind}Link`), 'link', { type: 'url', max: 2000, required: true }) + field(t('sheet'), 'sheet', { max: 60 }) + button(t('connect'), { main: true }))) + `<p>${esc(connect)}</p>${extra}<details><summary>${esc(t(`${kind}Off`))}</summary>${act(`${kind}-off`, {}, t(`${kind}Off`))}</details>`, note);
}
async function microsoftPart(ctx, t) {
  const { env } = ctx, m365 = await setting(ctx.db, 'm365'), note = t('m365Note');
  if (!issuerOf(env) || !backOf(env)) return section(t('m365'), `<p>${esc(t('noAddress'))}</p>`, note);
  if (!m365) return section(t('m365'), `<h3>${esc(t('setup'))}</h3><p>${esc(t('setupNote'))}</p>${copyable(t, setupScript(env))}${form('m365-save', {}, field(t('tenant'), 'tenant', { max: 36, required: true }) + field(t('client'), 'client', { max: 36, required: true }) + button(t('save'), { main: true }))}`, note);
  return suitePart(ctx, t, 'm365', { note, connect: t('connectNote'), extra: `<details><summary>${esc(t('lists'))}</summary><p>${esc(t('listsNote'))}</p>${copyable(t, listsScript(m365))}</details>${calendarForm(t, 'm365', m365, copyable)}` });
}
async function googlePart(ctx, t) {
  const google = await setting(ctx.db, 'google'), note = t('googleNote'), issuer = issuerOf(ctx.env);
  if (!issuer) return section(t('google'), `<p>${esc(t('noAddress'))}</p>`, note);
  if (!google) return section(t('google'), `<h3>${esc(t('googleSetup'))}</h3><p>${esc(t('googleSetupNote'))}</p>${copyable(t, googleScript(issuer, t('googleFull')))}${form('google-save', {}, field(t('number'), 'number', { max: 20, required: true }) + field(t('address'), 'address', { max: 100, required: true }) + button(t('save'), { main: true }))}`, note);
  return suitePart(ctx, t, 'google', { note, connect: t('shareFirst', { address: google.address }), extra: calendarForm(t, 'google', google, copyable) });
}

async function linksPage(ctx) {
  const t = T(ctx.lang), { db } = ctx, links = await allLinks(db), sets = await allSets(db), apps = await allApps(db), on = links.filter((l) => l.state === 'allowed'), asked = links.filter((l) => l.state === 'asked');
  const choice = sets.length && apps.length ? form('link-make', {}, `<label>${esc(t('reader'))}<select name="aud">${apps.map((a) => `<option value="${a.aud}">${esc(a.name)}</option>`).join('')}</select></label><label>${esc(t('what'))}<select name="set">${sets.map((s) => `<option value="${s.id}">${esc(`${s.title} (${list(t, s).slice(0, 80)})`)}</option>`).join('')}</select></label>${button(t('make'))}`) : `<p>${esc(t(sets.length ? 'noReader' : 'noSets'))}</p>`;
  return { title: t('title'), body: (ctx.url.searchParams.get('left') === 'dropbox' && !await setting(db, 'dropbox') ? `<p class="fail" role="alert">${esc(t('dropboxLeft'))}</p>` : '') + head(t('title'), t('note')) + asked.map((l) => askCard(t, l)).join('') + (on.length ? rows(on.map((l) => linkRow(t, l))) : `<p>${esc(t('none'))}</p>`) + section(t('make'), choice) + await microsoftPart(ctx, t) + await googlePart(ctx, t) + await keyedPart(ctx, t, suitePart) };
}

const notDone = (t, why) => `<p class="fail" role="alert">${esc(t(why))}</p>${head(t('title'))}<div class="buttons"><a class="btn" href="/links">${esc(t('title'))}</a></div>`;
/** The way back from Microsoft. A GET that changes something: it is worth only with the one-time number this administrator got a moment ago. */
async function backPage(ctx) {
  const m365 = await setting(ctx.db, 'm365'), t = T(ctx.lang), q = ctx.url.searchParams;
  try {
    if (q.get('error')) fail('denied');
    return { go: await remember(ctx, 'm365', await finishSignIn(ctx, m365 ?? {}, { state: q.get('state'), code: q.get('code') })) };
  } catch (e) { if (e.name !== 'Outside') throw e; return { title: t('title'), body: notDone(t, REASON[e.why] ?? 'refused') }; }
}

async function fromDropbox(ctx) { const t = T(ctx.lang), { go, why } = await dropboxPage(ctx); return go ? { go } : { title: t('title'), body: notDone(t, why) }; }

/** The administrator looks at the beginning of the file and says what the names of the columns are. The rows are shown only here and stored nowhere. */
async function sourcePage(ctx) {
  const t = T(ctx.lang), id = ctx.url.searchParams.get('id'), f = /^\d{1,12}$/.test(id ?? '') ? await ctx.db.prepare('SELECT * FROM sources WHERE id = ?').bind(Number(id)).first() : null;
  if (!f) return null;
  let grid;
  try { grid = await gridOf(ctx, f, { all: true }); } catch (e) { if (!['Outside', 'NoTable'].includes(e.name) && e.why === undefined && e.name !== 'BadFile') console.log(JSON.stringify({ event: 'source-unread', error: String(e.name) })); return { title: t('look'), body: `<p class="fail" role="alert">${esc(t(e.why === 'away' ? 'later' : e.why === 'lost' || e.why === 'refused' ? 'state-lost' : e.why === 'many' ? tooMuch(f) : SAID.includes(e.why) ? e.why : 'fileError'))}</p>${head(f.name)}<div class="buttons">${link('/links', t('title'))}</div>` }; }
  const said = ctx.url.searchParams.get('top'), sheet = f.what === 'table', top = !sheet ? 0 : /^(?:-1|\d{1,2})$/.test(said ?? '') ? Number(said) : f.names ? f.top : guessNames(grid.rows), names = f.what === 'list' ? grid.rows[0] : namesAt(grid.rows, top), wide = names.length > LIMITS.columns;
  const old = f.names ? (f.keys ? Object.values(JSON.parse(f.keys)) : JSON.parse(f.names).map((c) => c.toLowerCase())) : null, first = grid.rows.slice(0, Math.max(8, top + 3)).map((r) => (sheet ? r.slice(0, LIMITS.columns) : r));
  /** What is in the files is never offered by itself: it holds for files that come into the folder later too. */
  const ticked = (c, i) => (old ? old.includes(f.keys ? grid.keys[i] : c.toLowerCase()) : !wide && !(f.what === 'files' && c === 'Content') && !((f.kind === 'slack' || isCalendar(f)) && c === 'Who')); // nor are names of colleagues
  const table = `<div class="scroll"><table>${first.map((r, i) => `<tr${i === top ? ' aria-current="true"' : ''}><th>${!sheet ? '' : i === top ? esc(t('here')) : `<a href="/source?id=${f.id}&amp;top=${i}">${esc(t('here'))}</a>`}</th>${r.map((v, j) => `<td>${esc(i === 0 ? called(t, f, String(v ?? '')).slice(0, 60) : isCalendar(f) ? calendarValue(t, ctx.lang, grid.rows[0][j], v).slice(0, 60) : f.what === 'files' && FILE_COLUMNS[j] === 'Content' ? (v === null ? '' : '…') : String(v ?? '').slice(0, 60))}</td>`).join('')}</tr>`).join('')}</table></div>`;
  const pick = (f.kind === 'dropbox' ? `<p>${esc(t('dropboxAll'))}</p>` : '') + (names.length ? form('source-names', { id: f.id, top, was: f.sensitive }, `<p>${esc(grid.cut ? `${t('far', { n: LIMITS.far })} ` : '')}${esc(wide ? `${t('wide')}${sheet ? ` ${t('preview')}` : ''} ` : '')}${esc(t(top < 0 ? 'letters' : f.what === 'files' ? 'contentNote' : f.kind === 'slack' ? 'whoNote' : isCalendar(f) ? 'calendarWho' : 'areNames'))}</p>${names.map((c, i) => `<label class="check"><input type="checkbox" name="column" value="${esc(c)}"${ticked(c, i) ? ' checked' : ''}>${esc(called(t, f, c))}</label>${f.what === 'list' ? `<input type="hidden" name="key" value="${esc(JSON.stringify([c, grid.keys[i]]))}">` : ''}`).join('')}${check(t('isSecret'), 'sensitive', f.sensitive === 1)}${button(t('confirmed'), { main: true })}`) : `<p>${esc(grid.cut ? t('far', { n: LIMITS.far }) : t('fileError'))}</p>`);
  return { title: t('look'), body: head(t('confirm', { name: f.name }), t('confirmNote')) + section(t('firstRows'), table + (top < 0 || !sheet ? '' : `<div class="buttons">${link(`/source?id=${f.id}&top=-1`, t('noNames'))}</div>`)) + pick };
}

/** Which column stands behind each name that was ticked, as the page wrote it; null = the page did not say it for one of them. SharePoint takes the names of columns inside a question, so only plain ones; the others get them as a value. */
const KEY = /^[^\s,()$&/?#]{1,255}$/, ANY = /^[^\p{Cc}]{1,255}$/u;
function keysOf(pairs, columns, kind) {
  const all = new Map(pairs.map((p) => { try { return JSON.parse(p); } catch { return []; } }).filter((p) => Array.isArray(p) && p.length === 2 && typeof p[1] === 'string' && (kind === 'm365' ? KEY : ANY).test(p[1])));
  return columns.every((c) => all.has(c)) && new Set(columns.map((c) => all.get(c))).size === columns.length ? JSON.stringify(Object.fromEntries(columns.map((c) => [c, all.get(c)]))) : null;
}
/** A permission belongs to a column, not to its name: where a name leads to another column than before (or was not confirmed before), whoever was allowed it waits for an administrator again. Nothing before = another list came in the place of a lost one. */
async function otherColumns(db, me, source, was, keys, at) {
  if (!keys) return [];
  const [before, after] = [was || '{}', keys].map((k) => new Map(Object.entries(JSON.parse(k)).map(([name, key]) => [name.toLowerCase(), key]))), other = (c) => after.has(c.toLowerCase()) && before.get(c.toLowerCase()) !== after.get(c.toLowerCase());
  // Names are compared here (a database does not know that Č is a big č). What was not looked at, because another administrator allowed it or confirmed other columns a moment ago, waits too.
  const { results } = await db.prepare("SELECT l.id, l.columns FROM links l JOIN sets s ON s.id = l.set_id WHERE s.source = ? AND l.state = 'allowed'").bind(source).all(), fine = results.filter((l) => !JSON.parse(l.columns).some(other)).map((l) => [l.id, l.columns]);
  return [db.prepare(`UPDATE links SET state = 'asked', moved = 1, at = ?, actor = ? WHERE state = 'allowed' AND set_id = (SELECT id FROM sets WHERE source = ?) AND (NOT EXISTS (SELECT 1 FROM json_each(?) k WHERE json_extract(k.value, '$[0]') = links.id AND json_extract(k.value, '$[1]') = links.columns) OR (SELECT keys FROM sources WHERE id = ?) <> ?) AND ${ADMIN}`).bind(at, me, source, JSON.stringify(fine), source, was, me)];
}
/** Ends a whole suite: what was read from it goes away at once, and who has read sensitive data stays marked. */
const off = async (ctx, kind) => { const { db, me } = ctx, conf = await setting(db, kind); await db.batch([keepSecret(db, me), keepMarks(db, me, 'kind = ?', kind), db.prepare(`DELETE FROM sources WHERE kind = ? AND ${ADMIN}`).bind(kind, me)]); await saveSetting(db, me, kind, null); return ending(ctx, kind, conf); };
const actions = {
  'link-allow': { run: async ({ db, me, lang }, f) => {
    const [link] = await allLinks(db, { aud: f.get('aud'), set: num(f, 'set') ?? -1 }), sent = f.getAll('column').map((c) => String(c).toLowerCase()), columns = link?.columns.filter((c) => sent.includes(c.toLowerCase())) ?? []; // a name may have got a capital letter since; what it leads to is watched by `seen`
    if (!link || !columns.length) return 'invalid';
    // `seen` = what the names meant on the page the administrator is looking at
    return await decide(db, me, { aud: link.aud, set: link.set_id, columns, state: 'allowed', seen: f.get('seen') ?? '' }) ? null : T(lang)('movedNow');
  } },
  'link-stop': { run: async ({ db, me }, f) => {
    const [link] = await allLinks(db, { aud: f.get('aud'), set: num(f, 'set') ?? -1 });
    if (!link) return 'invalid';
    await decide(db, me, { aud: link.aud, set: link.set_id, columns: link.allowed, state: 'refused' });
    return null;
  } },
  'link-make': { run: async ({ db, me }, f) => {
    const set = (await allSets(db)).find((s) => s.id === num(f, 'set'));
    if (!isAud(f.get('aud')) || !set || set.aud === f.get('aud')) return 'invalid';
    await db.prepare(`DELETE FROM links WHERE aud = ? AND set_id = ? AND state = 'refused' AND ${ADMIN}`).bind(f.get('aud'), set.id, me).run();
    await askLink(db, { aud: f.get('aud'), set: set.id, columns: set.columns, why: '' });
    return null; // the administrator now chooses the columns
  } },
  'm365-save': { run: async (ctx, f) => {
    const m365 = { tenant: String(f.get('tenant') ?? '').trim().toLowerCase(), client: String(f.get('client') ?? '').trim().toLowerCase() };
    if (!GUID.test(m365.tenant) || !GUID.test(m365.client)) return 'invalid';
    try { await officeToken(ctx, m365); } catch (e) { if (e.name !== 'Outside') throw e; return T(ctx.lang)(REASON[e.why] ?? 'refused'); }
    await saveSetting(ctx.db, ctx.me, 'm365', m365);
    return null;
  } },
  'm365-off': { run: (ctx) => off(ctx, 'm365') },
  'm365-add': { run: async (ctx, f) => {
    const m365 = await setting(ctx.db, 'm365'), link = f.get('link'), sheet = String(f.get('sheet') ?? '').trim();
    if (!m365 || !isFileLink(link)) return T(ctx.lang)('badLink');
    if (sheet.length > 60) return 'invalid';
    return { go: await startSignIn(ctx, m365, { link: String(link), sheet, ...(isListLink(link) ? { what: 'list' } : {}) }) };
  } },
  'google-save': { run: async (ctx, f) => {
    const google = { number: String(f.get('number') ?? '').trim(), address: String(f.get('address') ?? '').trim().toLowerCase() };
    if (!NUMBER.test(google.number) || !ADDRESS.test(google.address)) return 'invalid';
    try { await googleToken(ctx, google); } catch (e) { if (e.name !== 'Outside') throw e; return T(ctx.lang)(e.why === 'refused' ? 'googleRefused' : 'later'); }
    await saveSetting(ctx.db, ctx.me, 'google', google);
    return null;
  } },
  'google-off': { run: (ctx) => off(ctx, 'google') },
  'google-add': { run: async (ctx, f) => {
    const t = T(ctx.lang), google = await setting(ctx.db, 'google'), id = idIn(f.get('link')), sheet = String(f.get('sheet') ?? '').trim();
    if (!google || !id) return t('badGoogle');
    if (sheet.length > 60) return 'invalid';
    if (!sheet && oneSheet(f.get('link'))) return t('whichSheet');
    try { return { go: await remember(ctx, 'google', { ...await findGoogle(ctx, await googleToken(ctx, google), id), sheet }) }; } catch (e) { if (e.name !== 'Outside') throw e; return e.why === 'lost' ? t('notShared', { address: google.address }) : t(e.why === 'refused' ? 'googleRefused' : e.why === 'file' ? 'badGoogle' : 'later'); }
  } },
  'source-names': { run: async ({ db, me, now }, f) => {
    const id = num(f, 'id'), top = /^(?:-1|\d{1,2})$/.test(f.get('top') ?? '') ? Number(f.get('top')) : null, columns = columnsOk(f.getAll('column')), { sensitive: mark } = unmarked(f), file = id === null ? null : await db.prepare('SELECT kind, name, what, keys FROM sources WHERE id = ?').bind(id).first(), keys = file?.what === 'list' && columns ? keysOf(f.getAll('key'), columns, file.kind) : '';
    if (!file || top === null || !columns || keys === null || (top < 0 && columns.some((c) => !/^[A-Z]{1,2}$/.test(c)))) return 'invalid';
    const at = new Date(now).toISOString();
    await db.batch([keepSecret(db, me), ...await otherColumns(db, me, id, file.keys, keys, at), ...(mark === false ? [db.prepare(`DELETE FROM marked WHERE thing = (SELECT kind || ' ' || place FROM sources WHERE id = ?) AND (? OR sheet = (SELECT sheet FROM sources WHERE id = ?)) AND ${ADMIN}`).bind(id, Number(!hasSheets(file)), id, me)] : []), db.prepare(`INSERT INTO history (at, actor, action) SELECT ?, ?, 'source' WHERE ${ADMIN}`).bind(at, me, me),
      db.prepare(`UPDATE sources SET names = ?, keys = ?, top = ?, sensitive = COALESCE(?, sensitive), state = 'new', why = '', mark = '', tried_at = NULL WHERE id = ? AND ${ADMIN}`).bind(JSON.stringify(columns), keys, top, mark === undefined ? null : Number(mark), id, me)]);
    const kept = await db.prepare('SELECT names FROM sources WHERE id = ?').bind(id).first();
    if (kept?.names === JSON.stringify(columns)) await putSet(db, { source: id, name: file.name, columns });
    return { go: '/links' };
  } },
  'source-remove': { run: async ({ db, me }, f) => { if (num(f, 'id') === null) return 'invalid'; await db.batch([keepSecret(db, me), keepMarks(db, me, 'id = ?', num(f, 'id')), db.prepare(`DELETE FROM sources WHERE id = ? AND ${ADMIN}`).bind(num(f, 'id'), me)]); return null; } },
  ...Object.fromEntries(Object.entries({ ...KEYED_ACTIONS, ...CALENDAR_ACTIONS }).map(([name, { run }]) => [name, { run: (ctx, f) => run(ctx, f, T(ctx.lang)) }])), ...Object.fromEntries(['notion', 'slack', 'dropbox'].map((kind) => [`${kind}-off`, { run: (ctx) => off(ctx, kind) }])),
};

const rowsOk = (r, width) => Array.isArray(r) && r.length <= LIMITS.rows && r.every((x) => Array.isArray(x) && x.length === width && x.every((v) => v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= LIMITS.cell)));
/** One file by its ticket from the column `Content`: only of a folder this app may read, only while it stands there, only with that column. */
async function opened(ctx, app, title, ticket) {
  const got = await readSet(ctx.db, app.aud, title), i = got.columns?.indexOf('Content') ?? -1; if (got.error) return got;
  const link = await linkOn(ctx.db, app.aud, title), row = link?.what === 'files' && i >= 0 && typeof ticket === 'string' ? got.rows.find((r) => r[i] === ticket) : null;
  return row ? fileOf(ctx, link.source, ticket) : { error: 'not-allowed' };
}
const api = {
  /** A file of a connected folder as it is: `{ name, bytes }`. */
  open: opened,
  /** The words in it: `{ name, text, whole }`; `no-text` = open it and do with it what the app can (a PDF, a picture). */
  text: async (ctx, app, title, ticket) => { const file = await opened(ctx, app, title, ticket); if (file.error) return file; const said = await textIn(file.name, file.bytes).catch(() => null); return said ? { name: file.name, ...said, whole: said.whole && file.whole !== false } : { error: 'no-text' }; },
  /** The app offers a table to others: `{ columns, rows }`. The answer says whether anybody may read it, so an app need not send data nobody wants. */
  publish: async ({ db }, app, name, table) => {
    const columns = columnsOk(table?.columns);
    if (!nameOk(name) || !columns || (table.rows !== undefined && (!rowsOk(table.rows, columns.length) || JSON.stringify(table.rows).length > LIMITS.chars))) return { error: 'invalid' };
    if ((await db.prepare('SELECT COUNT(*) AS n FROM sets WHERE aud = ? AND name <> ?').bind(app.aud, name).first()).n >= 20) return { error: 'too-many' };
    return { wanted: (await putSet(db, { aud: app.aud, name, columns, rows: table.rows })).wanted };
  },
  read: ({ db }, app, title) => readSet(db, app.aud, title),
  /** Names of what is offered and of the columns, never the data: an app needs them to ask. */
  offers: async ({ db }, app) => (await allSets(db)).filter((s) => s.aud !== app.aud && !s.sensitive).map((s) => ({ id: s.id, name: s.title, columns: s.columns })),
  ask: async ({ db }, app, title, { columns, why = '' } = {}) => {
    const set = (await allSets(db)).find((s) => (String(s.id) === String(title) || s.title.toLowerCase() === String(title).toLowerCase()) && s.aud !== app.aud);
    if (!set || typeof why !== 'string' || why.length > 300) return { error: 'invalid' };
    const wanted = columns === undefined ? set.columns : Array.isArray(columns) ? set.columns.filter((c) => columns.some((x) => String(x).toLowerCase() === c.toLowerCase())) : [];
    return wanted.length ? { state: await askLink(db, { aud: app.aud, set: set.id, columns: wanted, why }) } : { error: 'invalid' };
  },
};

export const links = part({
  id: 'links', nav: ['Propojení', 'Connections', 'Verbindungen'], pages: { '/links': linksPage, '/microsoft': backPage, '/dropbox': fromDropbox, '/source': sourcePage }, actions, api,
  waiting: async (ctx) => { const t = T(ctx.lang), files = (await ctx.db.prepare("SELECT id, name FROM sources WHERE names = '' ORDER BY id").all()).results; return [...(await allLinks(ctx.db, { state: 'asked' })).map((l) => askCard(t, l)), ...files.map((f) => waiting(t('confirm', { name: f.name }), t('confirmNote'), link(`/source?id=${f.id}`, t('look'))))]; },
  onApp: async (ctx, app) => {
    const t = T(ctx.lang), mine = await allLinks(ctx.db, { aud: app.aud, state: 'allowed' }), out = (await allSets(ctx.db)).filter((s) => s.aud === app.aud);
    return (mine.length ? section(t('from'), rows(mine.map((l) => row(l.title, t('only', { columns: list(t, l, l.allowed) }), act('link-stop', { aud: l.aud, set: l.set_id }, t('stop')))))) : '') + (out.length ? section(t('offers'), rows(out.map((s) => row(s.name, list(t, s))))) : '');
  },
  says: (n, lang) => { const kind = { 'source-lost': 'lost', 'source-back': 'found' }[n.kind]; return kind ? { title: T(lang)(kind), note: T(lang)(`${kind}Note`, { name: n.facts.name }) } : null; },
  jobs: [{ id: 'sources', every: 5, run: round }],
});
