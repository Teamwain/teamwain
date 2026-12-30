# __APP_NAME__

A small native iPhone / iPad app (Swift + SwiftUI). **Phase 2 of the factory:** the advisor recommends Expo first; choose this profile only if you need something native and you have a Mac.

- `Sources/StarterCore/` — the logic (no SwiftUI import); plain unit tests in `Tests/`
- `App/` — what you see (SwiftUI) and the texts `Localizable.xcstrings` (en + cs + de)
- `node scripts/check-starter.mjs` — checks the project without a Mac (logic free of UI, texts in en + cs + de, no signing material in the repository)

## Honest limits

- A cloud session has no macOS: it cannot compile or run Swift. The code is checked only by the CI job `ios` (macOS) or by Xcode on your Mac.
- No signing, no certificates, no secret is in this repository and the factory never adds them. Signing is a person's step in Xcode / Xcode Cloud.

## 1. Test the logic (CI, no Apple account)

GitHub → **Actions** → **App · Build** → **Run workflow** (or push a tag `v0.1.0`). The job `ios` runs `swift test` on a macOS runner and, once step 2 is done, builds and tests the Xcode project for the simulator **without signing**.

Cost: a public repository is free. A **private** repository pays about 0.062 USD per macOS minute (15 minutes ≈ 0.93 USD), so the job never runs on a push, only by hand or on a tag. For a private repository prefer Xcode Cloud (below).

## 2. Create the Xcode project (once, on your Mac)

1. Xcode → **File → New → Project → iOS → App**, name it like the folder, interface **SwiftUI**, save it into this folder (the `.xcodeproj` lands next to `Package.swift`).
2. Delete the generated `ContentView.swift` / `*App.swift`, drag the files of `App/` into the target (copy: off).
3. **File → Add Package Dependencies → Add Local…** → this folder → add `StarterCore` to the app target.
4. Run it in the Simulator (⌘R). Commit the `.xcodeproj`; do **not** put a team into the project file by hand (the check refuses it).

## 3. Xcode Cloud (recommended for a private repository)

Needs the Apple Developer Program (99 USD / year); 25 compute hours / month are included (the copy of the terms is in docs/rozhodnuti/2026-12-14-poradce-a-profily.md, 12. 12. 2026).

1. Xcode → **Product → Xcode Cloud → Create Workflow**; grant it access to the GitHub repository.
2. Start condition: **Tag** `v*` (not every push). Action: **Test**, then **Archive** if you want TestFlight.
3. Certificates and profiles are managed by Xcode Cloud itself; nothing goes into the repository or into GitHub secrets.
4. TestFlight, App Store Connect texts, screenshots and the review submission stay manual steps.

## Change before the first install

The bundle identifier (Xcode → target → Signing & Capabilities) is the identity of the app. Set it once, before anyone installs it: a new id is a new app.
