# Backend-Vorlage: Supabase (geteilte Liste)

Dieser Ordner gibt deiner App eine Datenbank und eine Anmeldung. Er zeigt das Beispiel einer **geteilten Liste**: mehrere Personen, und jede sieht nur die Listen, zu denen sie gehört.

## Was drin ist

- `supabase/migrations/` – die Tabellen der Datenbank (`lists`, `list_members`, `items`) und die Regeln, wer was sehen darf.
- `supabase/seed.sql` – erfundene Demo-Daten (Anna, Ben, Cara) zum Ausprobieren auf deinem Rechner.

## Warum die Regeln in der Datenbank liegen

Die Regeln heißen **Row Level Security** (RLS), auf Deutsch „Sicherheit pro Zeile“. Die Datenbank prüft sie selbst bei jeder Anfrage, deshalb kann ein Fehler im App-Code fremde Daten nicht öffnen. Jede Tabelle hier hat RLS eingeschaltet und mindestens eine Regel. Ein Test in diesem Repo schlägt fehl, wenn du eine Tabelle ohne beides hinzufügst. Wer nicht angemeldet ist, sieht nichts.

## Auf deinem Rechner starten

1. Installiere Docker und die [Supabase CLI](https://supabase.com/docs/guides/local-development).
2. Führe im Ordner, der `supabase/` enthält, `supabase start` aus. Es entsteht eine lokale Datenbank mit den Tabellen und den Demo-Daten.
3. `supabase db reset` löscht die lokalen Daten und baut sie aus den Dateien neu auf. Das betrifft nur deinen Rechner.

## Tests der Regeln (RLS) gegen eine echte Datenbank

Die Tests beweisen, dass Fremde die Liste anderer wirklich nicht lesen können (`tests/rls.sql`). Ein Befehl:

- `node templates/backend-supabase/tests/run-rls.mjs` – startet ein temporäres lokales Postgres (ohne Docker, nur Unix-Socket, kein Netzwerkport), wendet Migrationen und Seed an, führt die Tests aus und löscht alles. Benötigt eine Postgres-Installation (`initdb`, `pg_ctl`, `psql`).
- `supabase start`, dann `node templates/backend-supabase/tests/run-rls.mjs --url postgresql://postgres:postgres@127.0.0.1:54322/postgres` – führt die Tests gegen dein lokales Supabase aus. Jeder andere Rechner als dein eigener wird abgelehnt; ein entferntes Projekt wird nie benutzt. Die Tests laufen in einer Transaktion, die zurückgerollt wird.
- `npm test` in diesem Repo führt sie ebenfalls aus; ohne Postgres werden diese Tests übersprungen.

## Schlüssel: was in die App darf

- Der **öffentliche** Schlüssel (`sb_publishable_…`, älterer Name `anon`) und die Projekt-Adresse sind für die App gedacht. Sie sind sicher, **weil** die Regeln oben gelten.
- Der **geheime** Schlüssel (`sb_secret_…`, älterer Name `service_role`) umgeht alle Regeln. Er gehört **nie** in die App, in dieses Repo oder in einen Chat. Die App braucht ihn nicht.
- `.env.example` enthält nur öffentliche Werte (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`). Das secret-scan-Gate schlägt fehl, wenn ein geheimer Schlüssel (`sb_secret_…`, ein `service_role`-Schlüssel) oder ein Zugriffstoken (`sbp_…`) im Repo oder im App-Build (`dist/`) auftaucht; ein öffentlicher Schlüssel (`anon` / `sb_publishable_…`) ist in Ordnung.

## Datenschutz

Für die Daten der Nutzer ist der Betreiber der App verantwortlich (siehe [docs/backend.md](https://github.com/teamwain/teamwain/blob/main/docs/backend.md)).
