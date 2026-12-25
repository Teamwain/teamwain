# Personen in der Firma

Die Liste der Personen und der Apps, die sie öffnen dürfen. Alles läuft im Cloudflare der Firma, sonst sieht es niemand. Zwei Teile über einer Datenbank:

| Teil | Wer ihn öffnen darf | Was er kann |
|---|---|---|
| `people-gate` (`wrangler.gate.toml`) | öffentlich | sagt nur dem Tor von Cloudflare, ob eine Person hinein darf. Eine Frage ohne Signatur von Cloudflare lehnt er ab. |
| `people-admin` (`wrangler.admin.toml`) | nur Administratoren | hinzufügen, entfernen, für eine App zulassen, Verlauf der Änderungen |

## Einrichtung (einmal)

Bevor du beginnst: schalte in Zero Trust → **Integrations → Identity providers → Add new identity provider** die **One-time PIN** ein. Ohne sie bekommt niemand einen Code.

1. Lege in Cloudflare die D1-Datenbank `people` an und wähle die **EU**. Das ist nicht vorausgewählt und später nicht änderbar. Trage ihre Nummer in beide Dateien `wrangler.*.toml` ein (`database_id`).
2. Trage in beide Dateien `TEAM_DOMAIN` ein (`firma.cloudflareaccess.com`).
3. Lege die Tabellen an und veröffentliche das Tor: `npx wrangler d1 migrations apply people --remote -c wrangler.gate.toml`, dann `npx wrangler deploy -c wrangler.gate.toml`.
4. Stelle das Tor `people-gate` auf **öffentlich**. Es ist der einzige öffentliche Teil. Seinen Signaturschlüssel erzeugt es selbst und speichert ihn in der Datenbank; niemand gibt ihn ein.
5. Lege in Zero Trust die Regel „Personen“ vom Typ **External Evaluation** an: Evaluate URL = Adresse des Tors + `/evaluate`, Keys URL = Adresse des Tors + `/keys`. Füge keine E-Mails hinzu.
6. Trage in `wrangler.admin.toml` `FIRST_ADMIN_EMAIL` ein (der erste Administrator) und veröffentliche: `npx wrangler deploy -c wrangler.admin.toml`. Erlaube die App `people-admin` **nur Mitgliedern des Cloudflare-Kontos**, Umfang **All traffic**. Trage danach ihre Nummer in `ADMIN_AUD` ein und veröffentliche erneut.
7. Öffne `people-admin` und füge sofort einen zweiten Administrator hinzu. Auch er muss Mitglied des Cloudflare-Kontos sein, sonst kommt er nicht hinein. Entferne dich selbst erst, wenn seine Anmeldung geklappt hat.
8. Freiwillig: Trage in `wrangler.admin.toml` `GITHUB_MEMBERS_URL` (die Seite mit den Mitgliedern eurer GitHub-Organisation) und `APPS_URL` (die Seite mit den Apps der Firma, sie kommt in die Einladung) ein. Beide beginnen mit `https://`. Leer = die Seite zeigt nur den Text ohne Link.

## Rollen

| Rolle | In den Apps | In der Verwaltung der Personen |
|---|---|---|
| Nutzer | nur die Apps, für die du ihn zulässt | kein Zugang |
| Ersteller | wie ein Nutzer | kein Zugang; muss auch im GitHub der Firma sein, füge ihn dort extra hinzu |
| Administrator | wie ein Nutzer | ändert die Personenliste |

## Jeden Tag

- **Hinzufügen:** E-Mail → „Hinzufügen“ → „Zulassen für“ die App. Hat die E-Mail eine andere Domain als die Administratoren, fragt die Seite vor dem Speichern nach.
- **Einladen:** Öffne bei der Person „Einladung“ → „Kopieren“ oder „In meinem E-Mail-Programm öffnen“. Du schickst sie von deiner eigenen E-Mail, die Verwaltung verschickt nichts. Darin stehen die genaue E-Mail und der Satz „Kein Code angekommen? Bitte den Administrator, dich hinzuzufügen.“ Wer nicht auf der Liste steht, bekommt keinen Code, auch wenn die Seite das behauptet.
- **Entfernen:** „Entfernen“. Die Apps lassen die Person beim nächsten Laden nicht mehr hinein, auch wenn sie noch angemeldet ist. Bei einem Ersteller oder Administrator erinnert die Seite, wo du ihn noch entfernen musst: aus dem GitHub der Firma, aus Cloudflare (Mitglieder des Kontos) und aus dem KI-Konto der Firma. Selbst tut sie es nicht. Mach dasselbe bei einer Person, die früher Ersteller oder Administrator war.
- **Versehentlich Entfernte zurückholen:** „Kürzlich entfernt“ → „Zurückholen“, innerhalb von 30 Tagen. Auch der Zugriff auf die Apps kommt zurück. Ein Administrator kommt als Nutzer zurück; zum Administrator musst du ihn erneut machen.
- Der letzte Administrator kann nicht entfernt werden.

## Wie lange was gespeichert bleibt

Das Aufräumen läuft einmal am Tag von selbst in `people-admin`; nach Ablauf der Frist werden die Daten also spätestens am folgenden Tag gelöscht. Es schreibt „alte Einträge gelöscht“ in den Verlauf, ohne Namen und E-Mails.

| Was | Wie lange | Danach |
|---|---|---|
| eine entfernte Person: E-Mail, Rolle, Apps und Zeitpunkt des Entfernens | 30 Tage | gelöscht, Zurückholen geht nicht mehr |
| der Verlauf der Änderungen, auch mit den E-Mails entfernter Personen | 12 Monate | gelöscht |

- Die Fristen stehen an einer Stelle, in `src/retention.mjs`. **Lass sie vor dem Start vom Anwalt der Firma bestätigen.**
- Gelöschte Daten bleiben noch im Verlauf der Datenbank, den Cloudflare führt: 30 Tage, im kostenlosen Tarif 7 Tage.
- Cloudflare führt im Konto der Firma 18 Monate lang ein eigenes Protokoll der Änderungen. Das Aufräumen rührt es nicht an.
- **Eine Firma, die die Liste schon hat:** Führe die drei Befehle aus dem Teil „Alle Apps schließen“ in der angegebenen Reihenfolge aus. Ohne die Änderung der Datenbank funktioniert das Entfernen, aber Zurückholen geht nicht, das Aufräumen läuft nicht und ein Ersteller lässt sich nicht hinzufügen. Personen, Zugriffe und Verlauf bleiben bei der Änderung, wie sie sind.

## Alle Apps schließen

Ein gestohlenes Notebook oder ein Verdacht: Drücke in `people-admin` „Alle Apps für Personen schließen“ und bestätige. Ab der nächsten Anfrage kommt niemand mehr in eine App, auch kein Administrator. Versuche dann, eine beliebige App zu öffnen, und lade die Seite in einer Minute neu: Sie soll „Das Tor hat es bestätigt“ zeigen. Die Bestätigung gilt 10 Minuten. Die Daten bleiben, die Verwaltung der Personen funktioniert weiter und der Verlauf zeigt, wer sie wann geschlossen hat. Entferne die Personen, denen du nicht vertraust, und drücke „Apps öffnen“.

- **Was es nicht tut:** Es stoppt keine automatischen Aufgaben in den Apps, meldet niemanden bei Cloudflare ab, und eine schon offene Verbindung kann noch kurz weiterlaufen.
- **Eine Firma, die die Liste schon hat:** in dieser Reihenfolge `npx wrangler d1 migrations apply people --remote -c wrangler.gate.toml`, `npx wrangler deploy -c wrangler.gate.toml`, `npx wrangler deploy -c wrangler.admin.toml`. Bis der erste Schritt erledigt ist, funktionieren die Apps wie bisher und die Schaltfläche fehlt. Mit dem alten Tor würde die Schaltfläche nichts schließen. **Veröffentliche das Tor nicht schrittweise nach Prozent:** Bei zwei Versionen gleichzeitig lässt die ältere Personen hinein, während die Seite geschlossen meldet. Veröffentliche danach alle Apps neu, damit sie den Personen „Die Apps der Firma sind jetzt geschlossen“ zeigen. Wer sich erst anmeldet, sieht nur die Ablehnung von Cloudflare.
- **„Das Schließen lässt sich nicht bestätigen, die Apps können offen sein“:** Das Tor hat sich seit dem Schließen oder in den letzten 10 Minuten nicht gemeldet, oder es läuft eine ältere Version, die die Schaltfläche nicht kennt. Versuche, eine beliebige App zu öffnen, und lade die Seite in einer Minute neu. Die Meldung bleibt? 1. Entferne in Zero Trust → **Access controls → Applications** bei jeder App die Regel „Personen“ und drücke **Revoke existing tokens**; `people-admin` lässt du, wie es ist. 2. Führe die drei Befehle aus dem vorigen Punkt aus. 3. Gib die Regel „Personen“ einer App zurück und versuche, sie zu öffnen. Sobald die Seite das Schließen bestätigt, gib sie auch den anderen zurück. Nach der Rückkehr zu einem älteren Tor kann die Seite noch 10 Minuten die alte Bestätigung zeigen.
- **„Es lässt sich nicht feststellen, ob die Apps geschlossen sind“:** In der Datenbank fehlt die Tabelle `stop` oder sie hat eine andere Form. Hat sie eine andere Form, lösche sie zuerst: `npx wrangler d1 execute people --remote -c wrangler.gate.toml --command "DROP TABLE stop"`. `npx wrangler d1 execute people --remote -c wrangler.gate.toml --file migrations/0002_stop.sql` legt sie neu an; die Apps sind danach offen. **Besteht der Verdacht weiter, schließe sie sofort wieder.**
- **Nachdem die Datenbank in der Zeit zurückgesetzt wurde (Time Travel):** Auch der alte Zustand der Apps und die alte Personenliste sind zurück. Prüfe sofort, was die Seite zeigt, schließe die Apps wieder und entferne erneut, wen du inzwischen entfernt hattest. Auch gelöschte Daten sind zurück, das nächste Aufräumen löscht sie.
- **Gestohlenes Notebook eines Administrators:** Der Dieb würde die Apps wieder öffnen. Deshalb drückt **ein anderer Administrator** zuerst in `people-admin` beim gestohlenen Konto „Zum Nutzer machen“ oder „Entfernen“, meldet es dann bei Cloudflare ab (Zero Trust → **Team & Resources → Users** → die Person → **Action → Revoke**) und entfernt es aus den Mitgliedern des Cloudflare-Kontos. Erst danach schließt er die Apps.

## Wenn etwas nicht geht

- **Nach einer Aktualisierung des Tors** veröffentliche sofort alle Apps neu, und umgekehrt. Bis dahin zeigen sie „Gesperrt“ (`not-on-the-list` im Protokoll).
- **Die Liste antwortet nicht:** die Apps bleiben gesperrt. Ein Administrator kommt als Mitglied des Cloudflare-Kontos in `people-admin`, das Tor braucht er dafür nicht.
- **Was die Sperre nicht garantiert:** ein Administrator des Cloudflare-Kontos kann die Sperren ausschalten oder die Datenbank direkt ändern. Halte ihre Zahl klein und verlange die Bestätigung in zwei Schritten.
- Auch der Signaturschlüssel liegt in der Datenbank. Schick ihre Sicherung niemandem und lege sie nicht ins Repository.
- Die Firma sollte den **bezahlten Workers-Tarif** haben. Das Tor ist öffentlich: im kostenlosen Tarif kann ein Fremder es überfluten, das Tageslimit verbrauchen und die Apps bleiben gesperrt.
