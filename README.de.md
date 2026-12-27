# Teamwain

**Teamwain ist ein AI-Harness für Software:** Du beschreibst eine Idee, eine KI-Session baut sie als Pull Request, du prüfst und mergst ihn, und sie wird deployt. Zum Start brauchst du keinen Fachjargon.

[English](README.md) · [Čeština](README.cs.md) · Deutsch

## Start in 5 Minuten

Der einfachste Weg braucht kein Terminal und nichts auf deinem Rechner:

1. Öffne die Vorlage [teamwain/teamwain-start](https://github.com/teamwain/teamwain-start) und klicke auf **Use this template**, damit entsteht dein eigenes Repository.
2. Öffne in deinem neuen Repository **Issues**, wähle **Install teamwain** (englisch) und beantworte die 3 kurzen Fragen.
3. GitHub Actions richtet alles ein und schreibt eine Checkliste in dieses Issue.
4. Arbeite die Checkliste ab (sie zeigt, was erledigt ist, was offen ist und wer es macht).
5. Öffne das Dashboard, beschreibe, was deine App können soll, und die Fabrik übernimmt den Rest.

Details für Einsteiger: [`docs/zacatecnik.md`](docs/zacatecnik.md) (vorerst auf Tschechisch).

## Was du bekommst

- **Dashboard**: eine Seite mit Anleitung, Live-Checkliste und dem, was gerade passiert, auch auf dem Handy ([`docs/pulpit.md`](docs/pulpit.md)).
- **Einrichtungs-Checkliste**, die zeigt, was erledigt ist, was offen ist und wer es macht: Assistent, KI oder du.
- **Kostenlose Vorschau** des Ergebnisses, bevor du dich auf etwas festlegst.
- **Von der Idee zu Aufgaben**: Du schreibst in einfachen Worten, was die App können soll, und die Fabrik macht daraus kleine, prüfbare Aufgaben.
- **Hilfe und Rückgängig**: ein eingebautes Hilfeformular, und jede Änderung kommt als Draft-Pull-Request, den du ablehnen kannst.
- **Schutz von Geheimnissen**: Tokens gehören nicht ins Repository, und die Einrichtung prüft das.
- **Updates**: Neue Versionen der Fabrik holst du mit `teamwain sync` in dein Projekt.

## Was es kostet

Teamwain selbst darfst du kostenlos nutzen (siehe Lizenz). Der Betrieb braucht ein KI-Abonnement mit seinen Limits und GitHub-Actions-Minuten. Preise stehen hier nicht, weil sie sich ändern; das Dashboard hat eine Karte „Was kostet das“ mit aktuellen Links, beschrieben in [`docs/pulpit.md`](docs/pulpit.md).

## Erweiterte Installation

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/teamwain/teamwain)

- **Codespaces**: Klicke auf das Badge. Ein Codespace öffnet sich im Browser (funktioniert auch auf dem Tablet), im Terminal startet von selbst ein Assistent und fragt, in welches Repository installiert werden soll. Falls sich das Terminal schließt, starte `node scripts/setup/codespace-start.mjs`. Schritt für Schritt: [`docs/instalace-codespace.md`](docs/instalace-codespace.md).
- **Kommandozeile** (Node 22+, `gh auth login`): Führe `npx github:teamwain/teamwain setup` im Stammverzeichnis des Ziel-Repositorys aus (`--plan` gibt nur die Schritte aus).
- **KI-Agent**: Sag ihm „installiere Teamwain nach [INSTALL.md](INSTALL.md)“.

Was du brauchen wirst (Konten, Tokens, Zeitschätzung): [`docs/instalace.md`](docs/instalace.md). Überblick, was passiert und wer was macht: `teamwain overview`. Die optionale „Chat“-Schicht (Aufgaben, Review, Wache): [`docs/chat/README.md`](docs/chat/README.md).

## Lizenz

Du darfst Teamwain kostenlos für den eigenen Bedarf nutzen, ändern und weitergeben, auch in einer Firma. Als Konkurrenzprodukt oder -dienst verkaufen darfst du sie nicht. Jede Version wird 2 Jahre nach der Veröffentlichung zu MIT.

Text: [LICENSE](LICENSE) (Functional Source License, FSL-1.1-MIT). Sicherheitslücken melden: [SECURITY.md](SECURITY.md), mitwirken: [CONTRIBUTING.md](CONTRIBUTING.md). Für IT-Admins (englisch): [Datenflüsse](docs/for-it.md).

## Mitwirken

Issues und Ideen sind willkommen: Fehlerberichte, Fragen, Funktionsideen. Pull Requests von außen nehmen wir vorerst nicht an, damit die Lizenz so frei bleiben kann, wie sie ist. Details: [CONTRIBUTING.md](CONTRIBUTING.md).

## Pro / Firmen

Geplant ist eine kostenpflichtige Stufe **Pro / Firmen**, betrieben von Mood Al s.r.o. Zusätzlich zum kostenlosen Kern bietet sie Lieferung in die eigene Organisation der Firma, Sicherheit für Firmen, mehr Projekte, andere Git-Dienste, strengere Qualitätskontrolle und Support. Dein Code und deine Daten bleiben in der Firma: Die Fabrik läuft in deiner Organisation mit deinem KI-Konto, wir sehen deine Daten nicht. Noch keine Preise und Termine; trag dich in die [Warteliste](https://github.com/teamwain/teamwain/issues/new?template=waitlist.yml) ein.

## Autor

Erstellt von **Filip Hemerka** ([LinkedIn](https://www.linkedin.com/in/hemerka/)), betrieben von Mood Al s.r.o. Mit KI in Prag gebaut.

## Kontakt

Mood Al s.r.o. ([LinkedIn des Autors](https://www.linkedin.com/in/hemerka/)). Fragen und Ideen: eröffne ein Issue. Das Projekt unterstützen: [GitHub Sponsors](https://github.com/sponsors/moodal-sro).

## Warteliste

Wir testen das Interesse (ohne Preise und Termine) an zwei Varianten: [Hilfe bei der Einrichtung](https://github.com/teamwain/teamwain/issues/new?template=waitlist.yml), wir helfen dir, die Fabrik mit deinem KI-Konto in deiner Organisation einzurichten; deine Daten sehen wir nicht, und [Eigene App](https://github.com/teamwain/teamwain/issues/new?template=waitlist.yml) aus Lovable, Bolt, Replit oder v0, die du im App Store und bei Google Play haben und warten lassen willst. Die Entwicklung kannst du über [GitHub Sponsors](https://github.com/sponsors/moodal-sro) unterstützen. Danke!
