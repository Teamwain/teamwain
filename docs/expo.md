# Expo: from a free preview to the stores / Expo: od náhledu zdarma po obchody / Expo: von der Vorschau bis zu den Stores

Languages: [English](#english) · [Čeština](#cestina) · [Deutsch](#deutsch)

<a id="english"></a>
## English

Three levels. Start at level 1; go further only when you need to.

### Level 1: preview, free, no account
Open the app in your browser or in **Expo Go** on your phone. No account, no token, no cost. How: the README of the starter app (`README.en.md`).
`teamwain doctor` says that builds do not work yet when the profile is `expo` and `adapters.build` is not `eas` (a note, not a problem).

### Level 2: your own build (Expo account, no key)
**Today no build starts by itself:** the workflow **App · Build** ends red with "No app was built", on purpose. What you can prepare (the Expo pages could not be opened on 2026-12-23, so **check yourself** the exact names of the buttons):
1. Sign up (free): https://expo.dev/signup
2. Connect Expo with GitHub: expo.dev → Settings → Connections → GitHub → Connect → "Install and Authorize". There is no key to copy. Guide: https://docs.expo.dev/tutorial/eas/using-github/. **Check yourself:** connecting the account is probably not enough; the repository is also connected in the settings of the project on expo.dev, and the first build for each platform is started from a computer.
3. Expo then builds by a file in `.eas/workflows/` ([guide](https://docs.expo.dev/eas/workflows/get-started/)). Teamwain does not write this file yet, and creating the Expo project may need one command (`npx eas init`).
4. **Advanced only, with a key:** `teamwain build start` on the command line needs a token (https://expo.dev/settings/access-tokens). Put it into the environment variable `EXPO_TOKEN` on the computer where you run the command, only for that run. A secret on GitHub does not help: the command does not read it. Never put the token in a file or in the app.
5. Advanced: run `teamwain setup` and choose `eas` (or set `adapters.build` to `eas`), then replace the placeholder `projectId` in `adapterOptions.build-eas` with the ID printed by `npx eas init` (not a secret).
6. Advanced: `teamwain doctor` warns when `EXPO_TOKEN` is missing (only the name is shown); a `projectId` that is still a placeholder is an error.

### Level 3: App Store and Google Play
Developer accounts, fees and a person who clicks "send". The factory never pays or opens accounts for you. The checklist: [`docs/obchody.md`](obchody.md) and the issue form **Release to the stores** (`.github/ISSUE_TEMPLATE/store-release.yml`, written by the bootstrap).

<a id="cestina"></a>
## Čeština

Tři úrovně. Začni úrovní 1, dál jdi, až to opravdu potřebuješ.

### Úroveň 1: náhled zdarma, bez účtu
Appku otevři v prohlížeči nebo v **Expo Go** na telefonu. Žádný účet, token ani peníze. Postup: README starteru (`README.cs.md`).
Když je profil `expo` a `adapters.build` není `eas`, `teamwain doctor` jen poznamená, že buildy zatím nefungují (info, ne chyba).

### Úroveň 2: vlastní build (účet Expo, bez klíče)
**Dnes se žádný build sám nespustí:** workflow **App · Build** schválně skončí červeně se zprávou „No app was built“ (appka nevznikla). Co si můžeš připravit (stránky Expo se 23. 12. 2026 nepodařilo otevřít, u přesných názvů tlačítek proto platí **ověř si**):
1. Registrace (zdarma): https://expo.dev/signup
2. Propoj Expo s GitHubem: expo.dev → Settings → Connections → GitHub → Connect → „Install and Authorize“. Žádný klíč se nekopíruje. Návod: https://docs.expo.dev/tutorial/eas/using-github/. **Ověř si:** propojit účet nejspíš nestačí; repozitář se ještě připojuje v nastavení projektu na expo.dev a první build pro každou platformu se spouští z počítače.
3. Expo pak staví podle souboru v `.eas/workflows/` ([návod](https://docs.expo.dev/eas/workflows/get-started/)). Teamwain tento soubor zatím nepíše a založení projektu v Expo může chtít jeden příkaz (`npx eas init`).
4. **Jen pro pokročilé, s klíčem:** `teamwain build start` z příkazové řádky potřebuje token (https://expo.dev/settings/access-tokens). Dej ho do proměnné prostředí `EXPO_TOKEN` na počítači, kde příkaz spouštíš, jen pro ten jeden běh. Secret na GitHubu nepomůže, příkaz ho nečte. Token nikdy nedávej do souboru ani do appky.
5. Pokročilé: spusť `teamwain setup` a zvol `eas` (nebo nastav `adapters.build` na `eas`), pak v `adapterOptions.build-eas` nahraď zástupné `projectId` ID, které vypíše `npx eas init` (není to tajemství).
6. Pokročilé: `teamwain doctor` varuje, když `EXPO_TOKEN` chybí (vypíše jen jméno); `projectId` stále zástupné je chyba.

### Úroveň 3: App Store a Google Play
Vývojářské účty, poplatky a člověk, který klikne na „odeslat“. Teamwain nikdy neplatí ani nezakládá účty za tebe. Checklist: [`docs/obchody.md`](obchody.md) a formulář issue **Release to the stores** (`.github/ISSUE_TEMPLATE/store-release.yml`, zapíše ho bootstrap).

<a id="deutsch"></a>
## Deutsch

Drei Stufen. Beginne mit Stufe 1; geh weiter, wenn du es wirklich brauchst.

### Stufe 1: Vorschau, kostenlos, ohne Konto
Öffne die App im Browser oder in **Expo Go** auf dem Handy. Kein Konto, kein Token, keine Kosten. Anleitung: README der Starter-App (`README.de.md`).
Ist das Profil `expo` und `adapters.build` nicht `eas`, weist `teamwain doctor` nur darauf hin, dass Builds noch nicht funktionieren (Hinweis, kein Fehler).

### Stufe 2: eigener Build (Expo-Konto, ohne Schlüssel)
**Heute startet kein Build von selbst:** Der Workflow **App · Build** endet absichtlich rot mit „No app was built“ (es ist keine App entstanden). Was du vorbereiten kannst (die Expo-Seiten ließen sich am 23.12.2026 nicht öffnen; die genauen Namen der Knöpfe daher **selbst prüfen**):
1. Registrieren (kostenlos): https://expo.dev/signup
2. Expo mit GitHub verbinden: expo.dev → Settings → Connections → GitHub → Connect → „Install and Authorize“. Es gibt keinen Schlüssel zu kopieren. Anleitung: https://docs.expo.dev/tutorial/eas/using-github/. **Selbst prüfen:** Das Konto zu verbinden reicht wahrscheinlich nicht; das Repository wird zusätzlich in den Einstellungen des Projekts auf expo.dev verbunden, und der erste Build jeder Plattform wird vom Computer aus gestartet.
3. Expo baut dann nach einer Datei in `.eas/workflows/` ([Anleitung](https://docs.expo.dev/eas/workflows/get-started/)). Teamwain schreibt diese Datei noch nicht, und das Anlegen des Expo-Projekts kann einen Befehl brauchen (`npx eas init`).
4. **Nur für Fortgeschrittene, mit Schlüssel:** `teamwain build start` in der Kommandozeile braucht ein Token (https://expo.dev/settings/access-tokens). Setze es als Umgebungsvariable `EXPO_TOKEN` auf dem Computer, auf dem du den Befehl ausführst, nur für diesen Lauf. Ein Secret auf GitHub hilft nicht, der Befehl liest es nicht. Lege das Token nie in einer Datei oder in der App ab.
5. Fortgeschritten: Starte `teamwain setup` und wähle `eas` (oder setze `adapters.build` auf `eas`), dann ersetze in `adapterOptions.build-eas` die Platzhalter-`projectId` durch die ID, die `npx eas init` ausgibt (kein Geheimnis).
6. Fortgeschritten: `teamwain doctor` warnt, wenn `EXPO_TOKEN` fehlt (nur der Name); eine `projectId`, die noch ein Platzhalter ist, ist ein Fehler.

### Stufe 3: App Store und Google Play
Entwicklerkonten, Gebühren und ein Mensch, der auf „Senden“ klickt. Die Fabrik bezahlt nie und eröffnet nie Konten für dich. Die Checkliste: [`docs/obchody.md`](obchody.md) und das Issue-Formular **Release to the stores** (`.github/ISSUE_TEMPLATE/store-release.yml`, vom Bootstrap geschrieben).
