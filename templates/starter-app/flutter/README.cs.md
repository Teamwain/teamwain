# __APP_NAME__

Malá mobilní appka ve Flutteru (Dart). Jeden kód pro Android i web; k vyzkoušení nepotřebuješ Android Studio ani žádný účet.

- `lib/core/` — logika (bez Flutteru); má obyčejné testy: `flutter test`
- `lib/ui/` — to, co vidíš (obrazovka a texty v en + cs + de)
- `pubspec.yaml` — jméno a přesné verze balíčků (zbytek drží `pubspec.lock`)
- `node scripts/check-starter.mjs` — zkontroluje projekt bez instalace (zapnuté verze, logika bez UI, žádné tajemství v repu)

## Vyzkoušení

**V prohlížeči telefonu (z GitHubu):**
1. Otevři pull request, který mění `pubspec.yaml` nebo `lib/**` (nebo GitHub → **Actions** → **App · Preview** → **Run workflow**).
2. Otevři dokončený běh → **Artifacts** → `web-preview` → stáhni a rozbal.
3. Složku zpřístupni (uvnitř `python3 -m http.server`) a otevři adresu v prohlížeči. Soubory se musí servírovat, otevření `index.html` z disku nefunguje.

**Android soubor (APK) z GitHubu:** GitHub → **Actions** → **App · Build** → **Run workflow** → artefakt `apk-debug`. Je to ladicí build na zkoušku, ne pro obchod.

**Na počítači:** nainstaluj Flutter SDK, pak `flutter pub get`, `flutter test` a `flutter run -d chrome`.

## Dobré vědět

- Složky `android/` a `web/` v tomto starteru nejsou: workflow je před buildem vytvoří příkazem `flutter create` (jsou generované, nepíšou se ručně). Chceš-li pracovat na telefonu sám, jednou spusť `flutter create --platforms=android,web .` a výsledek commitni.
- iPhone a iPad: `codemagic.yaml` sestaví appku pro simulátor iPhonu bez Macu (workflow `ios-simulator`, volný tarif Codemagic). Podepsaný build pro App Store je v souboru vypnutý; viz `docs/flutter.md`.
- Seznam žije jen v paměti: po restartu je prázdný. Ukládání chce balíček — přidej ho příkazem `flutter pub add <jméno>:<verze>` a drž verzi přesnou.
- Vydání do Google Play chce vývojářský účet, podpisový klíč a člověka, který klikne na „odeslat“. Teamwain za tebe neplatí, nezakládá účty a klíč nedrží.
