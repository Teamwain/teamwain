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

## Good to know

- The folders `android/` and `web/` are not in this starter: the workflows create them with `flutter create` before they build (they are generated, not written by hand). To work on a phone yourself run `flutter create --platforms=android,web .` once and commit the result.
- iPhone and iPad: `codemagic.yaml` builds an iPhone-simulator app without a Mac (workflow `ios-simulator`, free tier of Codemagic). A signed build for the App Store is switched off in the file; see `docs/flutter.md`.
- The list lives in memory only: it is empty after a restart. Saving needs a package — add it with `flutter pub add <name>:<version>` and keep the version exact.
- Releasing to Google Play needs a developer account, a signing key and a human who clicks "send". The factory never pays, opens accounts or holds the key for you.
