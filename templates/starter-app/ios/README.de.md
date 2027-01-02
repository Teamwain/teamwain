# __APP_NAME__

Eine kleine native iPhone-/iPad-App (Swift + SwiftUI). **Phase 2 der Fabrik:** Der Berater empfiehlt zuerst Expo; wählen Sie dieses Profil nur, wenn Sie etwas Natives brauchen und einen Mac haben.

- `Sources/StarterCore/` — die Logik (kein SwiftUI-Import); einfache Unit-Tests in `Tests/`
- `App/` — was Sie sehen (SwiftUI) und die Texte `Localizable.xcstrings` (en + cs + de)
- `node scripts/check-starter.mjs` — prüft das Projekt ohne Mac (Logik ohne UI, Texte in en + cs + de, kein Signiermaterial im Repository)

## Ehrliche Grenzen

- Eine Cloud-Session hat kein macOS: Sie kann Swift weder übersetzen noch ausführen. Geprüft wird der Code erst vom CI-Job `ios` (macOS) oder von Xcode auf Ihrem Mac.
- Im Repository liegen weder Signierung noch Zertifikate noch Geheimnisse, und die Fabrik fügt sie nie hinzu. Das Signieren ist ein Schritt des Menschen in Xcode / Xcode Cloud.

## 1. Logik testen (CI, ohne Apple-Konto)

GitHub → **Actions** → **App · Build** → **Run workflow** (oder einen Tag `v0.1.0` pushen). Der Job `ios` führt auf einem macOS-Runner `swift test` aus und baut und testet nach Schritt 2 auch das Xcode-Projekt im Simulator **ohne Signierung**.

Kosten: Ein öffentliches Repository ist kostenlos. Ein **privates** zahlt etwa 0,062 USD je macOS-Minute (15 Minuten ≈ 0,93 USD); darum läuft der Job nie bei einem Push, nur von Hand oder bei einem Tag. Für private Repositories ist Xcode Cloud besser (unten).

## 2. Xcode-Projekt anlegen (einmal, auf dem Mac)

1. Xcode → **File → New → Project → iOS → App**, Name wie der Ordner, Oberfläche **SwiftUI**, in diesen Ordner speichern (`.xcodeproj` neben `Package.swift`).
2. Die erzeugten `ContentView.swift` / `*App.swift` löschen, die Dateien aus `App/` in das Target ziehen (Kopieren: aus).
3. **File → Add Package Dependencies → Add Local…** → dieser Ordner → `StarterCore` zum App-Target hinzufügen.
4. Im Simulator starten (⌘R). `.xcodeproj` einchecken; ein Team **nicht** von Hand in die Projektdatei schreiben (die Prüfung lehnt es ab).

## 3. Xcode Cloud (empfohlen für private Repositories)

Braucht das Apple Developer Program (99 USD / Jahr); 25 Compute-Stunden / Monat sind enthalten (Kopie der Bedingungen in docs/rozhodnuti/2026-12-14-poradce-a-profily.md, 12. 12. 2026).

1. Xcode → **Product → Xcode Cloud → Create Workflow**; Zugriff auf das GitHub-Repository erlauben.
2. Start: **Tag** `v*` (nicht jeder Push). Aktion: **Test**, bei Bedarf **Archive** für TestFlight.
3. Zertifikate und Profile verwaltet Xcode Cloud selbst; nichts kommt ins Repository oder in GitHub-Secrets.
4. TestFlight, Texte in App Store Connect, Screenshots und die Einreichung zur Prüfung bleiben manuelle Schritte.

## Vor der ersten Installation ändern

Der Bundle Identifier (Xcode → Target → Signing & Capabilities) ist die Identität der App. Einmal setzen, bevor jemand sie installiert: Eine neue ID ist eine neue App.
