# __APP_NAME__

Eine kleine mobile App mit Flutter (Dart). Ein Code für Android und das Web; zum Ausprobieren brauchst du weder Android Studio noch ein Konto.

- `lib/core/` — die Logik (ohne Flutter); sie hat einfache Tests: `flutter test`
- `lib/ui/` — was du siehst (Bildschirm und Texte in en + cs + de)
- `pubspec.yaml` — Name und genaue Versionen der Pakete (den Rest hält `pubspec.lock`)
- `node scripts/check-starter.mjs` — prüft das Projekt ohne Installation (feste Versionen, Logik ohne UI, kein Geheimnis im Repository)

## Ausprobieren

**Im Browser deines Handys (von GitHub):**
1. Öffne einen Pull Request, der `pubspec.yaml` oder `lib/**` ändert (oder GitHub → **Actions** → **App · Preview** → **Run workflow**).
2. Öffne den fertigen Lauf → **Artifacts** → `web-preview` → herunterladen und entpacken.
3. Stelle den Ordner bereit (darin `python3 -m http.server`) und öffne die Adresse im Browser. Die Dateien müssen ausgeliefert werden, `index.html` von der Festplatte zu öffnen geht nicht.

**Eine Android-Datei (APK) von GitHub:** GitHub → **Actions** → **App · Build** → **Run workflow** → das Artefakt `apk-debug`. Es ist ein Debug-Build zum Ausprobieren, nicht für einen Store.

**Auf deinem Computer:** Flutter SDK installieren, dann `flutter pub get`, `flutter test` und `flutter run -d chrome`.

## Gut zu wissen

- Die Ordner `android/` und `web/` sind in diesem Starter nicht enthalten: Die Workflows erzeugen sie vor dem Build mit `flutter create` (sie sind generiert, nicht von Hand geschrieben). Willst du selbst auf dem Handy arbeiten, führe einmal `flutter create --platforms=android,web .` aus und committe das Ergebnis.
- iPhone und iPad: `codemagic.yaml` baut eine App für den iPhone-Simulator ohne Mac (Workflow `ios-simulator`, kostenloser Tarif von Codemagic). Ein signierter Build für den App Store ist in der Datei abgeschaltet; siehe `docs/flutter.md`.
- Die Liste lebt nur im Speicher: Nach einem Neustart ist sie leer. Speichern braucht ein Paket — füge es mit `flutter pub add <name>:<version>` hinzu und halte die Version exakt.
- Die Veröffentlichung in Google Play braucht ein Entwicklerkonto, einen Signaturschlüssel und einen Menschen, der auf „Senden“ klickt. Die Fabrik zahlt nie für dich, eröffnet keine Konten und verwahrt den Schlüssel nicht.
