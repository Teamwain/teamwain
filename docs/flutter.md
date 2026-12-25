# Flutter: iPhone build without a Mac / iPhone build bez Macu / iPhone-Build ohne Mac

Languages: [English](#english) · [Čeština](#cestina) · [Deutsch](#deutsch)

Verified against the official Codemagic docs on / ověřeno v oficiální dokumentaci Codemagic / geprüft in der offiziellen Codemagic-Doku: 2026-12-15 ([adding apps](https://docs.codemagic.io/getting-started/adding-apps/), [iOS simulator builds](https://docs.codemagic.io/yaml-code-signing/ios-simulator-builds/), [pricing](https://docs.codemagic.io/billing/pricing/)).

<a id="english"></a>
## English

The Flutter starter carries `codemagic.yaml` with the workflow `ios-simulator`: it runs the tests and builds an iPhone-simulator app (`flutter build ios --simulator --no-codesign`, Flutter 3.50.3 like `app-build.yml`). It needs no Apple account and no signing. The artifact is the `.app` folder in `build/ios/iphonesimulator/`: it runs only in the simulator on a Mac, not on a real iPhone and not in the App Store. The workflows `android-release` and `ios-release` start only by a tag `v*` or by hand and need the accounts below. First run (nothing is built on a plain push): the APK comes from GitHub → **Actions** → **App · Build** → **Run workflow** (or a tag `v*`) → the run → **Artifacts** → `apk-debug` (a debug build for trying, kept 14 days); the web preview from a pull request that changes `pubspec.yaml` or `lib/**` (or **App · Preview** → **Run workflow**) → **Artifacts** → `web-preview` (download, unzip, serve with `python3 -m http.server`). iPhone only through Codemagic, below; `teamwain doctor` checks `pubspec.yaml`, `pubspec.lock`, `design/tokens.json` and `codemagic.yaml`.

### Connect the repository in Codemagic
1. Sign up at https://codemagic.io with your GitHub account.
2. **Add application** → Git provider **GitHub** → **Install GitHub App** (choose the repository) → pick the repository → **Finish: Add application**.
3. Codemagic reads `codemagic.yaml` from the repository root. Note the application id (in the address of the app page) and the workflow id of `ios-simulator`.
4. Create an API token in your Codemagic user settings. Save it as a secret in a repository **environment**, never in a file.

### Free tier
The free Individual plan has 500 build minutes per month on macOS M2, no collaborators, build history 30 days (checked 2026-12-15; prices and limits change, verify at https://codemagic.io/pricing before you rely on it). Minutes beyond that are paid and only after you turn billing on.

### Start a build from the factory
Set `adapters.build` to `codemagic` and fill `adapterOptions.build-codemagic` (`appId`, `workflows`: `{"ios-simulator": "<workflow id>"}`); see [`adaptery.md`](adaptery.md) and [`codemagic.md`](codemagic.md). Then:
`teamwain build start --workflow ios-simulator --ref main` and `teamwain build status --id <id>`.

### Release builds (Google Play, TestFlight)
Need an Apple Developer and a Google Play account that a person opens and pays. Fill in the `SET-...` values in `codemagic.yaml` and save the keys **in Codemagic** (they stay there): steps in the README of the starter, part “Release builds”. The first Android version is built by hand with `android-first` and uploaded by a person; a tag `v*` then uploads Android as a draft into the internal test and iPhone into TestFlight; nothing goes to a store review. The recipe follows the documentation and the source of the store tools, **no build with real accounts has run yet**. The factory never pays, opens accounts or holds keys. Checklist: [`obchody.md`](obchody.md).

<a id="cestina"></a>
## Čeština

Starter Flutteru nese `codemagic.yaml` s workflow `ios-simulator`: spustí testy a sestaví appku pro simulátor iPhonu (`flutter build ios --simulator --no-codesign`, Flutter 3.50.3 jako `app-build.yml`). Nepotřebuje účet Apple ani podpis. Výstupem je složka `.app` v `build/ios/iphonesimulator/`: běží jen v simulátoru na Macu, ne na skutečném iPhonu ani v App Storu. Workflowy `android-release` a `ios-release` spouští jen značka `v*` nebo člověk a potřebují účty popsané níže. První spuštění (obyčejný push nic nesestaví): APK je v GitHubu → **Actions** → **App · Build** → **Run workflow** (nebo tag `v*`) → běh → **Artifacts** → `apk-debug` (ladicí build na zkoušení, drží se 14 dní); webový náhled z pull requestu, který mění `pubspec.yaml` nebo `lib/**` (nebo **App · Preview** → **Run workflow**) → **Artifacts** → `web-preview` (stáhnout, rozbalit, zpřístupnit přes `python3 -m http.server`). iPhone jen přes Codemagic, níže; `teamwain doctor` kontroluje `pubspec.yaml`, `pubspec.lock`, `design/tokens.json` a `codemagic.yaml`.

### Připojení repozitáře v Codemagic
1. Zaregistruj se na https://codemagic.io účtem GitHub.
2. **Add application** → poskytovatel **GitHub** → **Install GitHub App** (vyber repozitář) → vyber repozitář → **Finish: Add application**.
3. Codemagic čte `codemagic.yaml` z kořene repozitáře. Poznamenej si id aplikace (je v adrese stránky appky) a id workflow `ios-simulator`.
4. V nastavení uživatele v Codemagic vytvoř API token. Ulož ho jako secret do **prostředí** repozitáře, nikdy do souboru.

### Volný tarif
Volný plán Individual má 500 minut buildu měsíčně na macOS M2, bez spolupracovníků, historie buildů 30 dní (ověřeno 15. 12. 2026; ceny a limity se mění, před spoléháním si ověř na https://codemagic.io/pricing). Další minuty jsou placené a jen po zapnutí fakturace.

### Spuštění buildu z Teamwain
Nastav `adapters.build` na `codemagic` a vyplň `adapterOptions.build-codemagic` (`appId`, `workflows`: `{"ios-simulator": "<id workflow>"}`); viz [`adaptery.md`](adaptery.md) a [`codemagic.md`](codemagic.md). Pak:
`teamwain build start --workflow ios-simulator --ref main` a `teamwain build status --id <id>`.

### Build pro obchody (Google Play, TestFlight)
Potřebuje účet Apple Developer a účet Google Play, které otevře a zaplatí člověk. V `codemagic.yaml` vyplň hodnoty `SET-...` a klíče ulož **v Codemagicu** (zůstanou tam): postup je v README starteru, část „Build pro obchody“. První verzi pro Android sestaví ručně spuštěný `android-first` a nahraje ji člověk; značka `v*` pak nahrává Android jako koncept do interního testu a iPhone do TestFlightu; ke kontrole do obchodu nejde nic. Recept vychází z dokumentace a ze zdrojového kódu nástrojů pro obchody, **build se skutečnými účty zatím neproběhl**. Teamwain nikdy neplatí, neotevírá účty ani nedrží klíče. Checklist: [`obchody.md`](obchody.md).

<a id="deutsch"></a>
## Deutsch

Der Flutter-Starter enthält `codemagic.yaml` mit dem Workflow `ios-simulator`: Er führt die Tests aus und baut eine App für den iPhone-Simulator (`flutter build ios --simulator --no-codesign`, Flutter 3.50.3 wie `app-build.yml`). Kein Apple-Konto und keine Signatur nötig. Ergebnis ist der Ordner `.app` in `build/ios/iphonesimulator/`: Er läuft nur im Simulator auf einem Mac, nicht auf einem echten iPhone und nicht im App Store. Die Workflows `android-release` und `ios-release` starten nur per Tag `v*` oder von Hand und brauchen die Konten weiter unten. Erster Start (ein normaler Push baut nichts): die APK kommt aus GitHub → **Actions** → **App · Build** → **Run workflow** (oder Tag `v*`) → Lauf → **Artifacts** → `apk-debug` (Debug-Build zum Ausprobieren, 14 Tage aufbewahrt); die Web-Vorschau aus einem Pull Request, der `pubspec.yaml` oder `lib/**` ändert (oder **App · Preview** → **Run workflow**) → **Artifacts** → `web-preview` (herunterladen, entpacken, mit `python3 -m http.server` ausliefern). iPhone nur über Codemagic, unten; `teamwain doctor` prüft `pubspec.yaml`, `pubspec.lock`, `design/tokens.json` und `codemagic.yaml`.

### Repository in Codemagic verbinden
1. Auf https://codemagic.io mit dem GitHub-Konto registrieren.
2. **Add application** → Anbieter **GitHub** → **Install GitHub App** (Repository wählen) → Repository auswählen → **Finish: Add application**.
3. Codemagic liest `codemagic.yaml` aus dem Repository-Stamm. Notiere die App-ID (in der Adresse der App-Seite) und die Workflow-ID von `ios-simulator`.
4. In den Codemagic-Benutzereinstellungen ein API-Token erstellen. Als Secret in einer **Umgebung** des Repositorys speichern, nie in einer Datei.

### Kostenloser Tarif
Der kostenlose Plan Individual hat 500 Build-Minuten pro Monat auf macOS M2, keine Mitarbeiter, Build-Verlauf 30 Tage (geprüft am 15.12.2026; Preise und Limits ändern sich, vorher auf https://codemagic.io/pricing prüfen). Weitere Minuten kosten Geld und nur nach Aktivierung der Abrechnung.

### Build aus der Fabrik starten
`adapters.build` auf `codemagic` setzen und `adapterOptions.build-codemagic` füllen (`appId`, `workflows`: `{"ios-simulator": "<Workflow-ID>"}`); siehe [`adaptery.md`](adaptery.md) und [`codemagic.md`](codemagic.md). Dann:
`teamwain build start --workflow ios-simulator --ref main` und `teamwain build status --id <id>`.

### Builds für die Stores (Google Play, TestFlight)
Brauchen ein Apple-Developer- und ein Google-Play-Konto, die ein Mensch eröffnet und bezahlt. In `codemagic.yaml` die Werte `SET-...` ausfüllen und die Schlüssel **in Codemagic** speichern (sie bleiben dort): Schritte in der README des Starters, Teil „Builds für die Stores“. Die erste Android-Version baut der von Hand gestartete `android-first`, ein Mensch lädt sie hoch; ein Tag `v*` lädt danach Android als Entwurf in den internen Test und iPhone in TestFlight; nichts geht in eine Store-Prüfung. Das Rezept folgt der Dokumentation und dem Quellcode der Store-Werkzeuge, **ein Build mit echten Konten ist noch nicht gelaufen**. Die Fabrik zahlt nie, eröffnet keine Konten und hält keine Schlüssel. Checkliste: [`obchody.md`](obchody.md).
