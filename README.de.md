# Teamwain

**Beschreiben Sie das Werkzeug, das Ihrem Team fehlt. Ein KI-Team plant, baut, prüft und repariert es, und Sie haben das letzte Wort.**
Teamwain ist ein AI Harness: eine Schicht über dem Claude-Abo, das Sie schon bezahlen. Am besten passt es zu internen Werkzeugen: Urlaub, Aufträge, Lager, Berichte. Ihr Code bleibt in Ihrem eigenen GitHub-Konto. Teamwain ist eine offene Beta.

[English](README.md) · [Čeština](README.cs.md) · Deutsch

## Start

Sie brauchen ein GitHub-Konto und ein bezahltes Claude-Abo. Auf Ihrem Computer wird nichts installiert. **Teamwain ist eine offene Beta: Anfangen kann jeder, ohne Einladung.** Manches kann sich noch ändern oder schiefgehen, beginnen Sie deshalb mit erfundenen Daten. Wer sich mit GitHub auskennt, kann auch mit der Vorlage beginnen (unten, „ohne Assistent“).

1. Öffnen Sie **[start.teamwain.app](https://start.teamwain.app)** und melden Sie sich mit GitHub an.
2. Schreiben Sie in eigenen Worten, was Sie brauchen, fügen Sie Dateien hinzu, wenn Sie welche haben, und drücken Sie **Erstellen**. Der Assistent legt in Ihrem Konto ein Projekt an, das nur Sie sehen.
3. Schicken Sie Claude die Nachricht, die wir für Sie geschrieben haben.
4. Sie bekommen einen Plan. Sagen Sie ja, und die KI fängt an zu bauen.

## Was heute funktioniert

| | |
|---|---|
| Claude mit bezahltem Abo, Ihr eigenes GitHub-Konto | Funktioniert, der Assistent führt Sie durch |
| ChatGPT, GitHub Copilot, Gemini, ein Modell auf eigenem Server | In Vorbereitung |
| Ein Projekt im GitHub Ihrer Firma | Installiert jemand mit Technikkenntnissen |
| Daten, die Kollegen in einer App teilen | In Vorbereitung |
| Unabhängige Sicherheitsprüfung | Noch nicht ([was wir für die Sicherheit tun](SECURITY.md)) |

## Was Sie bekommen

- **Dashboard**: eine Seite mit Anleitung, Live-Checkliste und dem, was gerade passiert, auch auf dem Handy. Braucht ein öffentliches Projekt oder einen bezahlten GitHub-Plan ([`docs/pulpit.md`](docs/pulpit.md)).
- **Vorschau** des Ergebnisses, bevor Sie sich auf etwas festlegen, unter derselben Bedingung. Der Assistent legt ein Projekt an, das nur Sie sehen: Mit dem kostenlosen GitHub verfolgen Sie die Arbeit direkt im Projekt.
- **Zuerst ein Plan**: Sie schreiben in einfachen Worten, was die App können soll. Sie bekommen einen Plan mit vorgeschlagenen Antworten, und ohne Ihr „Ja“ wird nichts gebaut.
- **Hilfe und Rückgängig**: ein eingebautes Hilfeformular, und jede Änderung kommt als Draft-Pull-Request, den Sie ablehnen können.
- **Schutz von Geheimnissen**: Tokens gehören nicht ins Repository, und die Einrichtung prüft das.

## Was es kostet

Teamwain selbst dürfen Sie kostenlos nutzen (siehe Lizenz). Der Betrieb braucht ein KI-Abonnement mit seinen Limits und GitHub-Actions-Minuten. Preise stehen hier nicht, weil sie sich ändern; das Dashboard hat eine Karte „Was kostet das“ mit aktuellen Links, beschrieben in [`docs/pulpit.md`](docs/pulpit.md).

## Erweiterte Installation

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/teamwain/teamwain)

- **Im Browser ohne Assistent**: Öffnen Sie die Vorlage [teamwain/teamwain-start](https://github.com/teamwain/teamwain-start), klicken Sie auf **Use this template**, öffnen Sie im neuen Repository **Issues**, wählen Sie **Install teamwain** und beantworten Sie 3 kurze Fragen. Den Rest richtet GitHub Actions ein. Details: [`docs/zacatecnik.md`](docs/zacatecnik.md) (vorerst auf Tschechisch).
- **Codespaces**: Klicken Sie auf das Badge. Ein Codespace öffnet sich im Browser (funktioniert auch auf dem Tablet), im Terminal startet von selbst ein Assistent und fragt, in welches Repository installiert werden soll. Falls sich das Terminal schließt, starten Sie `node scripts/setup/codespace-start.mjs`. Schritt für Schritt: [`docs/instalace-codespace.md`](docs/instalace-codespace.md).
- **Kommandozeile** (Node 22+, `gh auth login`): Führen Sie `npx github:teamwain/teamwain setup` im Stammverzeichnis des Ziel-Repositorys aus (`--plan` gibt nur die Schritte aus).
- **KI-Agent**: Sagen Sie ihm „installiere Teamwain nach [INSTALL.md](INSTALL.md)“.

Was Sie brauchen werden (Konten, Tokens, Zeitschätzung): [`docs/instalace.md`](docs/instalace.md). Überblick, was passiert und wer was macht: `teamwain overview`. Die optionale „Chat“-Schicht (Aufgaben, Review, Wache): [`docs/chat/README.md`](docs/chat/README.md).

## Lizenz

Sie dürfen Teamwain kostenlos für den eigenen Bedarf nutzen, ändern und weitergeben, auch in einer Firma. Als Konkurrenzprodukt oder -dienst verkaufen dürfen Sie es nicht. Jede Version wird 2 Jahre nach der Veröffentlichung zu MIT.

Text: [LICENSE](LICENSE) (Functional Source License, FSL-1.1-MIT). Sicherheitslücken melden: [SECURITY.md](SECURITY.md), mitwirken: [CONTRIBUTING.md](CONTRIBUTING.md). Für IT-Admins (englisch): [Datenflüsse](docs/for-it.md).

## Mitwirken

Issues und Ideen sind willkommen: Fehlerberichte, Fragen, Funktionsideen. Pull Requests von außen nehmen wir vorerst nicht an, damit die Lizenz so frei bleiben kann, wie sie ist. Details: [CONTRIBUTING.md](CONTRIBUTING.md).

## Pro / Firmen

Geplant ist eine kostenpflichtige Stufe **Pro / Firmen**, betrieben von Mood Al s.r.o. Zusätzlich zum kostenlosen Kern bietet sie Lieferung in die eigene Organisation der Firma, Sicherheit für Firmen, mehr Projekte, andere Git-Dienste, strengere Qualitätskontrolle und Support. Ihr Code und Ihre Daten bleiben in der Firma: Teamwain läuft in Ihrer Organisation mit Ihrem KI-Konto, wir sehen Ihre Daten nicht. Noch keine Preise und Termine; tragen Sie sich in die [Warteliste](https://teamwain.app/de/#waitlist) ein.

## Kontakt

Teamwain stammt von **Filip Hemerka** ([LinkedIn](https://www.linkedin.com/in/hemerka/)) und seiner Prager Firma Mood Al s.r.o., [mehr über uns](https://teamwain.app/about) (englisch). Fragen und Ideen: eröffnen Sie ein Issue oder schreiben Sie an hello@teamwain.app. Das Projekt unterstützen: [GitHub Sponsors](https://github.com/sponsors/moodal-sro).
