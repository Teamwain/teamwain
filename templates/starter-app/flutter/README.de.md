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

## Builds für die Stores

Die Workflows `android-release` und `ios-release` in `codemagic.yaml` starten per Tag `v*` oder von Hand; die allererste Android-Version hat einen eigenen Weg (Schritt 6). Android geht als Entwurf in den internen Test, iPhone in TestFlight; nichts wird zur Store-Prüfung gesendet. Das Rezept wurde noch nicht mit echten Konten erprobt, mach den ersten Build deshalb früh, ruhig mit einer fast leeren App.

1. Erzeuge die Plattformordner mit deinem eigenen Paketnamen (`flutter create --platforms=android,ios --org <deine.domain> .`), stelle dann `pubspec.lock` wieder her und lösche `test/widget_test.dart`, falls sie geändert wurden oder neu sind. Committe `android/` und `ios/`.
2. **Ersetze** in `android/app/build.gradle.kts`, innerhalb von `android { }`, **den ganzen generierten Block `buildTypes { … }`** hierdurch (er signiert mit dem Schlüssel `debug`; bleibt er stehen, stoppt der Build):

```kotlin
signingConfigs {
    create("release") {
        System.getenv("CM_KEYSTORE_PATH")?.let { storeFile = file(it) }
        storePassword = System.getenv("CM_KEYSTORE_PASSWORD")
        keyAlias = System.getenv("CM_KEY_ALIAS")
        keyPassword = System.getenv("CM_KEY_PASSWORD")
    }
}
buildTypes { release { signingConfig = signingConfigs.getByName("release") } }
```

3. Die App hat zwei Paketnamen, und sie unterscheiden sich meist: Aus `meine_app` macht Flutter auf Android `com.x.meine_app`, auf dem iPhone `com.x.meineApp`. Den für Android liest du in `android/app/build.gradle.kts` (`applicationId`), den für das iPhone in `ios/Runner.xcodeproj/project.pbxproj` (`PRODUCT_BUNDLE_IDENTIFIER`, die Zeile ohne `RunnerTests`). Lege die App in Google Play an und gib einem Dienstkonto Zugriff darauf. Registriere bei Apple den iPhone-Namen als App ID (Apple Developer → Identifiers), lege damit die App in App Store Connect an und erstelle dort einen API-Schlüssel.
4. Speichere in Codemagic (die Werte bleiben dort, nie im Repository):
   - **Den Android-Signaturschlüssel (Keystore).** Erstelle ihn einmal, außerhalb des Projektordners: `keytool -genkey -v -keystore upload-keystore.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload` ([Anleitung von Flutter](https://docs.flutter.dev/deployment/android#create-an-upload-keystore)). Sichere die Datei und ihre Passwörter außerhalb des Repositorys: Ohne sie kannst du keine weitere Version hochladen, höchstens nach einem Zurücksetzen des Schlüssels bei Google.
   - **Die Gruppe `google_play`** mit dem Geheimnis `GOOGLE_PLAY_SERVICE_ACCOUNT_CREDENTIALS`.
   - **Die App-Store-Connect-Integration** mit dem API-Schlüssel aus Schritt 3.
   - **Die Signatur für das iPhone** (Code signing identities); die Integration allein ersetzt sie nicht. Zuerst ein Distributionszertifikat (Apple Distribution): in Codemagic erzeugen oder ein eigenes hochladen. Erstelle dann in Apple Developer → Profiles ein Profil vom Typ App Store für den iPhone-Paketnamen mit diesem Zertifikat und rufe es in Codemagic ab oder lade es hoch ([Anleitung von Codemagic](https://docs.codemagic.io/yaml-code-signing/signing-ios/)).
5. Ersetze jedes `SET-...` in `codemagic.yaml` durch einen Namen aus Schritt 4, einen Paketnamen aus Schritt 3 (`SET-ANDROID-PACKAGE` für Android, `SET-IOS-BUNDLE-ID` für das iPhone) oder die Nummer der App bei Apple und committe die Änderung.
6. Die erste Android-Version: Starte `android-first` in Codemagic von Hand, lade die `.aab`-Datei herunter und lade sie in der Play Console selbst in den internen Test hoch. Bis dahin kennt Google Play die App über die API nicht und `android-release` stoppt. Beim iPhone entfällt dieser Schritt.
7. Jede weitere Version: Setze einen Tag `v*`.

Der Build stoppt, wenn eine Datei fehlt, die Firebase-Einstellungen nicht passen, ein Store nicht lesbar ist oder kein Test lief. Um die fertige App vor dem Upload zu erproben, fülle `TRIAL_COMMAND` aus; besteht sie die Probe nicht, wird die gebaute Datei gelöscht. Ein Projekt mit Flavors (`google-services.json` nur in `src/<flavor>/`) stoppt die Prüfung, passe sie an.

## Gut zu wissen

- Die Ordner `android/` und `web/` sind in diesem Starter nicht enthalten: Die Workflows erzeugen sie vor dem Build mit `flutter create` (sie sind generiert, nicht von Hand geschrieben). Willst du selbst auf dem Handy arbeiten, führe einmal `flutter create --platforms=android,web .` aus und committe das Ergebnis.
- iPhone und iPad: `codemagic.yaml` baut eine App für den iPhone-Simulator ohne Mac (Workflow `ios-simulator`, kostenloser Tarif von Codemagic). Signierte Builds für beide Stores: siehe „Builds für die Stores“ oben.
- Die Liste lebt nur im Speicher: Nach einem Neustart ist sie leer. Speichern braucht ein Paket — füge es mit `flutter pub add <name>:<version>` hinzu und halte die Version exakt.
- Die Veröffentlichung in Google Play braucht ein Entwicklerkonto, einen Signaturschlüssel und einen Menschen, der auf „Senden“ klickt. Die Fabrik zahlt nie für dich, eröffnet keine Konten und verwahrt den Schlüssel nicht.
