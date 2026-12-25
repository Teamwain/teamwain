# Chyby z appky → issue pro Opraváře / App errors → issue / App-Fehler → Issue

T18a (#359). Languages: [English](#english) · [Čeština](#čeština) · [Deutsch](#deutsch)

## English

**What happens.** When the app of a starter (web PWA or Expo) hits an error nobody handled (`window` error, unhandled promise rejection, an error while drawing, in Expo also an uncaught JavaScript error), the user sees a human message and a **Report the error** button. The button opens a prefilled GitHub issue form of the app repository (`/issues/new?template=app-error.yml&title=…&report=…`). The person looks at it and presses *Submit new issue*; the factory then treats it like any bug (labels `teamwain:bug`, `app-error`).

**Why no server.** The app must never hold a token. A token in an app is public to everyone who opens it. So the app sends nothing itself; only a signed-in GitHub user can create the issue, from their own account.

**What the report holds.** Error name and message (max 300 characters), the first 8 lines of the stack, the app version, the page address **without query and hash**, a fingerprint. Never held: e-mail addresses, tokens, JWTs, `key=value` pairs with secret-looking names (token, password, api key, …), long hex/base64 strings. These are replaced by `[redacted]`. The title ends with the fingerprint (`App error: TypeError: … [a1b2c3d4]`), so the same error found twice is easy to spot: search the issues for the 8 characters.

**Setup.**
- Web starter on GitHub Pages: nothing to do, the repository is read from `https://<owner>.github.io/<repo>/`. On another address set `REPORT_REPO` in `src/ui/config.ts` to `owner/repo`.
- Expo starter: set `REPORT_REPO` in `src/ui/config.ts` to `owner/repo` (no web address to read it from). While it is empty the message is shown without the button. The form file comes from `templates/issue-forms/app-error.yml`; the bootstrap of the web starter writes it into the new repository as `.github/ISSUE_TEMPLATE/app-error.yml`, for an Expo project copy it there.
- The code lives in `src/core/error-report.ts` (pure, tested) and `src/ui/ErrorGate.tsx`. The file `error-report.ts` is identical in both starters; a test keeps them equal.

**Limits.** Expo reports uncaught errors and render errors, not unhandled promise rejections (the runtime does not offer one portable hook). A native crash (the app is killed) cannot be reported by the app itself. Optional, no code here: a service such as Sentry catches those too; it needs an account and a key in the build (a public DSN, not a secret), so it is a decision of the owner, not a default.

## Čeština

**Co se stane.** Když v appce ze startéru (web PWA nebo Expo) vznikne neošetřená chyba (`window` error, nezachycené odmítnutí slibu, chyba při kreslení, v Expu i nezachycená chyba JavaScriptu), uživatel uvidí lidskou hlášku a tlačítko **Nahlásit chybu**. Tlačítko otevře předvyplněný formulář issue v repozitáři appky (`/issues/new?template=app-error.yml&title=…&report=…`). Člověk si text projde a stiskne *Submit new issue*; Teamwain s tím pak naloží jako s každou chybou (štítky `teamwain:bug`, `app-error`).

**Proč bez serveru.** Appka nesmí obsahovat token: token v appce vidí každý, kdo ji otevře. Appka proto sama nic neposílá, issue vytvoří přihlášený uživatel GitHubu ze svého účtu.

**Co hlášení obsahuje.** Název a zprávu chyby (max 300 znaků), prvních 8 řádků stacku, verzi appky, adresu stránky **bez query a hashe**, otisk. Nikdy: e-mailové adresy, tokeny, JWT, dvojice `klíč=hodnota` s tajně vypadujícím názvem (token, password, api key, …), dlouhé hex/base64 řetězce. Nahradí se `[redacted]`. Titulek končí otiskem (`App error: TypeError: … [a1b2c3d4]`), takže stejnou chybu nahlášenou dvakrát poznáš: v issues hledej těch 8 znaků.

**Nastavení.**
- Web starter na GitHub Pages: nic, repozitář se přečte z adresy `https://<owner>.github.io/<repo>/`. Na jiné adrese nastav `REPORT_REPO` v `src/ui/config.ts` na `owner/repo`.
- Expo starter: nastav `REPORT_REPO` v `src/ui/config.ts` na `owner/repo` (není web adresa, ze které by se četl). Dokud je prázdné, hláška se ukáže bez tlačítka. Soubor formuláře je `templates/issue-forms/app-error.yml`; bootstrap webového startéru ho zapíše do nového repa jako `.github/ISSUE_TEMPLATE/app-error.yml`, u Expa ho tam zkopíruj.
- Kód: `src/core/error-report.ts` (čistý, testovaný) a `src/ui/ErrorGate.tsx`. Soubor `error-report.ts` je v obou startérech shodný; hlídá to test.

**Meze.** Expo hlásí nezachycené chyby a chyby při kreslení, ne odmítnuté sliby (runtime nenabízí jeden přenosný háček). Pád nativní části (appku systém zabije) appka sama nahlásit neumí. Volitelně, bez kódu: služba jako Sentry zachytí i to; potřebuje účet a klíč v buildu (veřejné DSN, ne tajemství), takže je to rozhodnutí majitele, ne výchozí stav.

## Deutsch

**Was passiert.** Tritt in der App eines Starters (Web-PWA oder Expo) ein unbehandelter Fehler auf (`window`-Fehler, unbehandelte Promise-Ablehnung, Fehler beim Zeichnen, in Expo auch ein nicht abgefangener JavaScript-Fehler), sieht die Person eine verständliche Meldung und die Schaltfläche **Fehler melden**. Sie öffnet ein vorausgefülltes GitHub-Issue-Formular des App-Repositorys (`/issues/new?template=app-error.yml&title=…&report=…`). Die Person prüft den Text und drückt *Submit new issue*; die Fabrik behandelt es dann wie jeden Fehler (Labels `teamwain:bug`, `app-error`).

**Warum ohne Server.** Eine App darf kein Token enthalten: Jeder, der sie öffnet, kann es lesen. Die App sendet deshalb selbst nichts; das Issue erstellt ein angemeldeter GitHub-Nutzer mit dem eigenen Konto.

**Was der Bericht enthält.** Fehlername und -meldung (max. 300 Zeichen), die ersten 8 Zeilen des Stacks, die App-Version, die Seitenadresse **ohne Query und Hash**, einen Fingerabdruck. Nie enthalten: E-Mail-Adressen, Tokens, JWTs, `schlüssel=wert`-Paare mit geheim klingendem Namen (token, password, api key, …), lange Hex-/Base64-Ketten. Sie werden durch `[redacted]` ersetzt. Der Titel endet mit dem Fingerabdruck (`App error: TypeError: … [a1b2c3d4]`); denselben Fehler zweimal erkennt man, indem man in den Issues nach diesen 8 Zeichen sucht.

**Einrichtung.**
- Web-Starter auf GitHub Pages: nichts zu tun, das Repository wird aus `https://<owner>.github.io/<repo>/` gelesen. Bei anderer Adresse `REPORT_REPO` in `src/ui/config.ts` auf `owner/repo` setzen.
- Expo-Starter: `REPORT_REPO` in `src/ui/config.ts` auf `owner/repo` setzen (es gibt keine Web-Adresse zum Auslesen). Solange es leer ist, erscheint die Meldung ohne Schaltfläche. Die Formulardatei ist `templates/issue-forms/app-error.yml`; der Bootstrap des Web-Starters schreibt sie als `.github/ISSUE_TEMPLATE/app-error.yml` ins neue Repository, bei Expo dorthin kopieren.
- Code: `src/core/error-report.ts` (rein, getestet) und `src/ui/ErrorGate.tsx`. `error-report.ts` ist in beiden Startern identisch; ein Test sorgt dafür.

**Grenzen.** Expo meldet nicht abgefangene Fehler und Zeichenfehler, keine unbehandelten Promise-Ablehnungen (die Laufzeit bietet keinen einheitlichen Haken). Ein Absturz des nativen Teils (das System beendet die App) kann die App nicht selbst melden. Optional, ohne Code: Ein Dienst wie Sentry fängt auch das ab; er braucht ein Konto und einen Schlüssel im Build (öffentliche DSN, kein Geheimnis) – das ist eine Entscheidung des Eigentümers, kein Standard.
