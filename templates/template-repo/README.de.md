# teamwain-start — deine eigene Software-Fabrik in 4 Schritten

> **Kommst du gerade von Teamwain?** Dein Projekt ist angelegt, auf dieser Seite ist nichts mehr zu tun. **[Zurück zu Teamwain](https://start.teamwain.app)** — im selben Browser geht es dort weiter, wo du aufgehört hast, und du wirst durch den Rest geführt.

Dieses Repository ist eine **Vorlage**. In wenigen Minuten macht sie aus einem leeren GitHub-Repository eine kleine *Fabrik*:
Du schreibst, was du willst, KI-Sessions erledigen die Arbeit, und ohne dein OK gelangt nichts in dein Projekt. Ein Terminal brauchst du nicht.

[English](README.md) · [Česky](README.cs.md)

## Die 4 Schritte ohne start.teamwain.app

**1. Klicke auf „Use this template“.**
Oben rechts auf dieser Seite findest du den grünen Button **Use this template**. Er bietet zwei Optionen: Wähle **Create a new repository** (nicht *Open in a codespace* — das ist für Programmierer). Wähle einen Namen und bestätige. Für Firmen- oder persönliche Daten wähle ein privates Repository (**Private**). Auf dem kostenlosen GitHub öffnest du seine App über einen Link unter jeder Änderung; du speicherst sie als Datei oder gibst ihr eine feste Adresse in deinem eigenen kostenlosen Cloudflare-Konto (unten). Das Dashboard und eine Adresse bei GitHub selbst brauchen einen bezahlten Plan.
Jetzt hast du deine eigene Kopie. Noch passiert nichts.

**2. Fülle das Formular aus.**
Öffne in deinem neuen Repository **Issues** → **New issue** → **__FORM_NAME__** → **Get started**. Es gibt drei Fragen und ein optionales Feld „Ergebnis des Beraters“; die Vorgaben passen, du kannst also direkt auf **Submit new issue** klicken. Weißt du noch nicht, was du bauen willst? Siehe unten „Weißt du nicht, was du bauen sollst?“ und füge das Ergebnis in dieses Feld ein.
Gib dort kein Passwort und keinen Schlüssel ein.

**3. Füge ein Token ein.**
Nach ein bis zwei Minuten schreibt die Fabrik einen Kommentar unter dein Issue und öffnet ein zweites Issue, die **Checkliste**. Sie enthält zwei Zeilen für dich. Die erste: Lege in Claude **eine** Routine an (sie übernimmt alle Rollen: Implementierer, Reviewer, Task giver) und füge deren ID und Token in **ein Repository-Secret** ein, `TEAMWAIN_DISPATCH_ENV` (die Zeile verlinkt die Seite dafür). Das ist das Einzige, was du eintippst; ein Schlüssel wandert nie durch ein Issue.
Alles Weitere auf der Checkliste hakt sich von selbst ab. Zeilen mit ⚪ sind optionale Zusatzsicherheit für Fortgeschrittene (zum Beispiel geschützte Environments) und werden nicht mitgezählt: Die Fabrik läuft auch ohne sie.

**4. Sperre den Haupt-Branch.**
Die zweite Zeile der Checkliste. Das machst du einmal, danach kommt eine Änderung nur noch über die Prüfung ins Projekt; auch die KI kann sie nicht aus Versehen überspringen. Mach es erst nach der Installation. Lade die [fertige Datei](https://github.com/__SLUG__/blob/__REF__/templates/setup/main-lock.json) herunter (Button **Download raw file**), öffne in deinem Projekt **Settings** → **Rules** → **Rulesets**, wähle **New ruleset** → **Import a ruleset**, wähle die Datei aus und drücke unten **Create**.
Bei einem privaten Projekt kann das kostenlose GitHub das nicht, dort ist der Schritt deshalb optional.

## Deine App auf deinem Computer ansehen

Am einfachsten: Öffne dein Projekt in [start.teamwain.app](https://start.teamwain.app) unter **Meine Apps**. Eine neue App ohne Anmeldung und gemeinsame Daten speicherst du dort als eine Datei, oder du gibst ihr Schritt für Schritt eine feste Adresse in deinem eigenen kostenlosen Cloudflare-Konto. Wer die Adresse kennt, kann die App öffnen, sieht aber deine Einträge nicht. Datei, Handy und das Symbol auf dem iPhone haben jeweils eigene Einträge.

Nur zum Ansehen: Unter einer Änderung, die du angenommen hast oder über die du entscheidest, steht im Kommentar **App öffnen** (privates Projekt) oder ihre Adresse. Du kannst eine Web-App oder mobile App auch auf deinem Computer starten, sobald die Installation fertig ist. Du brauchst keinen bezahlten Plan und keine Adresse im Internet, und niemand sonst sieht die App.

1. Installiere **Node.js**: Öffne https://nodejs.org, lade die mit **LTS** markierte Version herunter und klicke dich durch die Installation. Das machst du nur einmal.
2. Drücke auf der Hauptseite deines Projekts auf GitHub den grünen Button **Code** → **Download ZIP**. Entpacke die heruntergeladene Datei (unter Windows: Rechtsklick → **Alle extrahieren**).
3. Öffne den entpackten Ordner, in dem die Datei `package.json` liegt, und darin ein Fenster für Befehle. Windows: Klicke in die Adresszeile des Ordners, tippe `cmd` und drücke Enter. Mac: Rechtsklick auf den Ordner → **Dienste** → **Neues Terminal beim Ordner**.
4. Tippe den ersten Befehl, drücke Enter und warte, bis er fertig ist (ein bis zwei Minuten):

   ```
   npm install
   ```

5. Tippe den zweiten Befehl und drücke Enter:

   ```
   npm run dev
   ```

6. Öffne http://localhost:5173 im Browser: Dort ist deine App. Zeigt das Fenster nach `Local:` eine andere Adresse, nimm diese.

Lass das Befehlsfenster offen, solange du schaust; wenn du es schließt, stoppt die App. Die heruntergeladene Kopie aktualisiert sich nicht selbst: Lade das Projekt nach einer Änderung neu herunter und wiederhole die Schritte 2 bis 6.

## Weißt du nicht, was du bauen sollst?

Öffne den Prompt des Beraters ([Deutsch](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.de.md), [English](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.en.md), [česky](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.cs.md)), klicke **Copy raw file** und füge ihn in einen neuen Chat mit Claude oder ChatGPT ein (Werkzeuge sind nicht nötig). Er stellt höchstens 8 verständliche Fragen (wer die App nutzt, worauf, ob sie in einen Store muss, wie viel du zahlen willst), empfiehlt die einfachste passende Art von App und endet mit einem Block. Füge diesen ganzen Block in das Feld **Ergebnis des Beraters** des Formulars ein. Ein leeres Feld ist in Ordnung: Die Fabrik beginnt dann mit der einfachsten Art, einer Web-App, und du kannst es später ändern.

## Dein Dashboard

Eine Seite mit Anleitung, der aktuellen Checkliste und dem, was die KI gerade tut, unter `https://<your-github-name>.github.io/<your-repository>/teamwain/` (sie erscheint, sobald die Website auf GitHub Pages veröffentlicht ist). Der Kommentar der Fabrik unter deinem Formular-Issue verlinkt darauf. Mit einem Terminal öffnet `npx github:teamwain/teamwain ui` dieselbe Seite unter http://localhost:3000.

## Wer was tut und warum

- 🤖 **Die Fabrik (GitHub Actions)** erstellt die Dateien, die Labels und die Regeln des Projekts und schreibt die Checkliste. Sie nutzt nur das Token, das GitHub einem Workflow gibt.
- 🧠 **Die KI-Sessions (Claude)** nehmen eine Aufgabe aus einem Issue, schreiben den Code in einem Draft-Pull-Request und verfassen einen Bericht. Sie mergen nie.
- 👤 **Du** entscheidest: Du schreibst die Aufgaben, du mergst. Und du erledigst die zwei Dinge, die das Token eines Workflows nicht darf: dein Claude-Token speichern und den Haupt-Branch sperren. Das ist Absicht: Ein Schlüssel wandert nie durch ein Issue, und die Fabrik hat keine Admin-Rechte.

Du hast eine Idee? **Issues** → **New issue** → **What should the app do?**. Die Rolle „Task giver“ zerlegt sie in kleine Aufgaben für die KI und sagt dir in einem Kommentar, wie sie die Idee aufgeteilt hat (oder stellt dir eine Frage, wenn die Idee unklar ist). Eine Aufgabe, die etwas Sensibles berührt (Login, Zahlungen, Einstellungen der Fabrik), wartet, bis du ihr das Label `prompt:ready` gibst.

## Grenzen dieser ersten Version

- Die KI, die die Arbeit erledigt, ist **Claude (Routines)**. ChatGPT / Codex und GitHub Copilot sind in dieser Vorlage noch nicht enthalten: Sie brauchen Werte, die ein Einsteiger an dieser Stelle nicht hat. Nutze dafür die klassische Installation mit dem Befehl `teamwain setup`.
- Nur zwei KI-Rollen sind aktiv: der **Implementierer** und der **Reviewer** für Änderungen mit geringem Risiko. Die Rollen Fixer, Sync und Watch sind ausgeschaltet (`"enabled": false` in `deploy/dispatch.json`); schalte eine später ein, indem du diese eine Zeile änderst.
- Das Deployment (Firebase und andere) ist aus. Die Fabrik baut, testet und prüft nur.
- Die Vorlage ist an Teamwain **__REF__** gebunden. Eine neue Version der Vorlage ändert dein Repository nicht. Auf ein neueres Teamwain wechselst du mit der Schaltfläche **Aktualisieren** in [start.teamwain.app](https://start.teamwain.app), nach den Schritten für das Update ohne Terminal in den Hinweisen zur neuen Version (Releases, der Link steht unten), oder mit einem Befehl (`teamwain sync`).

Teamwain selbst: https://github.com/__SLUG__
