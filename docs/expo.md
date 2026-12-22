# Expo: from a free preview to the stores / Expo: od náhledu zdarma po obchody / Expo: von der Vorschau bis zu den Stores

Languages: [English](#english) · [Čeština](#cestina) · [Deutsch](#deutsch)

<a id="english"></a>
## English

Three levels. Start at level 1; go further only when you need to.

### Level 1: preview, free, no account
Open the app in your browser or in **Expo Go** on your phone. No account, no token, no cost. How: the README of the starter app (`README.en.md`).
`teamwain doctor` says that builds do not work yet when the profile is `expo` and `adapters.build` is not `eas` (a note, not a problem).

### Level 2: your own build (Expo account + token)
For a build you can send to a friend you need a free Expo account and an access token.
1. Sign up: https://expo.dev/signup
2. Create a token: https://expo.dev/settings/access-tokens (source: docs.expo.dev "Programmatic access", checked 2026-12-14).
3. Save it as the secret `EXPO_TOKEN` in a repository **environment** (Settings → Environments), not as a repository secret. Never put it in a file or in the app.
4. Run `teamwain setup` and choose `eas` for the mobile build, or set `adapters.build` to `eas` in `teamwain.config.json`.
5. In `adapterOptions.build-eas` replace the placeholder `projectId` with the ID of your project (the command `npx eas init` prints it; it is not a secret).
6. `teamwain doctor`: a missing `EXPO_TOKEN` is a warning (only the name is shown), a `projectId` that is still a placeholder is an error.

### Level 3: App Store and Google Play
Developer accounts, fees and a person who clicks "send". The factory never pays or opens accounts for you. The checklist: [`docs/obchody.md`](obchody.md) and the issue form **Release to the stores** (`.github/ISSUE_TEMPLATE/store-release.yml`, written by the bootstrap).

<a id="cestina"></a>
## Čeština

Tři úrovně. Začni úrovní 1, dál jdi, až to opravdu potřebuješ.

### Úroveň 1: náhled zdarma, bez účtu
Appku otevři v prohlížeči nebo v **Expo Go** na telefonu. Žádný účet, token ani peníze. Postup: README starteru (`README.cs.md`).
Když je profil `expo` a `adapters.build` není `eas`, `teamwain doctor` jen poznamená, že buildy zatím nefungují (info, ne chyba).

### Úroveň 2: vlastní build (účet Expo + token)
Na build, který pošleš kamarádovi, potřebuješ účet Expo (zdarma) a přístupový token.
1. Registrace: https://expo.dev/signup
2. Token: https://expo.dev/settings/access-tokens (zdroj: docs.expo.dev „Programmatic access“, ověřeno 14. 12. 2026).
3. Ulož ho jako secret `EXPO_TOKEN` do **prostředí** repozitáře (Settings → Environments), ne jako repository secret. Nikdy ne do souboru ani do appky.
4. Spusť `teamwain setup` a u mobilního buildu zvol `eas`, nebo nastav `adapters.build` na `eas` v `teamwain.config.json`.
5. V `adapterOptions.build-eas` nahraď zástupné `projectId` ID svého projektu (vypíše ho `npx eas init`; není to tajemství).
6. `teamwain doctor`: chybějící `EXPO_TOKEN` je varování (jen jméno), `projectId` stále zástupné je chyba.

### Úroveň 3: App Store a Google Play
Vývojářské účty, poplatky a člověk, který klikne na „odeslat“. Teamwain nikdy neplatí ani nezakládá účty za tebe. Checklist: [`docs/obchody.md`](obchody.md) a formulář issue **Release to the stores** (`.github/ISSUE_TEMPLATE/store-release.yml`, zapíše ho bootstrap).

<a id="deutsch"></a>
## Deutsch

Drei Stufen. Beginne mit Stufe 1; geh weiter, wenn du es wirklich brauchst.

### Stufe 1: Vorschau, kostenlos, ohne Konto
Öffne die App im Browser oder in **Expo Go** auf dem Handy. Kein Konto, kein Token, keine Kosten. Anleitung: README der Starter-App (`README.de.md`).
Ist das Profil `expo` und `adapters.build` nicht `eas`, weist `teamwain doctor` nur darauf hin, dass Builds noch nicht funktionieren (Hinweis, kein Fehler).

### Stufe 2: eigener Build (Expo-Konto + Token)
Für einen Build, den du einer Freundin schicken kannst, brauchst du ein kostenloses Expo-Konto und ein Zugriffstoken.
1. Registrieren: https://expo.dev/signup
2. Token erstellen: https://expo.dev/settings/access-tokens (Quelle: docs.expo.dev „Programmatic access“, geprüft am 14.12.2026).
3. Speichere es als Secret `EXPO_TOKEN` in einer **Umgebung** des Repositorys (Settings → Environments), nicht als Repository-Secret. Nie in einer Datei oder in der App.
4. Starte `teamwain setup` und wähle beim mobilen Build `eas`, oder setze `adapters.build` in `teamwain.config.json` auf `eas`.
5. Ersetze in `adapterOptions.build-eas` die Platzhalter-`projectId` durch die ID deines Projekts (`npx eas init` gibt sie aus; sie ist kein Geheimnis).
6. `teamwain doctor`: ein fehlendes `EXPO_TOKEN` ist eine Warnung (nur der Name), eine `projectId`, die noch ein Platzhalter ist, ist ein Fehler.

### Stufe 3: App Store und Google Play
Entwicklerkonten, Gebühren und ein Mensch, der auf „Senden“ klickt. Die Fabrik bezahlt nie und eröffnet nie Konten für dich. Die Checkliste: [`docs/obchody.md`](obchody.md) und das Issue-Formular **Release to the stores** (`.github/ISSUE_TEMPLATE/store-release.yml`, vom Bootstrap geschrieben).
