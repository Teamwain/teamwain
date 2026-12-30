# REVIEW.md — Checkliste des Reviewers

Der Reviewer liest diese Datei **vom Standard-Branch** (`git show origin/<standard>:REVIEW.md`), nie aus dem PR; so kann ein PR sie nicht abschwächen.
Zu jedem Punkt, dessen **Trigger** auf den Diff passt, schreibt das Review eine Zeile `<ID> ✅` oder `<ID> ⚠️ <Grund>`.
Modus (`recenzent.checklistMode` in der PR-Repair-Datendatei): `stin` (Standard) = die Zeilen sind nur Information; `vynucovat` = ein ⚠️ ist ein zu behebender Befund.
`Paths:` beschränkt einen Punkt auf Dateien (der Aufgaben-Validator listet die Punkte, die zu den `touches` einer Aufgabe passen); ohne `Paths:` gilt er für jede Änderung.
Ein neuer Punkt entsteht aus einer wiederholten Ursache (ein Regelvorschlag der Retro darf diese Datei treffen): ein Vorfall, ein im Diff lesbarer Trigger, eine Prüfung.

## R1 — Eine Kopie eines Blocks an anderer Stelle
Trigger: Der Diff fügt einen Block (Funktion, Tabelle, Konstantenliste, Konfigurationsausschnitt) hinzu oder ändert ihn, den derselbe Text auch in einer anderen Datei hat.
Prüfung: Die andere Kopie wird im selben PR geändert, oder der Block lebt an einer Stelle und der Rest importiert ihn. Eine vergessene Kopie läuft unbemerkt auseinander.

## R2 — Tests, die die geänderte Datei importieren
Trigger: Der Diff ändert oder benennt eine Quelldatei, einen exportierten Namen oder einen Pfad um.
Prüfung: Jeder Test, der sie importiert, wurde gefunden (Pfad und Name suchen), ausgeführt und ist grün; keiner wurde abgeschwächt (`skip`, weniger Assertions, höheres Timeout).

## R3 — Generierte Dateien im PR
Paths: **/generated/**, **/dist/**, **/*.lock, package-lock.json, **/*.snap
Trigger: Der Diff enthält eine generierte Datei, ein Lockfile oder einen Snapshot.
Prüfung: Sie entstand durch den Befehl des Projekts (im REPORT genannt), nicht von Hand, und ihre Quelle hat sich ebenfalls geändert; eine unabhängige Neugenerierung ist ein Befund.

## R4 — Der REPORT ist älter als der letzte Commit
Trigger: immer (jeder PR).
Prüfung: Der REPORT entstand nach dem letzten Commit des Heads und beschreibt diesen Stand (Tests liefen auf dem letzten Commit). Ein älterer REPORT beweist nichts über den aktuellen Head.

## R5 — IO an der Vertrauenswurzel
Paths: .github/**, .claude/**, deploy/**, scripts/**, bin/**
Trigger: Der Diff liest oder schreibt Dateien, Netzwerk, Umgebungsvariablen oder einen Prozess in Code, der mit dem Vertrauen des Projekts läuft (Workflows, Hooks, Gate- und Release-Skripte).
Prüfung: Die Eingabe stammt vom Standard-Branch oder einer festgelegten Version, nie aus dem PR; kein Geheimnis gelangt in ein Log; ein Fehler endet geschlossen (kein Label, kein Deploy).

## R6 — Eine neue Datei ohne Aufrufer
Trigger: Der Diff fügt eine Datei hinzu (Code, Workflow, Vorlage, Skript).
Prüfung: Etwas ruft sie auf oder lädt sie (Aufrufer in `## Verdrahtung` des PR nennen), oder sie trägt `NOT-WIRED(#N): <Grund>` mit dem Issue, das sie verdrahtet. Eine nicht verdrahtete Datei ist Ballast und verbirgt, dass die Funktion nicht läuft.

## R7 — Derselbe Fehler an anderer Stelle
Trigger: Der PR behebt einen Fehler, den ein Mensch gemeldet hat oder der im Betrieb gefunden wurde.
Prüfung: Der REPORT sagt, wie und wo nach derselben Ursache gesucht wurde und wie viele Stellen gefunden wurden; alle sind behoben oder haben ein eigenes Issue; der neue Test schlägt ohne den Fix fehl. In einer nicht durchsuchten App findet ein Mensch den Fehler ein zweites Mal.
