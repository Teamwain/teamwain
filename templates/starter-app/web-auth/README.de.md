# __APP_NAME__

Eine kleine Web-App (PWA) mit **Anmeldung per E-Mail-Link** und **Listen, die mehrere Personen teilen**, auf einer Supabase-Datenbank. Per Link öffnen, auf den Startbildschirm legen.

- Ohne Verbindung zur Datenbank läuft die App im **Demo-Modus** (ein Hinweis und eine Liste nur auf dem Gerät); der Build scheitert deshalb nie.
- `src/core/` — die Logik (ohne Browser, Framework und Netz); eigene Tests: `npm test`
- `src/ui/` — was Sie sehen (Preact); `src/ui/backend.ts` ist die einzige Stelle, die die Verbindung aufbaut
- `backend/` — die Datenbank: Tabellen, Regeln, wer was sieht (Row Level Security), Demodaten, Tests der Regeln. Siehe `backend/README.de.md`
- `npm run dev` zum Ausprobieren, `npm run build` zum Bauen, `npm run check:manifest` prüft die Installation der App

## Mit Ihrer Datenbank verbinden (einmalig)

1. Legen Sie die Datenbank an. Die Tabellen fügt **nur** GitHub hinzu (nutzen Sie nicht den SQL-Editor von Supabase: er vermerkt nicht, was lief, und der nächste Lauf scheitert dann).
   1. Legen Sie kostenlos ein Projekt auf supabase.com an. Wählen Sie ein Datenbankpasswort und speichern Sie es.
   2. Öffnen Sie auf GitHub in Ihrem Repository **Settings → Environments → New environment** und nennen Sie es `supabase-production`.
   3. Aktivieren Sie darin **Required reviewers**, tragen Sie sich selbst ein und speichern Sie.
   4. Fügen Sie dort mit **Add environment secret** `SUPABASE_ACCESS_TOKEN` hinzu: den Token erstellen Sie in Ihrem Supabase-Konto auf der Seite **Access Tokens** (supabase.com/dashboard/account/tokens).
   5. Fügen Sie genauso `SUPABASE_DB_PASSWORD` hinzu: das ist das Passwort aus Punkt 1.
   6. Fügen Sie unter **Settings → Secrets and variables → Actions → Variables** `SUPABASE_PROJECT_REF` hinzu: die 20 Zeichen der Projektadresse (`https://<diese 20 Zeichen>.supabase.co`).
   7. Öffnen Sie **Actions → Backend · Migrate → Run workflow**.
   8. Der Lauf wartet auf die Freigabe: öffnen Sie ihn, klicken Sie auf **Review deployments**, haken Sie `supabase-production` an und bestätigen Sie mit **Approve and deploy**.
   - **Privates Repository:** GitHub bietet die Freigabe eines Laufs hier nur mit Enterprise an; mit Pro und Team wartet der Lauf also nicht und ändert die Tabellen sofort. Im kostenlosen Tarif kann die Umgebung gar keine Secrets speichern; bitte dort jemanden aus der IT um `npx supabase@3.6.0 db push --workdir backend --remote="<Session-pooler-Adresse>"`.
2. Öffnen Sie in Supabase **Authentication → URL configuration** und tragen Sie die Adresse Ihrer App bei den erlaubten Weiterleitungsadressen ein (der Link in der E-Mail führt dorthin zurück).
3. Kopieren Sie `.env.example` nach `.env` und füllen Sie `VITE_SUPABASE_URL` und `VITE_SUPABASE_PUBLISHABLE_KEY` aus (der **Publishable**-Key; Project settings → API keys).
4. `npm run dev`.

## Sicherungen: im Free-Tarif werden Ihre Daten nicht gesichert

Supabase sichert die Datenbank im Free-Tarif nicht und Teamwain bisher auch nicht (die bezahlten Tarife von Supabase sichern täglich). Was Sie löschen oder verlieren, lässt sich nicht zurückholen.

Machen Sie nach jeder wichtigen Änderung von Hand eine Kopie: öffnen Sie in Supabase den **Table Editor**, exportieren Sie die Tabellen `lists`, `list_members`, `list_invites` und `items` als CSV (der Knopf kann anders heißen) und bewahren Sie die Dateien **außerhalb dieses Repositorys** auf (sie enthalten Daten von Menschen). Die Kopie enthält weder die Benutzerkonten noch die Regeln, und eine Wiederherstellung daraus haben wir nicht erprobt.

## Schlüssel

In die App gehören nur die Projektadresse und der **öffentliche** Schlüssel. Der geheime Schlüssel (`sb_secret_…`, älterer Name `service_role`) und Zugriffstokens (`sbp_…`) umgehen alle Regeln: Legen Sie sie nie in der App, in `.env`, diesem Repository oder einem Chat ab. Die App lehnt einen geheimen Schlüssel ab, und der Geheimnis-Scan der Fabrik schlägt bei einem Fund fehl.

- Fehler: Ein unbehandelter Fehler zeigt eine Meldung mit dem Knopf **Fehler melden** (vorbefülltes GitHub-Issue, die App sendet selbst nichts). Setzen Sie `REPORT_REPO` in `src/ui/config.ts`.
- Zahlungen: Setzen Sie `PAYMENT_LINK` in `src/ui/config.ts` auf einen Stripe Payment Link, dann erscheint der Knopf **Bezahlen** (ohne Server, ohne geheimen Schlüssel).
- **Die Vorschau einer Änderung und die Datenbank:** Eine Vorschau bekommt nie `SUPABASE_URL` oder `SUPABASE_PUBLISHABLE_KEY` der echten App. Sie läuft im Demo-Modus, die Anmeldung funktioniert dort nicht. Möchten Sie sie in der Vorschau testen? Legen Sie ein zweites Supabase-Projekt zum Testen an und tragen Sie auf GitHub unter **Settings → Secrets and variables → Actions → Variables** `PREVIEW_SUPABASE_URL` und `PREVIEW_SUPABASE_PUBLISHABLE_KEY` ein. Ruft die App einen anderen Dienst auf, arbeitet eine Vorschau mit echten Daten.
- **Anmeldung auf einer geteilten Adresse:** Der Browser merkt sich die Anmeldung jeder Person. Unter der Adresse `<Besitzer>.github.io` können alle Ihre Apps und jede Vorschau einer Änderung (`/preview/pr-7/`, Code, den noch niemand freigegeben hat) sie lesen und für diese Person handeln. Bevor sich echte Menschen anmelden, geben Sie der App eine [eigene Domain](https://github.com/teamwain/teamwain/blob/main/docs/domena.md#deutsch) und schalten Sie die Vorschauen aus (`"app": { "previews": false }` in `teamwain.config.json`).
