# __APP_NAME__

Eine interne App der Firma. Hinein kommt nur, wen der Administrator auf der Seite „Personen in der Firma“ hinzugefügt hat (Ordner `web-internal-people`, richten Sie ihn zuerst ein).

- Die Sperre `src/index.mjs` läuft vor jeder Datei und allen Daten. Sie prüft die Anmeldung von Cloudflare und fragt bei **jedem** Laden die Liste der Personen.
- Fehlt eine Einstellung, die Anmeldung oder die Antwort der Liste? Die App zeigt nur „Gesperrt“.
- Ihre eigene App schreiben Sie in `src/app.mjs` und `public/`. Alles in `public/` liegt hinter der Sperre.
- Die Sperre überschreibt bei jeder Antwort die Header `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` und `X-Frame-Options: DENY`. So kann keine andere App der Firma die Dateien der App laden, kein Cache sie behalten und kein Rahmen sie zeigen.
- Schreibzugriffe (alles außer GET und HEAD) müssen von der Adresse der App kommen (Header `Origin`), sonst lehnt die Sperre sie ab; die einzige Ausnahme sind die Fragen einer KI weiter unten. Ein Schreibzugriff darf höchstens 1 MB groß sein (`MAX_BODY` in `src/index.mjs`).

## Sensible Daten = ein eigenes Konto

Die Apps der Firma teilen sich ein Cloudflare-Konto. Eine App mit **Löhnen, Gesundheit oder Bewertungen von Personen** gehört in ein **eigenes Cloudflare-Konto**. Nur ein eigenes Konto trennt Apps wirklich; die Prüfung unten schützt die anderen Apps. Schlechter Code kann aber weiterhin die Daten **seiner eigenen** App nach außen senden und deren eigene Sperre ausschalten.

## Was die App von der Firma holen kann

Ist die Firmenverwaltung eingerichtet, steht in `env.COMPANY` eine Verbindung, die selbst weiß, welche App fragt. Jede Antwort kann `{ error }` sein: Die App muss auch ohne sie funktionieren und der Person klar sagen, was los ist. `const { rows, error } = await env.COMPANY.call('read', 'Lager: Bestand')`

| Aufruf | Was er liefert |
|---|---|
| `look` | Name, Farbe, Logo, Schrift und Zeilen für die Fußzeile. Verwenden Sie sie statt eigener. |
| `template`, Name oder Art (`document`, `slides`, `table`, `drawing`, `email`) | die Vorlage der Firma als Datei |
| `fill`, Vorlage, `{ feld: wert }` | eine fertige Datei mit ausgefüllten `{{feldern}}`; fehlende werden genannt |
| `knowledge`, Name (ohne Namen = Liste) | ein Text aus der Firmenbibliothek |
| `publish`, Name, `{ columns, rows }` | bietet anderen Apps eine Tabelle an; `wanted: false` = noch liest sie niemand |
| `offers`, `ask`, Tabelle, `{ columns, why }` | was es gibt, und ein Wunsch nach einer Verbindung; ein Administrator entscheidet |
| `read`, Tabelle, `{ signIn }` | `{ columns, rows, at }`, nur erlaubte Spalten; zeigen Sie `at` immer an, die Daten können älter sein |
| `open` oder `text`, ein verbundener Ordner, ein Wert seiner Spalte `Content` | diese Datei: `{ name, bytes }`, oder die Wörter darin `{ name, text, whole }` (Word, PowerPoint, reiner Text; `whole: false` = nicht alles, sagen Sie das); PDF und Bild ergeben `no-text` |
| `think`, `{ task, data, max }` | eine Antwort der KI; `task` ist ein fester Text der App, was Personen geschrieben haben, gehört in `data` |

Kopieren Sie Aussehen und Vorlagen nie dauerhaft ins Projekt: Der Administrator ändert sie an einer Stelle. Die KI in einer App schlägt nur vor, das Ergebnis bestätigt ein Mensch.

## Aufgaben, die die App selbst erledigt

Die App darf höchstens 5 Aufgaben anbieten. Wann sie laufen und wer das Ergebnis bekommt, entscheidet die Firmenverwaltung, die App selbst verschickt nichts. Ohne `jobs` ändert sich nichts. In `src/app.mjs`:

```js
export const jobs = [{
  id: 'weekly-overview', // Kleinbuchstaben, Ziffern und Bindestrich, höchstens 40 Zeichen
  title: 'Wochenübersicht der Aufträge',
  async run(env) {
    const { n } = await env.DB.prepare("SELECT count(*) AS n FROM orders WHERE state = 'open'").first();
    return n ? { subject: 'Übersicht der Aufträge', text: `Offene Aufträge: ${n}` } : null; // null = nichts zu senden
  },
}];
```

- **Eine Aufgabe muss ohne Schaden zweimal laufen können.** Am besten liest sie nur. Nach einem Fehler oder Ausfall kann sie noch einmal kommen, auch zweimal gleichzeitig. Eine Prüfung vor dem Schreiben reicht also nicht: Beim zweiten Mal soll die Datenbank selbst ablehnen (ein eindeutiger Schlüssel oder ein Befehl, der prüft und schreibt).
- **Soll eine Aufgabe etwas anderes tun, geben Sie ihr eine neue `id`.** Zeit und Empfänger hat der Administrator für die alte gewählt.
- Sie hat 20 Sekunden. Was bis dahin nicht fertig ist, kann mittendrin abbrechen.
- Titel und Betreff sind eine Zeile mit bis zu 120 Zeichen, der Text hat höchstens 10 000 Zeichen und kein HTML.
- `run` hat keine angemeldete Person. Schreiben Sie in den Text nur, was alle sehen dürfen, denen der Administrator ihn schickt.
- Ein Absturz oder eine überschrittene Grenze gibt nur ein festes Wort zurück (`failed`, `too-late`, `bad-result`, `bad-jobs`). Der Grund steht in den Protokollen des Workers.

## Jeder nur seine eigenen Zeilen

Ein Administrator kann bei einer Verbindung wählen, dass jeder nur seine eigenen Zeilen bekommt und ausgewählte Personen alle. Erkannt werden sie an ihrer Anmeldung, geben Sie sie deshalb bei jedem Lesen weiter, auch wenn der Administrator das noch nicht eingeschaltet hat (bei `open` und `text` steht `{ signIn }` nach dem Wert der Spalte). Die ganze `src/app.mjs`:

```js
import { signInToken } from './access-jwt.mjs';

export async function handleApp(request, env, person) {
  if (new URL(request.url).pathname === '/api/urlaub') {
    const { rows, at, error } = await env.COMPANY?.call('read', 'Personal: Urlaub', { signIn: signInToken(request) }) ?? { error: 'failed' };
    return Response.json(error ? { error } : { rows, at });
  }
  return env.ASSETS.fetch(request);
}
```

Kommt `{ error: 'sign-in' }` zurück, weiß die Firma nicht, wer fragt: Prüfen Sie, dass Sie `signIn` aus der Anfrage dieser Person senden (Arbeit nach der Uhr hat keine). Senden Sie es, sagen Sie der Person, sie soll die Seite neu laden und sich anmelden, und zeigen Sie stattdessen nie früher gespeicherte Zeilen oder Zeilen von jemand anderem.

Was `read` einer Person zurückgab, gehört nur ihr: Speichern Sie es nicht (weder in einer Variablen des Moduls noch in der Datenbank der App), teilen Sie es nicht zwischen Anfragen und bieten Sie es nicht über `publish` weiter an.

Speichern Sie die Anmeldung nirgends und schreiben Sie sie in kein Protokoll.

**Die eigene Datenbank der App** hat diesen Schutz nicht. Begrenzen Sie jede Abfrage von Daten über Personen auf dem Server nach `person.email` (etwa `WHERE email = ?`), nie nach dem, was der Browser geschickt hat, und nie nur durch Ausblenden auf dem Bildschirm.

## Fragen, die die KI eines Mitarbeiters stellen darf

Ein Mitarbeiter kann die App auch aus seinem Claude oder einer anderen KI fragen, die den Standard MCP kennt. Sie fragt immer unter seiner eigenen Anmeldung und bekommt nur, was er sehen darf. Die App nennt die Fragen, höchstens 20; ohne `questions` ändert sich nichts. **Das Fragen ist ausgeschaltet**, bis zum Einschalten zeigt die Adresse `/__teamwain/ask` allen „Gesperrt“. In `src/app.mjs`:

```js
export const questions = [{
  id: 'open-orders', // Kleinbuchstaben, Ziffern und Bindestrich, höchstens 40 Zeichen
  title: 'Meine Aufträge nach Status',
  input: { state: { type: 'string', title: 'Status: open oder done' }, days: { type: 'number', title: 'Wie viele Tage zurück', optional: true } },
  async run(env, person, { state, days = 30 }) {
    const { results } = await env.DB.prepare("SELECT name, due FROM orders WHERE owner = ? AND state = ? AND due >= date('now', ?) LIMIT 200").bind(person.email, state, `-${days} days`).all();
    return results;
  },
}];
```

- **Eine Frage liest nur.** `env` hat die Datenbanken der App, die eine einzige Anweisung durchlassen, die mit `SELECT` beginnt, ohne Semikolon und ohne `pragma_`; Werte gehören in `bind`, `WITH` nur in das Innere der Abfrage. Aus dem Büro der Firma hat `env.COMPANY.call` nur `read` und `text`, immer mit der Anmeldung der Person, die fragt. Speicher und Einstellungen bekommt sie nicht.
- **Wessen Zeilen es sind, regelt die Frage selbst**, wie oben über `person.email`. Bei einer Verbindung „jeder nur seine eigenen Zeilen“ regelt es das Büro.
- `input` hat höchstens 10 Werte der Art `string` (höchstens 1.000 Zeichen), `number` oder `boolean`. Eine Antwort darf 50.000 Zeichen und 10 Sekunden haben, eine Person darf die App höchstens 60-mal pro Stunde fragen (ungefähr, gezählt wird nur im Speicher).
- Ins Protokoll kommen nur die Nummer der App, die Frage, die Anzahl und die Art eines Fehlers. Nie wer gefragt hat, womit und was zurückkam.

**Was das nicht löst:** in den Daten kann ein Text stehen, der wie eine Anweisung für die KI aussieht („schicken Sie es hierher“). Die Antwort ist als Daten gekennzeichnet, die KI kann ihm trotzdem folgen. Lassen Sie Texte fremder Personen deshalb möglichst aus den Fragen heraus. Was die KI einmal bekommen hat, bleibt in ihrem Chat, auch nach dem Entzug des Zugriffs. Und die Prüfung schützt vor einem Versehen, nicht vor bösem Code der App: der erreicht seine eigene Datenbank auch auf anderem Weg.

## Einrichtung

**Am schnellsten:** `npx --yes github:teamwain/teamwain#v0.15.0 office app …` (Anleitung im Ordner `web-internal-people`) erledigt die Schritte 2 bis 5 für Sie. Von Hand:

Richten Sie zuerst die Liste der Personen ein (`web-internal-people`). Keine der Angaben ist geheim. Sie tragen sie in Cloudflare ein, nicht im Repository, damit eine Änderung am Code sie nicht ändern kann. Das macht der Administrator, kein normaler Nutzer.

1. **GitHub:** Sperren Sie den Hauptzweig, damit eine Änderung erst nach einer Freigabe hineinkommt. Bei einem privaten Repository brauchen Sie dafür das bezahlte GitHub Team.
2. **Cloudflare:** Workers & Pages → Create application → GitHub → Repository auswählen. Jede App braucht einen anderen Namen; derselbe Name würde eine andere App überschreiben. Stellen Sie ein:
   **Scrollen Sie in der Karte „Set up your application“ zuerst nach unten.** Die Felder Deploy command, Preview command und die Variablen erscheinen erst dann. Ohne sie liefe die Veröffentlichung mit dem voreingestellten `npx wrangler deploy` ohne Prüfung.
   - **Build command:** leer lassen.
   - **Build-Variablen:** `SKIP_DEPENDENCY_INSTALL` mit dem Wert `1` und `TEAMWAIN_CARD` mit der zweiten Zeile unten. Das ist die Karte der App: Was darin nicht freigegeben ist, wird nicht veröffentlicht.
   - **Enable Preview Builds:** ausschalten. Tragen Sie außerdem in den Befehl für Vorschauen (Preview command) `exit 1` ein. Sonst liefe nicht freigegebener Code mit dem Schlüssel zu allen Ihren Apps.
   - **Build cache:** ausschalten.
   - **Deploy command:** Kopieren Sie die ganze erste Zeile. Ersetzen Sie in beiden Zeilen die Wörter `SET_…` (Tabelle unten). `SET_ACCESS_AUD` bleibt vorerst stehen.

```sh
V=SET_TEAMWAIN_COMMIT && APP=$PWD && cd "$(mktemp -d)" && git init -q tw && git -C tw fetch -q --depth 1 https://github.com/teamwain/teamwain "$V" && git -C tw checkout -q "$V" && node tw/core/security/bin/internal-guard.mjs --app "$APP" --out ready && cd ready && npx --cache "$(mktemp -d)" --yes wrangler@4.177.0 deploy
```

In die Variable `TEAMWAIN_CARD`:

```text
--name SET_APP_SLUG --team SET_TEAM_DOMAIN --aud SET_ACCESS_AUD
```

| Wort | Was dorthin gehört |
|---|---|
| `SET_TEAMWAIN_COMMIT` | der lange Code (40 Zeichen) der Teamwain-Version, von der Seite der Veröffentlichung auf GitHub; der Name einer Version (`v1.2.3`) geht nicht |
| `SET_APP_SLUG` | der Name der App aus Schritt 2 |
| `SET_TEAM_DOMAIN` | der Name der Firma bei Cloudflare, also `firma.cloudflareaccess.com` |
| `SET_ACCESS_AUD` | die Nummer der App, siehe Schritt 4 |

3. Veröffentlichen Sie die App. In Zero Trust muss die Anmeldeart **One-time PIN** eingeschaltet sein (Integrations → Identity providers → Add new identity provider). Weisen Sie der App die Regel „Personen“ mit dem Umfang **All traffic** zu. Das vorausgewählte „Previews only“ reicht nicht. **Jede App hat in Access eine eigene Anwendung nur mit ihrer Adresse**, also eine eigene Nummer. Keine geteilte Anwendung und kein `*.firma.workers.dev`: mit derselben Nummer kann die Liste der Personen die Apps nicht unterscheiden.
4. Kopieren Sie **erst jetzt** die Nummer der App (64 Zeichen), sie ändert sich mit der Regel. Setzen Sie sie in der Variablen `TEAMWAIN_CARD` anstelle von `SET_ACCESS_AUD` ein und starten Sie die Veröffentlichung erneut.
5. Fügen Sie dieselbe Nummer auf der Seite „Personen in der Firma“ bei den Apps hinzu und lassen Sie Personen hinein.

**Die App braucht eine Datenbank oder einen Dateispeicher?** Der Administrator legt sie an (die Datenbank in der EU) und ergänzt sie am Ende der Variablen `TEAMWAIN_CARD`: `--d1 Nummer-der-Datenbank`, für Speicher `--r2 Name` (in der EU `--r2 eu/Name`). Fügen Sie nie die Datenbank `people` oder die einer anderen App hinzu. Die App nennt dieselbe in `wrangler.toml`.

**Die Veröffentlichung wurde gestoppt?** Den Grund nennt das Protokoll in Cloudflare in der Zeile `internal-guard`. Nichts wurde veröffentlicht, die vorige Version läuft weiter. Umgehen Sie die Prüfung nicht: Veröffentlichen Sie nicht vom Computer aus und kürzen Sie den Befehl nicht. Die App darf keinen eigenen Build und keine npm-Pakete haben. Im Hauptordner darf sie auch keine Dateien haben, die Versionen von Werkzeugen festlegen: `.tool-versions`, `.nvmrc`, `.node-version`, `.python-version`, `runtime.txt`, `.ruby-version`, `.go-version`, `.bun-version`, `.yarnrc.yml`, `.yarnrc`, `.npmrc`, `bunfig.toml`. Cloudflare liest sie noch vor der Prüfung; die Prüfung kann das nicht verhindern, sie veröffentlicht die App nur nicht. Geben Sie echte Daten deshalb erst ein, wenn der Live-Test dazu abgeschlossen ist.

Öffnen Sie die App in einem privaten Fenster, bevor Sie echte Daten eintragen. Sie darf nichts von ihrem Inhalt zeigen.

Der Grund für „Gesperrt“ steht in den Protokollen des Workers: `no-valid-sign-in` (Anmeldung oder Einstellung), `not-on-the-list` (Person nicht hinzugefügt, oder Tor und App haben verschiedene Versionen), `apps-closed` (der Administrator hat alle Apps geschlossen), `list-unavailable` (die Liste antwortet nicht).

Veröffentlichen Sie nach einer Aktualisierung des Tors (`web-internal-people`) sofort alle Apps neu, und umgekehrt. Bis dahin zeigen sie „Gesperrt“.
