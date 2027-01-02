# Firmenverwaltung

Personen und Apps, Startseite, Überwachung, Firmenbibliothek und Sicherungen. Alles läuft im Cloudflare der Firma, sonst sieht es niemand. Vier Teile über einer Datenbank:

| Teil | Wer ihn öffnen darf | Was er kann |
|---|---|---|
| `people-gate` (`wrangler.gate.toml`) | öffentlich | sagt nur dem Tor von Cloudflare, ob eine Person hinein darf. Eine Frage ohne Signatur von Cloudflare lehnt er ab. |
| `people-admin` (`wrangler.admin.toml`) | nur Administratoren | Personen und Zugänge, Übersicht der Apps, Bibliothek, Verbindungen, KI, Daten zurücksetzen, Verlauf der Änderungen |
| `company-desk` (`wrangler.desk.toml`) | alle auf der Liste | die Startseite: die Apps, die eine Person öffnen darf, „etwas funktioniert nicht“ und die Bitte um Zugang. Wer für eine App verantwortlich ist, antwortet hier den Kollegen |
| `company-core` (`wrangler.core.toml`) | niemand, er hat keine Adresse | überwacht die Apps, macht Sicherungen, setzt misslungene Versionen zurück, gibt Apps die Daten, die ein Administrator erlaubt hat |

## Einrichtung (einmal)

Sie brauchen das Cloudflare-Konto der Firma und Node.js 22 (oder einen GitHub Codespace, dort ist es schon da). Schalten Sie zuerst in Cloudflare die Anmeldung ein: https://one.dash.cloudflare.com, wählen Sie einen Firmennamen und den Tarif Free. Starten Sie dann (statt der Version im Befehl können Sie eine neuere einsetzen):

```sh
npx --yes github:teamwain/teamwain#v0.15.1 office setup --lang de --admin deine@email.de
```

1. Der Befehl zeigt einen Link, unter dem ein einmaliger Schlüssel mit allem Nötigen entsteht. Fügen Sie ihn in das Fenster ein; er wird nicht angezeigt und nirgends gespeichert.
2. Zuerst gibt er einen Plan aus. Derselbe Befehl mit `--yes` führt ihn aus: Datenbank in der EU, die vier Teile, Schlösser, Wächter und Schlüssel, jeder nur für eine Sache. Am Ende prüft er von außen, dass die Schlösser zu sind.
3. Öffnen Sie die Verwaltung und fügen Sie sofort einen zweiten Administrator hinzu. Auch er muss Mitglied des Cloudflare-Kontos sein. Entfernen Sie sich selbst erst, wenn seine Anmeldung geklappt hat.
4. Löschen Sie den Schlüssel aus dem ersten Schritt, der Befehl nennt den Link.
5. Laden Sie Leute erst ein, wenn Sie sie in mindestens eine App gelassen haben. Wer nur in Personen steht, bekommt keinen Code per E-Mail.

**So melden sich die Leute an:** heute mit einem Code, der per E-Mail kommt. **In Vorbereitung:** das Firmenkonto von Google oder Microsoft als erste Wahl, der Code bleibt als Reserve. Wer wohin darf, entscheidet weiterhin nur die Liste der Personen.

Administratoren melden sich in der Verwaltung mit ihrem Cloudflare-Konto an, legen Sie keine eigene OAuth-Anwendung auf GitHub an. **Wollen Sie von ihnen auch einen zweiten Schritt (etwa das Telefon)?** Geben Sie in Zero Trust dem App Launcher dieselbe Regel, die die Verwaltung hat, `Teamwain: administrators` (Access controls → Access settings). Das Telefon fügt man dort hinzu, ohne Regel kommt niemand hinein.

Sie können den Befehl jederzeit wieder starten, Vorhandenes bleibt. Später möglich: `--mail-from hinweise@firma.de` (Nachrichten an Administratoren per E-Mail, die Domain muss in Cloudflare Email eingeschaltet sein), `--server` (Sicherungen auf dem Firmenserver), `--renew` (neue Schlüssel, etwa wenn ein Administrator geht), `--github firma` (die Erinnerung beim Entfernen eines Erstellers führt dann direkt zu den Mitgliedern Ihrer Organisation, `GITHUB_MEMBERS_URL`). In der Einladung steht die Adresse der Startseite (`APPS_URL`).

**Eine neue App:** `office app --name lager --title "Lager" --project firma/lager --data --admin deine@email.de --yes`. Das legt Schloss, Datenbank und Zeile in der Liste an und verbindet das Projekt, sodass sich eine freigegebene Änderung selbst veröffentlicht. Solange Sie niemanden zulassen, kommt niemand hinein. Bei der ersten App will der Befehl noch einen zweiten Schlüssel, mit dem Cloudflare die Apps veröffentlicht (den Link zeigt er an). **Diesen nicht löschen.** Er darf die Programme der Firma ändern, geben Sie ihn daher niemandem. Am Ende wartet der Befehl ab, wie die erste Veröffentlichung ausgegangen ist.

**Ein Test** ist eine zweite App neben der echten, in der Sie eine Änderung durchklicken, bevor Sie sie freigeben. Er hat eine eigene Adresse (`lager-zkouska`), ein eigenes Schloss und eine leere Datenbank. **Firmendaten sind nicht darin** und er kommt nicht an sie heran, geben Sie nur erfundene ein. Hinein dürfen Administratoren, der Besitzer der App und seine Vertretung. Veröffentlicht wird er aus dem Branch `teamwain/zkouska`.

- **Ohne Befehle** (privates Projekt, in den Einstellungen `office.actions: true`): auf GitHub im Projekt der App Actions → Company desk → Run workflow. Wählen Sie `trial of an app` und schreiben Sie in `name` den Namen der App (`lager`), oder `remove a trial` und den ganzen Namen des Tests (`lager-zkouska`). Lesen Sie den Plan und antworten Sie „ja“.
- **Per Befehl:** `office trial --app lager --yes`, zum Entfernen `office trial --remove lager-zkouska --yes`.
- Das Entfernen löscht nur, was der Test selbst angelegt hat, samt seinen Daten. Die echte App und ihre Datenbank kann es nicht löschen.
- Das Anlegen kann in Ihrer Version noch ausgeschaltet sein. Aufgabe und Befehl sagen es dann und legen nichts an.

**Darf die KI der Mitarbeiter eine App fragen?** Sie schalten es an derselben Stelle auf GitHub ein und aus: Wählen Sie `the AI may ask an app`, schreiben Sie in `name` den Namen der App, stellen Sie `switch` auf `on` oder `off`, lesen Sie den Plan und antworten Sie „ja“.

**Hat die Person, die den zweiten Schlüssel erstellt hat, die Firma verlassen?** Die Apps laufen weiter, nur Änderungen werden nicht mehr veröffentlicht. Starten Sie `office refresh --new-key --yes`: Sie erstellen einen neuen Schlüssel, und alle Apps bekommen ihn.

Der Befehl nimmt nie ein Programm oder eine Datenbank, die er nicht selbst angelegt hat. Eine Regel, die jemand aus einem Schloss entfernt hat, setzt er nicht zurück, er sagt es nur.

**Eine neue Teamwain-Version:** `office setup` und danach `office refresh`, beide mit `--yes`. Der zweite Befehl veröffentlicht alle verbundenen Apps neu, altes und neues Tor verstehen sich nicht.

**Eine ältere App und die neue Version:** Fehlt in ihrem `src/` die Datei `ask.mjs` oder ist ihr Schloss älter, lehnt die Prüfung vor der Veröffentlichung sie ab. Beheben Sie das im Projekt der App:

1. Starten Sie `office files`. Es nennt die Dateien des Schlosses, die abweichen, und überschreibt nichts.
2. Löschen Sie die genannten Dateien (`src/app.mjs` bleibt) und starten Sie den Befehl erneut. Er schreibt die neuen, auch `ask.mjs`.
3. Geben Sie die Änderung frei und starten Sie danach `office refresh --yes`, damit wird die App mit der neuen Prüfung veröffentlicht.

## Was ein Administrator in der Übersicht findet

- **Alle Apps in einer Tabelle:** oben, was auf Sie wartet, darunter wer für welche App verantwortlich ist, welche Daten sie hat, wann sie zuletzt genutzt wurde, welche Version läuft und wer sie baut. Sie können suchen, filtern und sie herunterladen. Was wir nicht wissen, steht dort als „nicht bekannt“. Wie viele verschiedene Personen eine App geöffnet haben, zählen wir nicht, Sie sehen nur, wie viele hineindürfen.
- **Apps:** wie wichtig jede ist. Eine kritische überwachen wir ständig, eine normale in der Arbeitszeit, einen Helfer nur nach einer Änderung. Das macht ein einfaches Programm, keine KI, es kostet also keine Tokens.
- **Eine misslungene Änderung** geht innerhalb von Minuten von selbst zur vorigen Version zurück. Darüber und über jede Reparatur einer veröffentlichten App bekommen die Administratoren eine Nachricht. Daten werden dabei nicht zurückgesetzt.
- **Bibliothek:** Farben, Logo und Schrift der Firma, Vorlagen (Word, PowerPoint, Excel, DXF-Zeichnung) und Wissen. Die Apps holen sie sich hier, eine neue Version gilt sofort überall und die vorige lässt sich zurückholen. Dateien mit Makros werden abgelehnt. Bevor Sie die nächste App bauen, laden Sie dort „Für den Bau der nächsten App“ herunter und fügen Sie die Datei im Assistenten zur Idee hinzu, dann kennt die KI die als Text oder in Word geschriebenen Regeln von Anfang an. Was nicht hineinpasst, steht am Ende der Datei (bei sehr vielen nur, wie viele es noch sind), fügen Sie es einzeln hinzu. **Geprüfte Websites:** Die Seite „Websites“ führt die Liste der Websites, die die KI beim Bauen ohne Rückfrage liest. Bei einer, auf der jeder schreiben kann, fragt sie ein zweites Mal. Die Liste steht in der Datei „Für den Bau der nächsten App“; für Claude in der Cloud und für Copilot müssen Sie sie in deren Einstellungen einfügen, nach jeder Änderung erneut, die Seite sagt wo.
- **Verbindungen:** was die Apps teilen dürfen. Nichts fließt von selbst, Sie erlauben einzelne Spalten, nur zum Lesen, und beenden es jederzeit. Eine App, die sensible Daten lesen darf, wird als sensibel markiert und bleibt es auch nach dem Beenden, denn ihre Kopie bleibt. Die Markierung entfernen nur Sie auf ihrer Seite.
- **Microsoft 365:** verbindet eine gewählte Datei (Word, Excel, PowerPoint, PDF…), einen ganzen Ordner mit Unterordnern oder eine SharePoint-Liste, nur zum Lesen und ohne gespeichertes Passwort. **Achtung, Rechte:** Durch das Verbinden bekommt die Datei, der Ordner oder die Liste bei Microsoft eigene Rechte und übernimmt sie nicht mehr von der Website; wer später Zugriff auf die ganze Website bekommt, muss ihn hier extra erhalten. Auch Dateien aus Teams gehören dazu. Sie sehen den Anfang und bestätigen, was den Apps angeboten werden darf; bis dahin geht nichts davon irgendwohin. Der Inhalt der Dateien ist die Spalte `Content`: Ohne sie sieht eine App nur die Namen, und anhaken müssen Sie sie selbst. Eine Datei geben wir nur heraus, wenn sie gerade im verbundenen Ordner liegt. Notizbücher, Verknüpfungen und für uns gesperrte Unterordner werden nur genannt; eine Datei mit eigenen Rechten erscheint vielleicht gar nicht. Ein Text über 2.000 Zeichen in einer Zelle endet mit `[…]`. Wir lesen höchstens 2.000 Dateien oder etwa 30 Ordner und bei einer Liste 12 Spalten mit Personen oder aus einer anderen Liste; mehr wird nicht verbunden, und das wird gesagt. Endet unser Zugriff, bekommen die Apps die Daten nicht mehr. Die Seite zeigt ein kurzes Skript, das der Microsoft-Administrator unter https://shell.azure.com startet, und ein zweites nur für Firmen, die auch Listen wollen. E-Mails und Teams-Chats liest sie noch nicht. Für **Google** gelten dieselben Regeln: Tabellen, Dokumente, Präsentationen, andere Dateien, ganze Ordner und geteilte Ablagen. Der Google-Administrator startet einmal ein kurzes Skript unter https://shell.cloud.google.com, und die Firma bekommt eine Adresse; eine App sieht nur, was jemand mit dieser Adresse als Betrachter teilt. Eine Firma, die das Teilen nach außen verbietet, muss es für diese Adresse erlauben. Verbinden kann Geteiltes jeder Administrator des Portals, auch wenn er es in Google selbst nicht sieht. Eine Änderung erkennen wir an der Zeit der letzten Bearbeitung, eine Tabelle mit `IMPORTRANGE` oder `NOW` kann also älter sein, als sie aussieht. Google-Dokumente lesen wir als Word, Excel und PowerPoint, je höchstens 10 MB.
- **Notion, Slack und Dropbox:** dieselbe Seite und dieselben Regeln (nur lesen, nichts ohne Ihre Bestätigung). **Notion** und **Slack** mit einem Schlüssel, den die Firma erstellt und den wir verschlossen speichern; die Seite sagt, wo und mit welchen Rechten. Aus Notion lesen wir eine Seite als Text oder eine Datenbank als Tabelle (etwa 2.900 Zeilen, Spalten nach ihrer Nummer, nicht nach dem Namen; Verknüpfungen und Schaltflächen fehlen), nur was jemand mit der Verbindung teilt. Aus Slack die Nachrichten eines Kanals, in den jemand den Bot eingeladen hat, aus den letzten 90 Tagen; Antworten in Threads nur als Anzahl, private Nachrichten nie, Namen von Kollegen nur in der Spalte `Who`, die nie von selbst angehakt ist. **Dropbox** mit Anmeldung: ein Ordner nur für die Verwaltung, den Rest sehen wir nicht. „Trennen“ löscht den Schlüssel und die gelesenen Daten; bei Dropbox endet auch dort der Zugriff, die Schlüssel von Notion und Slack löschen Sie dort. Ein `rollup` über mehr als 25 Einträge kann in der Antwort von Notion ungenau sein; eine Zelle mit 25 oder mehr Personen endet mit der Marke `[…]`. Nur an erfundenen Diensten erprobt.
- **Kalender aus Google und Microsoft 365:** wann, was, wo und der Status, 30 Tage zurück und 180 voraus. Bei Google wird der Kalender mit der Adresse der Firma geteilt, bei Microsoft fügt der Administrator das Postfach der Gruppe „Company desk calendars“ hinzu (der Text dafür steht auf der Seite); andere Postfächer sehen wir nicht. Beschreibung, Eingeladene und den Link zur Besprechung lesen wir nicht, ein privater Termin ist nur eine Zeit. Mit einem echten Konto noch nicht geprüft.
- **KI:** Schlüssel für Claude, ChatGPT oder Gemini oder die Adresse eines eigenen Modells. Sie ist aus, bis Sie sie einschalten, für jede App einzeln und mit monatlicher Obergrenze für Fragen und Tokens (das Geld begrenzen Sie beim Anbieter). Was eine App schickt, geht unverändert hinaus, deshalb braucht eine App mit sensiblen Daten noch eine Erlaubnis von Ihnen. Sie kann auch die Beschreibungen der Apps lesen und Verbindungen vorschlagen; die Daten der Apps sieht sie dabei nicht, und Sie entscheiden.
- **Daten zurücksetzen:** die Datenbank einer App um eine Stunde, auf heute Morgen oder auf einen gewählten Zeitpunkt (30 Tage zurück, im kostenlosen Tarif 7). Das lässt sich rückgängig machen.
- **Nutzung:** welche Apps wirklich geöffnet werden und welche 30 Tage niemand geöffnet hat. Sie ist aus, Sie schalten sie auf der Seite „Nutzung“ ein; sagen Sie es den Leuten vorher. Gespeichert wird, wie oft eine App an welchem Tag geöffnet wurde; dürfen weniger als 5 Personen hinein, nur der Monat der letzten Öffnung. Wer es war, speichern wir nicht, aber darf nur eine Person hinein, ist es trotzdem klar. Nichts hält von selbst an. Die Übersicht „nach 30 Tagen“ lässt sich herunterladen.
- **Wer für eine App verantwortlich ist:** Auf der Seite der App wählen Sie eine verantwortliche Person und eine Vertretung aus der Personenliste. Sie lassen Kollegen hinein, die auf der Startseite darum bitten; sonst ändern sie nichts und bekommen dadurch selbst keinen Zugang. Über eine App mit sensiblen Daten entscheidet immer ein Administrator, über die eigene Anfrage niemand. Kollegen sehen die App nur, wenn Sie es dort ankreuzen, mit Namen und einem Satz zum Zweck. Geht die verantwortliche Person, entscheidet die Vertretung, sonst ein Administrator, und die App meldet „Braucht einen Verantwortlichen“.
- **Protokoll:** wer, wann, was und bei welcher App, für 12 Monate. Es lässt sich als Tabelle herunterladen.
- **Unterlagen für IT und Anwalt:** eine Datei nach dem, was wirklich eingestellt ist. Es ist eine Selbsteinschätzung, kein Zertifikat.

## Sicherungen

Jede Nacht entsteht eine Kopie jeder Datenbank und liegt 90 Tage in R2 im Konto der Firma in der EU, dann löscht Cloudflare sie. Eine Löschsperre haben die Kopien nicht: Wer das Cloudflare-Konto verwaltet, kann sie früher löschen, zum Beispiel wenn jemand die Löschung verlangt. `office setup` setzt die Regel nur in einem Speicher, den es selbst angelegt hat, oder in einem leeren ohne Löschregel; bei einem anderen sagt es das, und Sie stellen die Frist ein. R2 müssen Sie in Cloudflare einmal einschalten (verlangt eine Zahlungskarte, die ersten 10 GB sind kostenlos). **Auf dem Firmenserver:** starten Sie `office setup --server --yes`, kopieren Sie `server/pull-backups.mjs` und die Datei `company-server.env` auf den Server und starten Sie stündlich `node --env-file=company-server.env pull-backups.mjs /sicherungen`. Der Server fragt selbst, in die Firma wird nichts geöffnet. Nach 90 Tagen löscht das Skript die Dateien, die es selbst angelegt hat, die letzte Kopie jeder App behält es aber immer; kopieren Sie es nach einer neuen Version von Teamwain erneut. Die Kopie der Personenliste bleibt in der Cloud, darin liegt der Signaturschlüssel. Probieren Sie die Wiederherstellung einmal im Quartal mit einer Testdatenbank.

## Rollen

| Rolle | In den Apps | In der Verwaltung der Personen |
|---|---|---|
| Nutzer | nur die Apps, für die Sie ihn zulassen | kein Zugang |
| Ersteller | wie ein Nutzer | kein Zugang; muss auch im GitHub der Firma sein, fügen Sie ihn dort extra hinzu |
| Administrator | wie ein Nutzer | ändert die Personenliste |

## Jeden Tag

- **Hinzufügen:** E-Mail → „Hinzufügen“ → „Zulassen für“ die App. Hat die E-Mail eine andere Domain als die Administratoren, fragt die Seite vor dem Speichern nach. Den Code per E-Mail bekommt jemand erst, wenn er mindestens eine App öffnen darf.
- **Einladen:** Öffnen Sie bei der Person „Einladung“ → „Kopieren“ oder „In meinem E-Mail-Programm öffnen“. Sie schicken sie von Ihrer eigenen E-Mail, die Verwaltung verschickt nichts. Darin stehen die genaue E-Mail und der Satz „Kein Code angekommen? Bitten Sie den Administrator, Sie hinzuzufügen.“ Wer nicht auf der Liste steht, bekommt keinen Code, auch wenn die Seite das behauptet.
- **Entfernen:** „Entfernen“. Die Apps lassen die Person beim nächsten Laden nicht mehr hinein, auch wenn sie noch angemeldet ist. Bei einem Ersteller oder Administrator erinnert die Seite, wo Sie ihn noch entfernen müssen: aus dem GitHub der Firma, aus Cloudflare (Mitglieder des Kontos) und aus dem KI-Konto der Firma. Selbst tut sie es nicht. Machen Sie dasselbe bei einer Person, die früher Ersteller oder Administrator war.
- **Versehentlich Entfernte zurückholen:** „Kürzlich entfernt“ → „Zurückholen“, innerhalb von 30 Tagen. Auch der Zugriff auf die Apps kommt zurück. Ein Administrator kommt als Nutzer zurück; zum Administrator müssen Sie ihn erneut machen.
- Der letzte Administrator kann nicht entfernt werden.

## Wie lange was gespeichert bleibt

Das Aufräumen läuft einmal am Tag von selbst in `people-admin`; nach Ablauf der Frist werden die Daten also spätestens am folgenden Tag gelöscht. Es schreibt „alte Einträge gelöscht“ in den Verlauf, ohne Namen und E-Mails.

| Was | Wie lange | Danach |
|---|---|---|
| eine entfernte Person: E-Mail, Rolle, Apps und Zeitpunkt des Entfernens | 30 Tage | gelöscht, Zurückholen geht nicht mehr |
| der Verlauf der Änderungen, auch mit den E-Mails entfernter Personen | 12 Monate | gelöscht |
| die E-Mail eines Administrators bei dem, was er eingestellt hat (Dateien, Verbindungen, Websites, Einstellungen), wenn er nicht mehr auf der Personenliste steht | 12 Monate | ersetzt durch „entfernter Administrator“ |
| Sicherungen in der Cloud | 90 Tage | gelöscht, in der Regel innerhalb eines Tages |
| Nachrichten von Kollegen an den Administrator | 12 Monate, von entfernten Personen 30 Tage | gelöscht |
| Anfrage auf Zugang zu einer App | bis zur Antwort, höchstens 12 Monate; eine abgelehnte 30 Tage | gelöscht, danach kann man erneut bitten |
| wie oft welche App an welchem Tag geöffnet wurde, unter 5 berechtigten Personen nur der Monat (nur wenn Sie die Zählung einschalten) | 400 Tage | gelöscht |

- Die Fristen stehen an einer Stelle, in `src/retention.mjs`. **Lassen Sie sie vor dem Start vom Anwalt der Firma bestätigen.**
- Gelöschte Daten bleiben noch im Verlauf der Datenbank, den Cloudflare führt: 30 Tage, im kostenlosen Tarif 7 Tage.
- Cloudflare führt im Konto der Firma 18 Monate lang ein eigenes Protokoll der Änderungen. Das Aufräumen rührt es nicht an.
- **Eine Firma, die die Liste schon hat:** Führen Sie die drei Befehle aus dem Teil „Alle Apps schließen“ in der angegebenen Reihenfolge aus. Ohne die Änderung der Datenbank funktioniert das Entfernen, aber Zurückholen geht nicht, das Aufräumen läuft nicht und ein Ersteller lässt sich nicht hinzufügen. Personen, Zugriffe und Verlauf bleiben bei der Änderung, wie sie sind.

## Alle Apps schließen

Ein gestohlenes Notebook oder ein Verdacht: Drücken Sie in `people-admin` „Alle Apps für Personen schließen“ und bestätigen Sie. Ab der nächsten Anfrage kommt niemand mehr in eine App, auch kein Administrator. Versuchen Sie dann, eine beliebige App zu öffnen, und laden Sie die Seite in einer Minute neu: Sie soll „Das Tor hat es bestätigt“ zeigen. Die Bestätigung gilt 10 Minuten. Die Daten bleiben, die Verwaltung der Personen funktioniert weiter und der Verlauf zeigt, wer sie wann geschlossen hat. Entfernen Sie die Personen, denen Sie nicht vertrauen, und drücken Sie „Apps öffnen“.

- **Was es nicht tut:** Es stoppt keine automatischen Aufgaben in den Apps, meldet niemanden bei Cloudflare ab, und eine schon offene Verbindung kann noch kurz weiterlaufen.
- **Eine Firma, die die Liste schon hat:** in dieser Reihenfolge `npx wrangler d1 migrations apply people --remote -c wrangler.gate.toml`, `npx wrangler deploy -c wrangler.gate.toml`, `npx wrangler deploy -c wrangler.admin.toml`. Bis der erste Schritt erledigt ist, funktionieren die Apps wie bisher und die Schaltfläche fehlt. Mit dem alten Tor würde die Schaltfläche nichts schließen. **Veröffentlichen Sie das Tor nicht schrittweise nach Prozent:** Bei zwei Versionen gleichzeitig lässt die ältere Personen hinein, während die Seite geschlossen meldet. Veröffentlichen Sie danach alle Apps neu, damit sie den Personen „Die Apps der Firma sind jetzt geschlossen“ zeigen. Wer sich erst anmeldet, sieht nur die Ablehnung von Cloudflare.
- **„Das Schließen lässt sich nicht bestätigen, die Apps können offen sein“:** Das Tor hat sich seit dem Schließen oder in den letzten 10 Minuten nicht gemeldet, oder es läuft eine ältere Version, die die Schaltfläche nicht kennt. Versuchen Sie, eine beliebige App zu öffnen, und laden Sie die Seite in einer Minute neu. Die Meldung bleibt? 1. Entfernen Sie in Zero Trust → **Access controls → Applications** bei jeder App die Regel „Personen“ und drücken Sie **Revoke existing tokens**; `people-admin` lassen Sie, wie es ist. 2. Führen Sie die drei Befehle aus dem vorigen Punkt aus. 3. Geben Sie die Regel „Personen“ einer App zurück und versuchen Sie, sie zu öffnen. Sobald die Seite das Schließen bestätigt, geben Sie sie auch den anderen zurück. Nach der Rückkehr zu einem älteren Tor kann die Seite noch 10 Minuten die alte Bestätigung zeigen.
- **„Es lässt sich nicht feststellen, ob die Apps geschlossen sind“:** In der Datenbank fehlt die Tabelle `stop` oder sie hat eine andere Form. Hat sie eine andere Form, löschen Sie sie zuerst: `npx wrangler d1 execute people --remote -c wrangler.gate.toml --command "DROP TABLE stop"`. `npx wrangler d1 execute people --remote -c wrangler.gate.toml --file migrations/0002_stop.sql` legt sie neu an; die Apps sind danach offen. **Besteht der Verdacht weiter, schließen Sie sie sofort wieder.**
- **Nachdem die Datenbank in der Zeit zurückgesetzt wurde (Time Travel):** Auch der alte Zustand der Apps und die alte Personenliste sind zurück. Prüfen Sie sofort, was die Seite zeigt, schließen Sie die Apps wieder und entfernen Sie erneut, wen Sie inzwischen entfernt hatten. Auch gelöschte Daten sind zurück, das nächste Aufräumen löscht sie.
- **Gestohlenes Notebook eines Administrators:** Der Dieb würde die Apps wieder öffnen. Deshalb drückt **ein anderer Administrator** zuerst in `people-admin` beim gestohlenen Konto „Zum Nutzer machen“ oder „Entfernen“, meldet es dann bei Cloudflare ab (Zero Trust → **Team & Resources → Users** → die Person → **Action → Revoke**) und entfernt es aus den Mitgliedern des Cloudflare-Kontos. Erst danach schließt er die Apps.

## Wenn etwas nicht geht

- **Nach einer Aktualisierung des Tors** veröffentlichen Sie sofort alle Apps neu, und umgekehrt. Bis dahin zeigen sie „Gesperrt“ (`not-on-the-list` im Protokoll).
- **Die Liste antwortet nicht:** die Apps bleiben gesperrt. Ein Administrator kommt als Mitglied des Cloudflare-Kontos in `people-admin`, das Tor braucht er dafür nicht.
- **Was die Sperre nicht garantiert:** ein Administrator des Cloudflare-Kontos kann die Sperren ausschalten oder die Datenbank direkt ändern. Halten Sie ihre Zahl klein und verlangen Sie die Bestätigung in zwei Schritten.
- Auch der Signaturschlüssel liegt in der Datenbank. Schicken Sie ihre Sicherung niemandem und legen Sie sie nicht ins Repository.
- Die Firma sollte den **bezahlten Workers-Tarif** haben. Das Tor ist öffentlich: im kostenlosen Tarif kann ein Fremder es überfluten, das Tageslimit verbrauchen und die Apps bleiben gesperrt.
