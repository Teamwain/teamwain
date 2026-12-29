# __APP_NAME__

A small native Android app (Kotlin + Jetpack Compose). It is built in the cloud: every build produces an installable APK.

- `app/src/main/kotlin/app/starter/core/` — the logic (no Android import); it has plain unit tests in `app/src/test`
- `app/src/main/kotlin/app/starter/ui/` — what you see (Compose)
- `node scripts/check-starter.mjs` — checks the project without Android tools (logic free of Android, texts in en + cs + de, pinned Gradle, no key in the repository)

## Get the APK on a phone (no store, no fee)

1. GitHub → **Actions** → **App · Build** → **Run workflow** (or push a tag `v0.1.0`).
2. Open the finished run → **Artifacts** → `apk-debug` → download and unzip.
3. Send `app-debug.apk` to the phone and open it. Android asks once to allow installing from this source.

The debug APK is signed with a debug key: fine for you and your family, not for a store.

## Limited distribution (free, up to 20 devices)

Android Developer Console offers "limited distribution" for a personal account at no cost (up to 20 devices; the current terms are on the Android Developer Console help page, the copy in docs/rozhodnuti/2026-12-14-poradce-a-profily.md is of 28. 11. 2026). It needs a release build signed with YOUR key, so it is a manual step:

1. Create a signing key on your computer (`keytool -genkey -v -keystore release.jks -alias release -keyalg RSA -keysize 2048 -validity 10000`) and keep it OUT of the repository (`*.jks` is ignored).
2. Put the key and its passwords only into a GitHub **environment** with required reviewers (never a plain repository secret, never a file).
3. Ask the factory for a release job that reads the key from that environment. The starter has none on purpose: a build that signs needs a human approval.
4. Google Play itself costs 25 USD once; a new personal account must pass closed testing before production.

## Change before the first install

`applicationId` in `app/build.gradle.kts` (now `app.starter`) is the identity of the app. Change it once, before anyone installs it: a new id is a new app.

## Build on your own computer (optional)

Android Studio opens the project as it is. From a shell: `./gradlew assembleDebug test` (needs JDK 17 and the Android SDK; you accept the SDK licences yourself).
