# __APP_NAME__

Ein kleines Werkzeug in Python: Es liest Zeilen `Name,Betrag` und gibt die Summe pro Name aus. Nutzen Sie es als Grundlage für ein Skript, einen Bot oder eine Daten-Hilfe. Zum Ausprobieren brauchen Sie weder ein Konto noch ein weiteres Paket.

- `src/app/core/` — die Logik (reine Funktionen, ohne Ein- und Ausgabe); sie hat einfache Tests
- `src/app/main.py` — der Teil für die Kommandozeile (liest eine Datei oder die Standardeingabe, gibt aus)
- `src/app/dashboard.py` — das Dashboard (Streamlit): zeigt `out/` des letzten Laufs; die Logik bleibt in `core/`, die Farben kommen aus `design/tokens.json` über `.streamlit/config.toml`
- `tests/` — die Tests: `pytest`
- `requirements.txt` — die Prüfwerkzeuge und Streamlit mit exakten Versionen und Hashes (die Logik selbst nutzt nur die Standardbibliothek von Python)
- `node scripts/check-starter.mjs` — prüft das Projekt ohne Installation (Versionen mit Hashes, Logik ohne Ein- und Ausgabe, kein Geheimnis im Repository)

## Ausprobieren

**Auf Ihrem Computer** (Python 3.12):
1. `python3 -m venv .venv`, aktivieren, dann `pip install --require-hashes --no-deps -r requirements.txt`
2. `ruff check .` und `pytest` (beides muss grün sein)
3. `printf 'tea,2\ncoffee,3\ntea,1\n' | PYTHONPATH=src python3 -m app.main`

**Bei jedem Pull Request:** `npm run check` führt `ruff check` und `pytest` aus (Python 3.12, Werkzeuge aus `requirements.txt`), eine kaputte Änderung kommt also nicht durch.

**Auf GitHub:** GitHub → **Actions** → **App · Build** → **Run workflow**. Der Job führt `ruff check` und `pytest` aus; er baut nichts und lädt nichts hoch.

## Jeden Lauf pro Tag

Der Workflow **App · Schedule** startet `python -m app.main --once` von selbst, einmal am Tag, und von Hand (Actions → App · Schedule → Run workflow). Jeder Lauf schreibt `out/result.txt` und `out/report.md`; GitHub bewahrt den Ordner `out/` 14 Tage als Datei `app-output` des Laufs auf.

- **Zeit:** `app.schedule.cron` in `teamwain.config.json` (UTC, 5 Felder, höchstens alle 5 Minuten; Standard `23 6 * * *`). Danach `teamwain sync` ausführen. Ein Cron, den es nicht gibt, wird mit Begründung abgelehnt.
- **Schlüssel:** GitHub → Settings → Environments → **app-schedule** → Environment secrets: `APP_API_KEY` und `APP_BOT_TOKEN` (nur die, die Sie brauchen). Das Skript bekommt sie als Umgebungsvariablen, GitHub versteckt sie im Log, und ohne sie läuft der Lauf trotzdem: das Skript schreibt in klaren Worten, welcher Schlüssel fehlt. Schreiben Sie nie einen Wert in eine Datei, ein Issue oder nach `out/`.
- **Bericht in ein Issue:** setzen Sie `app.schedule.reportIssue` auf die Nummer eines Issues und führen Sie `teamwain sync` aus. Jeder Lauf fügt dort dann EINEN Kommentar hinzu: den Anfang von `out/report.md`, auf 3000 Zeichen gekürzt.
- **Ein Telegram-Bot** folgt demselben Muster: den Bot legen Sie bei @BotFather an, sein Token speichern Sie als Secret `APP_BOT_TOKEN`, in `main.py` lesen Sie ihn mit `os.environ.get("APP_BOT_TOKEN")` und senden die Nachricht, wenn der Schlüssel existiert. Das Token gehört nie ins Repository. Ein Bot, der dauernd antworten soll, braucht einen Host, der ununterbrochen läuft (siehe unten); dieser Workflow startet nur ein Skript und endet.

## Dashboard

`streamlit run src/app/dashboard.py` (nach der Installation oben) öffnet die Seite auf Ihrem Rechner. Sie zeigt die Summen des letzten geplanten Laufs (`out/result.txt`, `out/report.md`); vor dem ersten Lauf zeigt sie Ihre Eingabedatei oder die Beispieldaten, mit einem Hinweis. `out/` entsteht durch einen Lauf und wird nicht committet; ein gehostetes Dashboard zeigt also die Daten aus dem Repository, bis Sie eine Ergebnisdatei committen.

- **Farben:** ändern Sie sie in `design/tokens.json` und führen Sie `teamwain sync` aus; schreiben Sie nie eine Farbe in `dashboard.py` oder `.streamlit/config.toml`.
- **Im Internet zeigen (optional):** [Streamlit Community Cloud](https://streamlit.io/cloud) hat einen kostenlosen Tarif (prüfen Sie die aktuellen Bedingungen), braucht aber Ihr eigenes Konto, und das erste Deployment ist Ihr Schritt (New app, dieses Repository wählen, Hauptdatei `src/app/dashboard.py`). Die Fabrik legt kein Konto an und zahlt nie. Legen Sie keinen Schlüssel und kein Token ins Repository: Die App-Einstellungen von Streamlit haben einen Platz für Geheimnisse.

## Gut zu wissen

- Eine Version ändern Sie in `requirements.in`, dann führen Sie auf Ihrem Computer `uv pip compile requirements.in --generate-hashes --python-version 3.12 --universal -o requirements.txt` aus und committen beide Dateien. Jede Version bleibt exakt.
- Passwörter und Schlüssel gehören in die Umgebung Ihres Computers oder des Dienstes, auf dem das Programm läuft, nie in eine Datei dieses Repositorys (`.env` ignoriert git; `.env.example` mit leeren Werten darf committet werden).
- Ein Dashboard oder ein Bot braucht einen Host, der dauernd läuft (zum Beispiel Streamlit Community Cloud für ein Dashboard). Das Konto anzulegen und das erste Deployment sind Ihre Schritte; die Fabrik zahlt nie und legt keine Konten für Sie an.
