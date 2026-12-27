# __APP_NAME__

Eine interne App der Firma. Hinein kommt nur, wen der Administrator auf der Seite „Personen in der Firma“ hinzugefügt hat (Ordner `web-internal-people`, richte ihn zuerst ein).

- Die Sperre `src/index.mjs` läuft vor jeder Datei und allen Daten. Sie prüft die Anmeldung von Cloudflare und fragt bei **jedem** Laden die Liste der Personen.
- Fehlt eine Einstellung, die Anmeldung oder die Antwort der Liste? Die App zeigt nur „Gesperrt“.
- Deine eigene App schreibst du in `src/app.mjs` und `public/`. Alles in `public/` liegt hinter der Sperre.
- Die Sperre überschreibt bei jeder Antwort die Header `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` und `X-Frame-Options: DENY`. So kann keine andere App der Firma die Dateien der App laden, kein Cache sie behalten und kein Rahmen sie zeigen.
- Schreibzugriffe (alles außer GET und HEAD) müssen von der Adresse der App kommen (Header `Origin`), sonst lehnt die Sperre sie ab. Ein Schreibzugriff darf höchstens 1 MB groß sein (`MAX_BODY` in `src/index.mjs`).

## Sensible Daten = ein eigenes Konto

Die Apps der Firma teilen sich ein Cloudflare-Konto. Eine App mit **Löhnen, Gesundheit oder Bewertungen von Personen** gehört in ein **eigenes Cloudflare-Konto**. Nur ein eigenes Konto trennt Apps wirklich; die Prüfung unten schützt die anderen Apps. Schlechter Code kann aber weiterhin die Daten **seiner eigenen** App nach außen senden und deren eigene Sperre ausschalten.

## Was die App von der Firma holen kann

Ist die Firmenverwaltung eingerichtet, steht in `env.COMPANY` eine Verbindung, die selbst weiß, welche App fragt. Jede Antwort kann `{ error }` sein: Die App muss auch ohne sie funktionieren und der Person klar sagen, was los ist. `const { rows, error } = await env.COMPANY.call('read', 'Lager: Bestand')`

| Aufruf | Was er liefert |
|---|---|
| `look` | Name, Farbe, Logo, Schrift und Zeilen für die Fußzeile. Verwende sie statt eigener. |
| `template`, Name oder Art (`document`, `slides`, `table`, `drawing`, `email`) | die Vorlage der Firma als Datei |
| `fill`, Vorlage, `{ feld: wert }` | eine fertige Datei mit ausgefüllten `{{feldern}}`; fehlende werden genannt |
| `knowledge`, Name (ohne Namen = Liste) | ein Text aus der Firmenbibliothek |
| `publish`, Name, `{ columns, rows }` | bietet anderen Apps eine Tabelle an; `wanted: false` = noch liest sie niemand |
| `offers`, `ask`, Tabelle, `{ columns, why }` | was es gibt, und ein Wunsch nach einer Verbindung; ein Administrator entscheidet |
| `read`, Tabelle | `{ columns, rows, at }`, nur erlaubte Spalten; zeige `at` immer an, die Daten können älter sein |
| `open` oder `text`, ein verbundener Ordner, ein Wert seiner Spalte `Content` | diese Datei: `{ name, bytes }`, oder die Wörter darin `{ name, text, whole }` (Word, PowerPoint, reiner Text; `whole: false` = nicht alles, sag das); PDF und Bild ergeben `no-text` |
| `think`, `{ task, data, max }` | eine Antwort der KI; `task` ist ein fester Text der App, was Personen geschrieben haben, gehört in `data` |

Kopiere Aussehen und Vorlagen nie dauerhaft ins Projekt: Der Administrator ändert sie an einer Stelle. Die KI in einer App schlägt nur vor, das Ergebnis bestätigt ein Mensch.

## Einrichtung

**Am schnellsten:** `npx --yes github:teamwain/teamwain#v0.7.1 office app …` (Anleitung im Ordner `web-internal-people`) erledigt die Schritte 2 bis 5 für dich. Von Hand:

Richte zuerst die Liste der Personen ein (`web-internal-people`). Keine der Angaben ist geheim. Du trägst sie in Cloudflare ein, nicht im Repository, damit eine Änderung am Code sie nicht ändern kann. Das macht der Administrator, kein normaler Nutzer.

1. **GitHub:** Sperre den Hauptzweig, damit eine Änderung erst nach einer Freigabe hineinkommt. Bei einem privaten Repository brauchst du dafür das bezahlte GitHub Team.
2. **Cloudflare:** Workers & Pages → Create application → GitHub → Repository auswählen. Jede App braucht einen anderen Namen; derselbe Name würde eine andere App überschreiben. Stelle ein:
   **Scrolle in der Karte „Set up your application“ zuerst nach unten.** Die Felder Deploy command, Preview command und die Variablen erscheinen erst dann. Ohne sie liefe die Veröffentlichung mit dem voreingestellten `npx wrangler deploy` ohne Prüfung.
   - **Build command:** leer lassen.
   - **Build-Variablen:** `SKIP_DEPENDENCY_INSTALL` mit dem Wert `1` und `TEAMWAIN_CARD` mit der zweiten Zeile unten. Das ist die Karte der App: Was darin nicht freigegeben ist, wird nicht veröffentlicht.
   - **Enable Preview Builds:** ausschalten. Trage außerdem in den Befehl für Vorschauen (Preview command) `exit 1` ein. Sonst liefe nicht freigegebener Code mit dem Schlüssel zu allen deinen Apps.
   - **Build cache:** ausschalten.
   - **Deploy command:** Kopiere die ganze erste Zeile. Ersetze in beiden Zeilen die Wörter `SET_…` (Tabelle unten). `SET_ACCESS_AUD` bleibt vorerst stehen.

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

3. Veröffentliche die App. In Zero Trust muss die Anmeldeart **One-time PIN** eingeschaltet sein (Integrations → Identity providers → Add new identity provider). Weise der App die Regel „Personen“ mit dem Umfang **All traffic** zu. Das vorausgewählte „Previews only“ reicht nicht. **Jede App hat in Access eine eigene Anwendung nur mit ihrer Adresse**, also eine eigene Nummer. Keine geteilte Anwendung und kein `*.firma.workers.dev`: mit derselben Nummer kann die Liste der Personen die Apps nicht unterscheiden.
4. Kopiere **erst jetzt** die Nummer der App (64 Zeichen), sie ändert sich mit der Regel. Setze sie in der Variablen `TEAMWAIN_CARD` anstelle von `SET_ACCESS_AUD` ein und starte die Veröffentlichung erneut.
5. Füge dieselbe Nummer auf der Seite „Personen in der Firma“ bei den Apps hinzu und lass Personen hinein.

**Die App braucht eine Datenbank oder einen Dateispeicher?** Der Administrator legt sie an (die Datenbank in der EU) und ergänzt sie am Ende der Variablen `TEAMWAIN_CARD`: `--d1 Nummer-der-Datenbank`, für Speicher `--r2 Name` (in der EU `--r2 eu/Name`). Füge nie die Datenbank `people` oder die einer anderen App hinzu. Die App nennt dieselbe in `wrangler.toml`.

**Die Veröffentlichung wurde gestoppt?** Den Grund nennt das Protokoll in Cloudflare in der Zeile `internal-guard`. Nichts wurde veröffentlicht, die vorige Version läuft weiter. Umgehe die Prüfung nicht: Veröffentliche nicht vom Computer aus und kürze den Befehl nicht. Die App darf keinen eigenen Build und keine npm-Pakete haben. Im Hauptordner darf sie auch keine Dateien haben, die Versionen von Werkzeugen festlegen: `.tool-versions`, `.nvmrc`, `.node-version`, `.python-version`, `runtime.txt`, `.ruby-version`, `.go-version`, `.bun-version`, `.yarnrc.yml`, `.yarnrc`, `.npmrc`, `bunfig.toml`. Cloudflare liest sie noch vor der Prüfung; die Prüfung kann das nicht verhindern, sie veröffentlicht die App nur nicht. Gib echte Daten deshalb erst ein, wenn der Live-Test dazu abgeschlossen ist.

Öffne die App in einem privaten Fenster, bevor du echte Daten einträgst. Sie darf nichts von ihrem Inhalt zeigen.

Der Grund für „Gesperrt“ steht in den Protokollen des Workers: `no-valid-sign-in` (Anmeldung oder Einstellung), `not-on-the-list` (Person nicht hinzugefügt, oder Tor und App haben verschiedene Versionen), `apps-closed` (der Administrator hat alle Apps geschlossen), `list-unavailable` (die Liste antwortet nicht).

Veröffentliche nach einer Aktualisierung des Tors (`web-internal-people`) sofort alle Apps neu, und umgekehrt. Bis dahin zeigen sie „Gesperrt“.
