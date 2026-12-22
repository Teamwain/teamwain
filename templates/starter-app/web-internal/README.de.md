# __APP_NAME__

Eine interne App der Firma. Hinein kommt nur, wen der Administrator auf der Seite „Personen in der Firma“ hinzugefügt hat (Ordner `web-internal-people`, richte ihn zuerst ein).

- Die Sperre `src/index.mjs` läuft vor jeder Datei und allen Daten. Sie prüft die Anmeldung von Cloudflare und fragt bei **jedem** Laden die Liste der Personen.
- Fehlt eine Einstellung, die Anmeldung oder die Antwort der Liste? Die App zeigt nur „Gesperrt“.
- Deine eigene App schreibst du in `src/app.mjs` und `public/`. Alles in `public/` liegt hinter der Sperre.
- Schreibzugriffe (alles außer GET und HEAD) müssen von der Adresse der App kommen (Header `Origin`), sonst lehnt die Sperre sie ab. Ein Schreibzugriff darf höchstens 1 MB groß sein (`MAX_BODY` in `src/index.mjs`).

## Einrichtung

Nichts davon ist geheim. Trage in `wrangler.toml` ein:

1. `name`: der Name der App, für jede App ein anderer. Derselbe Name würde eine andere App überschreiben.
2. `TEAM_DOMAIN`: der Name der Firma bei Cloudflare, also `firma.cloudflareaccess.com`.
3. Veröffentliche die App: `npx wrangler deploy` (das Tor `people-gate` muss schon laufen). In Zero Trust muss die Anmeldeart **One-time PIN** eingeschaltet sein (Integrations → Identity providers → Add new identity provider).
4. Weise der App in Cloudflare die Regel „Personen“ mit dem Umfang **All traffic** zu. Das vorausgewählte „Previews only“ reicht nicht.
5. `ACCESS_AUD`: die Nummer der App (64 Zeichen). Kopiere sie erst **nach** dem Zuweisen der Regel, sie ändert sich damit.
6. Füge dieselbe Nummer auf der Seite „Personen in der Firma“ bei den Apps hinzu und lass Personen hinein.
7. Nachdem `ACCESS_AUD` eingetragen ist, veröffentliche erneut: `npx wrangler deploy`.

Öffne die App in einem privaten Fenster, bevor du echte Daten einträgst. Sie darf nichts von ihrem Inhalt zeigen.

Der Grund für „Gesperrt“ steht in den Protokollen des Workers: `no-valid-sign-in` (Anmeldung oder Einstellung), `not-on-the-list` (Person nicht hinzugefügt), `list-unavailable` (die Liste antwortet nicht).
