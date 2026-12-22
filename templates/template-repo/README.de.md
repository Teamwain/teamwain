# teamwain-start — deine eigene Software-Fabrik in 3 Schritten

Dieses Repository ist eine **Vorlage**. In wenigen Minuten macht sie aus einem leeren GitHub-Repository eine kleine *Fabrik*:
Du schreibst, was du willst, KI-Sessions erledigen die Arbeit, und ohne dein OK gelangt nichts in dein Projekt. Ein Terminal brauchst du nicht.

[English](README.en.md) · [Česky](README.cs.md)

## Die 3 Schritte

**1. Klicke auf „Use this template“.**
Oben rechts auf dieser Seite findest du den grünen Button **Use this template**. Er bietet zwei Optionen: Wähle **Create a new repository** (nicht *Open in a codespace* — das ist für Programmierer). Wähle einen Namen und bestätige. Achtung: Auf dem kostenlosen GitHub funktionieren bei einem privaten Repository weder die App-Vorschau noch das Dashboard. Wir empfehlen ein öffentliches Repository oder einen bezahlten GitHub-Plan.
Jetzt hast du deine eigene Kopie. Noch passiert nichts.

**2. Fülle das Formular aus.**
Öffne in deinem neuen Repository **Issues** → **New issue** → **__FORM_NAME__** → **Get started**. Es gibt drei Fragen und ein optionales Feld „Ergebnis des Beraters“; die Vorgaben passen, du kannst also direkt auf **Submit new issue** klicken. Weißt du noch nicht, was du bauen willst? Siehe unten „Weißt du nicht, was du bauen sollst?“ und füge das Ergebnis in dieses Feld ein.
Gib dort kein Passwort und keinen Schlüssel ein.

**3. Füge ein Token ein.**
Nach ein bis zwei Minuten schreibt die Fabrik einen Kommentar unter dein Issue und öffnet ein zweites Issue, die **Checkliste**. Sie enthält genau eine Zeile für dich: Lege in Claude **eine** Routine an (sie übernimmt alle Rollen: Implementierer, Reviewer, Task giver) und füge deren ID und Token in **ein Repository-Secret** ein, `TEAMWAIN_DISPATCH_ENV` (die Zeile verlinkt die Seite dafür). Das ist das Einzige, was du eintippst; ein Schlüssel wandert nie durch ein Issue.
Alles Weitere auf der Checkliste hakt sich von selbst ab. Zeilen mit ⚪ sind optionale Zusatzsicherheit für Fortgeschrittene (geschützte Environments, Regeln für den Hauptbranch) und werden nicht mitgezählt: Die Fabrik läuft auch ohne sie.

## Weißt du nicht, was du bauen sollst?

Öffne den Prompt des Beraters ([Deutsch](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.de.md), [English](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.en.md), [česky](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.cs.md)), klicke **Copy raw file** und füge ihn in einen neuen Chat mit Claude oder ChatGPT ein (Werkzeuge sind nicht nötig). Er stellt höchstens 8 verständliche Fragen (wer die App nutzt, worauf, ob sie in einen Store muss, wie viel du zahlen willst), empfiehlt die einfachste passende Art von App und endet mit einem Block. Füge diesen ganzen Block in das Feld **Ergebnis des Beraters** des Formulars ein. Ein leeres Feld ist in Ordnung: Die Fabrik beginnt dann mit der einfachsten Art, einer Web-App, und du kannst es später ändern.

## Dein Dashboard

Eine Seite mit Anleitung, der aktuellen Checkliste und dem, was die KI gerade tut, unter `https://<your-github-name>.github.io/<your-repository>/teamwain/` (sie erscheint, sobald die Website auf GitHub Pages veröffentlicht ist). Der Kommentar der Fabrik unter deinem Formular-Issue verlinkt darauf. Mit einem Terminal öffnet `npx github:teamwain/teamwain ui` dieselbe Seite unter http://localhost:3000.

## Wer was tut und warum

- 🤖 **Die Fabrik (GitHub Actions)** erstellt die Dateien, die Labels und die Regeln des Projekts und schreibt die Checkliste. Sie nutzt nur das Token, das GitHub einem Workflow gibt.
- 🧠 **Die KI-Sessions (Claude)** nehmen eine Aufgabe aus einem Issue, schreiben den Code in einem Draft-Pull-Request und verfassen einen Bericht. Sie mergen nie.
- 👤 **Du** entscheidest: Du schreibst die Aufgaben, du mergst. Und du erledigst das Eine, was das Token eines Workflows nicht darf: dein Claude-Token speichern. Das ist Absicht: Ein Schlüssel wandert nie durch ein Issue.

Du hast eine Idee? **Issues** → **New issue** → **What should the app do?**. Die Rolle „Task giver“ zerlegt sie in kleine Aufgaben für die KI und sagt dir in einem Kommentar, wie sie die Idee aufgeteilt hat (oder stellt dir eine Frage, wenn die Idee unklar ist). Eine Aufgabe, die etwas Sensibles berührt (Login, Zahlungen, Einstellungen der Fabrik), wartet, bis du ihr das Label `prompt:ready` gibst.

## Grenzen dieser ersten Version

- Die KI, die die Arbeit erledigt, ist **Claude (Routines)**. ChatGPT / Codex und GitHub Copilot sind in dieser Vorlage noch nicht enthalten: Sie brauchen Werte, die ein Einsteiger an dieser Stelle nicht hat. Nutze dafür die klassische Installation mit dem Befehl `teamwain setup`.
- Nur zwei KI-Rollen sind aktiv: der **Implementierer** und der **Reviewer** für Änderungen mit geringem Risiko. Die Rollen Fixer, Sync und Watch sind ausgeschaltet (`"enabled": false` in `deploy/dispatch.json`); schalte eine später ein, indem du diese eine Zeile änderst.
- Das Deployment (Firebase und andere) ist aus. Die Fabrik baut, testet und prüft nur.
- Die Vorlage ist an Teamwain **__REF__** gebunden. Eine neue Version der Vorlage ändert dein Repository nicht. Der Wechsel auf ein neueres Teamwain ist in dieser ersten Version ohne Terminal nicht möglich (`teamwain sync`, siehe `docs/`).

Teamwain selbst: https://github.com/__SLUG__
