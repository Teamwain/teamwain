# Teamwain

**Beschreibe das Werkzeug, das deinem Team fehlt. Ein KI-Team plant, baut, prüft und repariert es, und du hast das letzte Wort.**
Teamwain ist ein AI Harness: eine Schicht über dem Claude-Abo, das du schon bezahlst. Am besten passt es zu internen Werkzeugen: Urlaub, Aufträge, Lager, Berichte. Dein Code bleibt in deinem eigenen GitHub-Konto. Teamwain ist im Early Access.

[English](README.md) · [Čeština](README.cs.md) · Deutsch

## Start

Du brauchst ein GitHub-Konto und ein bezahltes Claude-Abo. Auf deinem Computer wird nichts installiert.

1. Öffne **[start.teamwain.app](https://start.teamwain.app)** und schreibe in eigenen Worten, was du brauchst.
2. Drücke **Projekt anlegen**. GitHub fragt einmal nach, und der Assistent legt in deinem Konto ein Projekt an, das nur du siehst.
3. Schicke Claude die Nachricht, die wir für dich geschrieben haben.
4. Du bekommst einen Plan. Sag ja, und die KI fängt an zu bauen.

## Was heute funktioniert

| | |
|---|---|
| Claude mit bezahltem Abo, dein eigenes GitHub-Konto | Funktioniert, der Assistent führt dich durch |
| ChatGPT, GitHub Copilot, ein Modell auf eigenem Server | Richtet jemand mit Technikkenntnissen ein |
| Gemini | Geplant |
| Ein Projekt im GitHub deiner Firma | Installiert jemand mit Technikkenntnissen |
| Daten, die Kollegen in einer App teilen | Brauchen Anmeldung und Datenbank, das schaltet jemand mit Technikkenntnissen ein |
| Unabhängige Sicherheitsprüfung | Noch nicht ([was wir für die Sicherheit tun](SECURITY.md)) |

## Was du bekommst

- **Dashboard**: eine Seite mit Anleitung, Live-Checkliste und dem, was gerade passiert, auch auf dem Handy. Braucht ein öffentliches Projekt oder einen bezahlten GitHub-Plan ([`docs/pulpit.md`](docs/pulpit.md)).
- **Vorschau** des Ergebnisses, bevor du dich auf etwas festlegst, unter derselben Bedingung. Der Assistent legt ein Projekt an, das nur du siehst: Mit dem kostenlosen GitHub verfolgst du die Arbeit direkt im Projekt.
- **Zuerst ein Plan**: Du schreibst in einfachen Worten, was die App können soll. Du bekommst einen Plan mit vorgeschlagenen Antworten, und ohne dein „Ja“ wird nichts gebaut.
- **Hilfe und Rückgängig**: ein eingebautes Hilfeformular, und jede Änderung kommt als Draft-Pull-Request, den du ablehnen kannst.
- **Schutz von Geheimnissen**: Tokens gehören nicht ins Repository, und die Einrichtung prüft das.

## Was es kostet

Teamwain selbst darfst du kostenlos nutzen (siehe Lizenz). Der Betrieb braucht ein KI-Abonnement mit seinen Limits und GitHub-Actions-Minuten. Preise stehen hier nicht, weil sie sich ändern; das Dashboard hat eine Karte „Was kostet das“ mit aktuellen Links, beschrieben in [`docs/pulpit.md`](docs/pulpit.md).

## Erweiterte Installation

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/teamwain/teamwain)

- **Im Browser ohne Assistent**: Öffne die Vorlage [teamwain/teamwain-start](https://github.com/teamwain/teamwain-start), klicke auf **Use this template**, öffne im neuen Repository **Issues**, wähle **Install teamwain** und beantworte 3 kurze Fragen. Den Rest richtet GitHub Actions ein. Details: [`docs/zacatecnik.md`](docs/zacatecnik.md) (vorerst auf Tschechisch).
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

## Kontakt

Teamwain stammt von **Filip Hemerka** ([LinkedIn](https://www.linkedin.com/in/hemerka/)) und seiner Prager Firma Mood Al s.r.o., [mehr über uns](https://teamwain.app/about) (englisch). Fragen und Ideen: eröffne ein Issue oder schreib an hello@teamwain.app. Das Projekt unterstützen: [GitHub Sponsors](https://github.com/sponsors/moodal-sro).
