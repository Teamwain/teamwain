# __APP_NAME__

A small mobile app made with Expo (React Native + TypeScript). It runs on iPhone, iPad, Android and in the browser, and you do not need a Mac, Xcode, Android Studio or any account to try it.

- `src/core/` — the logic (no React, no React Native); it has plain tests: `npm test`
- `src/ui/` — what you see (screen and texts in en + cs + de)
- `app.json` — name and settings of the app (change `name` and `slug` first)
- `node scripts/check-starter.mjs` — checks the project without installing anything (pinned versions, logic free of the UI, no secret in the repository)

## Level 1: preview, free, no account

**In the browser of your phone (from GitHub):**
1. Open a pull request that changes `app.json` or `src/**` (or GitHub → **Actions** → **App · Preview** → **Run workflow**).
2. Open the finished run → **Artifacts** → `web-preview` → download and unzip.
3. Serve the folder (`npx serve unzipped-folder`) and open the address in a browser. The files must be served, opening `index.html` from disk does not work. A link that opens by itself in the pull request comes later.

**On your computer, then on the phone:**
1. `npm ci` and `npm run web` — the app opens in your browser.
2. For the phone: install **Expo Go** from the store, run `npm start`, scan the QR code (Android: inside Expo Go; iPhone: with the camera). The phone and the computer must be on the same Wi-Fi.

Expo Go is a tool for developers, not a way to reach other people, and it does not show everything a real app can do (notifications, sign-in with another service, maps).

## Levels 2 and 3 (not part of this starter)

An app you can send to a friend needs an Expo account; you connect it with GitHub without a key, and no build starts by itself yet. An access token is only for advanced users who build from the command line. Releasing to the App Store or Google Play needs developer accounts, fees and a human who clicks "send". The factory never pays or opens accounts for you. What each step needs, what it costs and what stays with a person: `docs/rozhodnuti/2026-12-13-mobilni-appky.md` in the Teamwain repository.

Step-by-step guide (account, connection with GitHub, advanced: token and `teamwain setup`): `docs/expo.md` in the Teamwain repository.

## Good to know

- The list lives in memory only: it is empty after a restart. Saving needs a library (for example AsyncStorage) — add it with `npx expo install <name>` and keep the version pinned.
- Versions in `package.json` are exact on purpose (no `^`): two installs give the same app. Update them with `npx expo install --fix` after you change the Expo version.
- Errors: an unhandled error shows a message with a **Report the error** button (prefilled GitHub issue, nothing is sent by the app). Set `REPORT_REPO` in `src/ui/config.ts`.
- Payments: set `PAYMENT_LINK` in `src/ui/config.ts` to a Stripe Payment Link to show a **Pay** button (no server, no secret key; see [docs/platby.md](https://github.com/teamwain/teamwain/blob/main/docs/platby.md#english)).
