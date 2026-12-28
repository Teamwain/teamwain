# __APP_NAME__

Malá nativní Android appka (Kotlin + Jetpack Compose). Staví se v cloudu: každý build vyrobí instalovatelné APK.

- `app/src/main/kotlin/app/starter/core/` — logika (bez importu Androidu); má obyčejné unit testy v `app/src/test`
- `app/src/main/kotlin/app/starter/ui/` — co vidíš (Compose)
- `node scripts/check-starter.mjs` — zkontroluje projekt bez nástrojů Androidu (logika bez Androidu, texty en + cs + de, připnutý Gradle, žádný klíč v repu)

## APK do telefonu (bez obchodu, zdarma)

1. GitHub → **Actions** → **App · Build** → **Run workflow** (nebo pošli tag `v0.1.0`).
2. Otevři dokončený běh → **Artifacts** → `apk-debug` → stáhni a rozbal.
3. Pošli `app-debug.apk` do telefonu a otevři ho. Android se jednou zeptá, jestli povolit instalaci z tohoto zdroje.

Debug APK je podepsané ladicím klíčem: pro tebe a rodinu stačí, do obchodu ne.

## Omezená distribuce (zdarma, až 20 zařízení)

Android Developer Console nabízí „limited distribution“ pro osobní účet zdarma (až 20 zařízení; aktuální podmínky jsou v nápovědě Android Developer Console, kopie v docs/rozhodnuti/2026-12-14-poradce-a-profily.md je z 28. 11. 2026). Chce release build podepsaný TVÝM klíčem, takže je to ruční krok:

1. Podpisový klíč vytvoř na svém počítači (`keytool -genkey -v -keystore release.jks -alias release -keyalg RSA -keysize 2048 -validity 10000`) a drž ho MIMO repo (`*.jks` je ignorován).
2. Klíč a hesla patří jen do GitHub **environmentu** se schvalovateli (nikdy do obyčejného secretu repa, nikdy do souboru).
3. Požádej Teamwain o release job, který klíč čte z toho environmentu. Starter ho nemá schválně: build, který podepisuje, chce schválení člověkem.
4. Google Play stojí jednorázově 25 USD; nový osobní účet musí před produkcí projít uzavřeným testováním.

## Změň před první instalací

`applicationId` v `app/build.gradle.kts` (teď `app.starter`) je identita appky. Změň ho jednou, než ji někdo nainstaluje: nové id je nová appka.

## Build na vlastním počítači (volitelné)

Android Studio otevře projekt tak, jak je. Z příkazové řádky: `./gradlew assembleDebug test` (chce JDK 17 a Android SDK; licence SDK odsouhlasíš sám).
