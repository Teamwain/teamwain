# __APP_NAME__

Malá mobilní appka ve Flutteru (Dart). Jeden kód pro Android i web; k vyzkoušení nepotřebujete Android Studio ani žádný účet.

- `lib/core/` — logika (bez Flutteru); má obyčejné testy: `flutter test`
- `lib/ui/` — to, co vidíte (obrazovka a texty v en + cs + de)
- `pubspec.yaml` — jméno a přesné verze balíčků (zbytek drží `pubspec.lock`)
- `node scripts/check-starter.mjs` — zkontroluje projekt bez instalace (zapnuté verze, logika bez UI, žádné tajemství v repu)

## Vyzkoušení

**V prohlížeči telefonu (z GitHubu):**
1. Otevřete pull request, který mění `pubspec.yaml` nebo `lib/**` (nebo GitHub → **Actions** → **App · Preview** → **Run workflow**).
2. Otevřete dokončený běh → **Artifacts** → `web-preview` → stáhněte a rozbalte.
3. Složku zpřístupněte (uvnitř `python3 -m http.server`) a otevřete adresu v prohlížeči. Soubory se musí servírovat, otevření `index.html` z disku nefunguje.

**Android soubor (APK) z GitHubu:** GitHub → **Actions** → **App · Build** → **Run workflow** → artefakt `apk-debug`. Je to ladicí build na zkoušku, ne pro obchod.

**Na počítači:** nainstalujte Flutter SDK, pak `flutter pub get`, `flutter test` a `flutter run -d chrome`.

## Build pro obchody

Workflowy `android-release` a `ios-release` v `codemagic.yaml` spouští značka `v*` nebo člověk; úplně první verze pro Android má vlastní cestu (krok 6). Android jde do interního testu jako koncept, iPhone do TestFlightu; ke kontrole do obchodu se neposílá nic. Recept zatím neprošel buildem se skutečnými účty, proto první build udělejte brzy, klidně se skoro prázdnou appkou.

1. Vytvořte složky platforem s vlastním názvem balíčku (`flutter create --platforms=android,ios --org <tvoje.domena> .`), pak vraťte původní `pubspec.lock` a smažte `test/widget_test.dart`, pokud se změnily nebo přibyly. Složky `android/` a `ios/` commitněte.
2. V `android/app/build.gradle.kts` uvnitř `android { }` **nahraďte celý vygenerovaný blok `buildTypes { … }`** tímto (podepisuje zkušebním klíčem `debug`; kdyby zůstal, build se zastaví):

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

3. Appka má dva názvy balíčku a obvykle se liší: z `moje_appka` udělá Flutter na Androidu `com.x.moje_appka`, na iPhonu `com.x.mojeAppka`. Pro Android ho přečtěte v `android/app/build.gradle.kts` (`applicationId`), pro iPhone v `ios/Runner.xcodeproj/project.pbxproj` (`PRODUCT_BUNDLE_IDENTIFIER`, řádek bez `RunnerTests`). V Google Play založte appku a dejte k ní přístup servisnímu účtu. U Applu zaregistrujte název pro iPhone jako App ID (Apple Developer → Identifiers), založte s ním appku v App Store Connect a vytvořte tam klíč API.
4. V Codemagicu uložte (hodnoty zůstanou tam, nikdy ne v repozitáři):
   - **Podpisový klíč pro Android (keystore).** Vytvořte ho jednou, mimo složku projektu: `keytool -genkey -v -keystore upload-keystore.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload` ([návod Flutteru](https://docs.flutter.dev/deployment/android#create-an-upload-keystore)). Soubor i hesla zálohujte mimo repozitář: bez nich další verzi nenahrajete, leda po obnově klíče u Googlu.
   - **Skupinu `google_play`** s tajemstvím `GOOGLE_PLAY_SERVICE_ACCOUNT_CREDENTIALS`.
   - **Integraci App Store Connect** s klíčem API z kroku 3.
   - **Podpis pro iPhone** (Code signing identities); integrace sama ho nenahradí. Nejdřív distribuční certifikát (Apple Distribution): vygenerujte ho v Codemagicu nebo nahrajte vlastní. Pak v Apple Developer → Profiles vytvořte profil typu App Store pro název balíčku pro iPhone s tímto certifikátem a v Codemagicu ho načtěte nebo nahrajte ([návod Codemagicu](https://docs.codemagic.io/yaml-code-signing/signing-ios/)).
5. Každé `SET-...` v `codemagic.yaml` nahraďte jménem z kroku 4, názvem balíčku z kroku 3 (`SET-ANDROID-PACKAGE` pro Android, `SET-IOS-BUNDLE-ID` pro iPhone) nebo číslem appky u Applu a změnu commitněte.
6. První verze pro Android: v Codemagicu ručně spusťte `android-first`, stáhněte soubor `.aab` a v Play Console ho sami nahrajte do interního testu. Do té doby Google Play appku přes API nezná a `android-release` se zastaví. iPhone tento krok nemá.
7. Každá další verze: dejte značku `v*`.

Build se zastaví, když chybí soubor, nesedí nastavení Firebase, obchod nejde přečíst nebo neproběhl žádný test. Chcete-li hotovou appku před nahráním vyzkoušet, vyplňte `TRIAL_COMMAND`; když zkouška neprojde, sestavený soubor se smaže. Projekt s flavors (`google-services.json` jen v `src/<flavor>/`) kontrola zastaví, upravte si ji.

## Dobré vědět

- Složky `android/` a `web/` v tomto starteru nejsou: workflow je před buildem vytvoří příkazem `flutter create` (jsou generované, nepíšou se ručně). Chcete-li pracovat na telefonu sami, jednou spusťte `flutter create --platforms=android,web .` a výsledek commitněte.
- iPhone a iPad: `codemagic.yaml` sestaví appku pro simulátor iPhonu bez Macu (workflow `ios-simulator`, volný tarif Codemagic). Podepsané buildy pro oba obchody: viz „Build pro obchody“ výše.
- Seznam žije jen v paměti: po restartu je prázdný. Ukládání chce balíček — přidejte ho příkazem `flutter pub add <jméno>:<verze>` a držte verzi přesnou.
- Vydání do Google Play chce vývojářský účet, podpisový klíč a člověka, který klikne na „odeslat“. Teamwain za vás neplatí, nezakládá účty a klíč nedrží.
