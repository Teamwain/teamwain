# __APP_NAME__

Eine kleine mobile App mit Expo (React Native + TypeScript). Sie läuft auf iPhone, iPad, Android und im Browser; zum Ausprobieren brauchen Sie keinen Mac, kein Xcode, kein Android Studio und kein Konto.

- `src/core/` — die Logik (ohne React und React Native), mit einfachen Tests: `npm test`
- `src/ui/` — was Sie sehen (Bildschirm und Texte in en + cs + de)
- `app.json` — Name und Einstellungen der App (ändern Sie zuerst `name` und `slug`)
- `node scripts/check-starter.mjs` — prüft das Projekt ohne Installation (feste Versionen, Logik ohne UI, kein Geheimnis im Repository)

## Stufe 1: Vorschau, kostenlos, ohne Konto

**Im Browser des Handys (von GitHub):**
1. Öffnen Sie einen Pull Request, der `app.json` oder `src/**` ändert (oder GitHub → **Actions** → **App · Preview** → **Run workflow**).
2. Öffnen Sie den fertigen Lauf → **Artifacts** → `web-preview` → herunterladen und entpacken.
3. Stellen Sie den Ordner bereit (`npx serve entpackter-ordner`) und öffnen Sie die Adresse im Browser. Die Dateien müssen ausgeliefert werden; `index.html` direkt von der Festplatte zu öffnen funktioniert nicht. Ein Link, der sich im Pull Request von selbst öffnet, kommt später.

**Auf dem Computer, dann auf dem Handy:**
1. `npm ci` und `npm run web` — die App öffnet sich im Browser.
2. Fürs Handy: **Expo Go** aus dem Store installieren, `npm start` ausführen und den QR-Code scannen (Android: in Expo Go; iPhone: mit der Kamera). Handy und Computer müssen im selben WLAN sein.

Expo Go ist ein Werkzeug für Entwickler, kein Weg zu anderen Menschen, und es zeigt nicht alles, was eine echte App kann (Benachrichtigungen, Anmeldung über einen anderen Dienst, Karten).

## Stufen 2 und 3 (nicht Teil dieses Starters)

Eine App, die Sie an Freunde schicken, braucht ein Expo-Konto; Sie verbinden es ohne Schlüssel mit GitHub, und noch startet kein Build von selbst. Ein Zugriffstoken ist nur für Fortgeschrittene, die in der Kommandozeile bauen. Die Veröffentlichung im App Store oder bei Google Play braucht Entwicklerkonten, Gebühren und einen Menschen, der auf „Senden“ klickt. Die Fabrik bezahlt nie für Sie und legt keine Konten an. Was jeder Schritt braucht, was er kostet und was bei einem Menschen bleibt: `docs/rozhodnuti/2026-12-13-mobilni-appky.md` im Repository Teamwain.

Schritt-für-Schritt-Anleitung (Konto, Verbindung mit GitHub, für Fortgeschrittene Token und `teamwain setup`): `docs/expo.md` im Repository Teamwain.

## Gut zu wissen

- Die Liste lebt nur im Speicher: nach einem Neustart ist sie leer. Speichern braucht eine Bibliothek (zum Beispiel AsyncStorage) — fügen Sie sie mit `npx expo install <name>` hinzu und lassen Sie die Version fest.
- Die Versionen in `package.json` sind absichtlich exakt (ohne `^`): zwei Installationen ergeben dieselbe App. Nach einem Wechsel der Expo-Version gleichen Sie sie mit `npx expo install --fix` an.
- Fehler: Ein unbehandelter Fehler zeigt eine Meldung mit der Schaltfläche **Fehler melden** (vorausgefülltes GitHub-Issue, die App sendet selbst nichts). `REPORT_REPO` in `src/ui/config.ts` setzen
- Zahlungen: setzen Sie `PAYMENT_LINK` in `src/ui/config.ts` auf einen Stripe Payment Link, dann erscheint ein **Bezahlen**-Knopf (ohne Server und geheimen Schlüssel; siehe [docs/platby.md](https://github.com/teamwain/teamwain/blob/main/docs/platby.md#deutsch)).
