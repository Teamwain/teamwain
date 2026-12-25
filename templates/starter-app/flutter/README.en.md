# __APP_NAME__

A small mobile app made with Flutter (Dart). One code base for Android and the web; you do not need Android Studio or any account to try it.

- `lib/core/` — the logic (no Flutter); it has plain tests: `flutter test`
- `lib/ui/` — what you see (screen and texts in en + cs + de)
- `pubspec.yaml` — name and exact versions of the packages (`pubspec.lock` pins the rest)
- `node scripts/check-starter.mjs` — checks the project without installing anything (pinned versions, logic free of the UI, no secret in the repository)

## Try it

**In the browser of your phone (from GitHub):**
1. Open a pull request that changes `pubspec.yaml` or `lib/**` (or GitHub → **Actions** → **App · Preview** → **Run workflow**).
2. Open the finished run → **Artifacts** → `web-preview` → download and unzip.
3. Serve the folder (`python3 -m http.server` inside it) and open the address in a browser. The files must be served, opening `index.html` from disk does not work.

**An Android file (APK) from GitHub:** GitHub → **Actions** → **App · Build** → **Run workflow** → the artifact `apk-debug`. It is a debug build for trying the app, not for a store.

**On your computer:** install the Flutter SDK, then `flutter pub get`, `flutter test` and `flutter run -d chrome`.

## Release builds

The workflows `android-release` and `ios-release` in `codemagic.yaml` start by a tag `v*` or by hand; the very first Android version has a way of its own (step 6). Android goes to the internal test as a draft, iPhone to TestFlight; nothing is sent to a store review. No build with real accounts has tested this recipe yet, so do the first one early, with an almost empty app.

1. Create the platform folders with your own package name (`flutter create --platforms=android,ios --org <your.domain> .`), then put back `pubspec.lock` and delete `test/widget_test.dart` if they changed or appeared. Commit `android/` and `ios/`.
2. In `android/app/build.gradle.kts`, inside `android { }`, **replace the whole generated block `buildTypes { … }`** with this (it signs with the `debug` key; if it stays, the build stops):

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

3. The app has two package names and they usually differ: from `my_app` Flutter makes `com.x.my_app` on Android and `com.x.myApp` on iPhone. Read the Android one in `android/app/build.gradle.kts` (`applicationId`), the iPhone one in `ios/Runner.xcodeproj/project.pbxproj` (`PRODUCT_BUNDLE_IDENTIFIER`, the line without `RunnerTests`). In Google Play create the app and give a service account access to it. At Apple register the iPhone name as an App ID (Apple Developer → Identifiers), create the app with it in App Store Connect and create an API key there.
4. In Codemagic save (values stay there, never in the repository):
   - **The Android signing key (keystore).** Create it once, outside the project folder: `keytool -genkey -v -keystore upload-keystore.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload` ([Flutter guide](https://docs.flutter.dev/deployment/android#create-an-upload-keystore)). Back up the file and its passwords outside the repository: without them you cannot upload another version, except after a key reset at Google.
   - **The group `google_play`** with the secret `GOOGLE_PLAY_SERVICE_ACCOUNT_CREDENTIALS`.
   - **The App Store Connect integration** with the API key from step 3.
   - **The iPhone signing files** (Code signing identities); the integration alone does not replace them. First a distribution certificate (Apple Distribution): generate it in Codemagic or upload your own. Then in Apple Developer → Profiles create a profile of the type App Store for the iPhone package name with that certificate, and fetch or upload it in Codemagic ([Codemagic guide](https://docs.codemagic.io/yaml-code-signing/signing-ios/)).
5. Replace every `SET-...` in `codemagic.yaml` with a name from step 4, a package name from step 3 (`SET-ANDROID-PACKAGE` for Android, `SET-IOS-BUNDLE-ID` for iPhone) or the number of the app at Apple, and commit the change.
6. The first Android version: start `android-first` in Codemagic by hand, download the `.aab` file and upload it yourself to the internal test in Play Console. Until then Google Play does not know the app through its API and `android-release` stops. iPhone has no such step.
7. Every next version: push a tag `v*`.

The build stops when a file is missing, Firebase settings do not match, a store cannot be read, or no test ran. To try the finished app before the upload, fill in `TRIAL_COMMAND`; when the trial does not pass, the built file is deleted. A project with flavors (`google-services.json` only in `src/<flavor>/`) is stopped by the check, adjust it.

## Good to know

- The folders `android/` and `web/` are not in this starter: the workflows create them with `flutter create` before they build (they are generated, not written by hand). To work on a phone yourself run `flutter create --platforms=android,web .` once and commit the result.
- iPhone and iPad: `codemagic.yaml` builds an iPhone-simulator app without a Mac (workflow `ios-simulator`, free tier of Codemagic). Signed builds for both stores: see "Release builds" above.
- The list lives in memory only: it is empty after a restart. Saving needs a package — add it with `flutter pub add <name>:<version>` and keep the version exact.
- Releasing to Google Play needs a developer account, a signing key and a human who clicks "send". The factory never pays, opens accounts or holds the key for you.
