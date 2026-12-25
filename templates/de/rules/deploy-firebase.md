---
paths: {{rulePaths.deployFirebase}}
---
<!-- Translated from templates/cs/rules/deploy-firebase.md @ 5130c4902dffe6e8bf4cb9436ad1ede4e39c3add -->
# Functions deployen (der Adapter deploy-firebase)
- Auch ein gezieltes Deploy einer einzelnen Function läuft über die Discovery ALLER Exports → ohne `FUNCTIONS_DISCOVERY_TIMEOUT` schlägt es fehl; die Standardvorgabe von 120 s reicht für einen schweren Modulgraphen nicht aus (Konfiguration: `adapterOptions.deploy-firebase.discoveryTimeout`, derzeit {{firebase.discoveryTimeout}}). Mit einem `require`-Profil messen, nicht raten. Ein Deploy löscht nie etwas: Eine entfernte Function verschwindet erst mit `firebase functions:delete <fn> --region {{firebase.region}}`.
- `firebase functions:list` zeigt das Deploy-Datum nicht → `gcloud functions describe <fn> --region {{firebase.region}} --project {{firebase.projectId}} --format="value(updateTime)"`; ohne `--format` (und bei `functions:list --json`) werden die Werte der Umgebungsvariablen ausgegeben.
- `firebase functions:log --lines N` ignoriert N und liefert womöglich nicht die neuesten Einträge (immer 15 Datensätze) · Logs mit `gcloud logging read '<filter>' --project {{firebase.projectId}} --freshness=30m --limit 2000` lesen und den Filter gegenprüfen mit einem String, der im Log VORKOMMT.
- Null Aufrufe im Log beweisen nur dann, dass eine Function tot ist, wenn das Subsystem lief: zuerst die Schalter und ihr Datum, eine Abfrage mit `httpRequest.requestMethod!=""` und eine Gegenprobe des Filters an einer Function mit bekannter Null-Aktivität UND bekannter Aktivität.
- Der Deploy-Umfang wird direkt VOR dem Deploy gemessen, nicht bei der Planung: Ein Diff gegen den DEPLOYTEN Stand kündigt sich nicht an, und `git status` ist sauber.
