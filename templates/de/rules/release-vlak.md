---
paths: {{rulePaths.train}}
---
<!-- Translated from templates/cs/rules/release-vlak.md @ 5130c4902dffe6e8bf4cb9436ad1ede4e39c3add -->
# Release-Train
- 🚂 **Release-Train:** Deploys laufen in Fenstern ({{train.windows}}, {{timezone}}); der Merge-Captain läuft nach `{{train.captainSchedule}}`. Ein Hotfix jederzeit von Hand ({{train.hotfixWorkflow}}) — nur bei kaputter Produktion oder für Sicherheit; sonst wartet die Änderung auf das Fenster.
- 🔴 **Ein Cloud-PR merged NIE sich selbst.** Ablauf: Draft-PR → der Owner (oder Chat auf Anweisung des Owners) setzt das Label `{{labels.ready}}` → der Captain merged ihn im nächsten Fenster. Eine Cloud-Session setzt oder entfernt die Labels `{{labels.ready}}` und `{{labels.blocked}}` weder.
- **Ein PR, der ein gemeinsames Modul ändert** (`{{train.sharedModules}}`), hat **`[shared]`** im Titel. Der Captain sortiert danach (shared zuletzt, höchstens 1 pro Fenster) und prüft es zusätzlich anhand der Dateien.
- **`[docs-skip] <Begründung mit mindestens 5 Wörtern>` gehört in den PR-Titel** (der Squash-Commit hat es dann im Betreff). Hat der Commit es und der Titel nicht, ergänzt es der Captain.
- **Ein PR, der `.github/workflows/` ändert,** wird vom Captain nicht in Slots eingeplant: Nach den Slots schickt er ihn durch das Gate und sendet statt zu mergen einen Approve-Button an den Freigabekanal ({{approveChannel}}); gemerged wird er erst vom Workflow `{{names.shipWorkflows}}` nach dem Tap des Owners (Environment `{{names.environment}}` nur vom Default-Branch, ein Token mit Workflows-Recht nur im Merge-Schritt, nie im Gate). Ohne das Environment = zurückgestellt mit einem Kommentar.
- **Ein PR mit Risiko B** (nach Einschalten von `riskB.requireTap`): kommt ohne Tap des Owners nicht in die Slots. In den Slots `riskB.tapSlots` und bei einem Live-Handlauf sendet der Captain EINE Nachricht, der `b-tap`-Workflow hält den Tap fest, und nur ein Erfolgsstatus `release-train/b-approval` mit gültigem `ok=` auf genau dem Head lässt den PR durch. Ein stündlicher Slot außerhalb von `tapSlots` sendet keine Anfrage. Eine Cloud-Session schreibt weder Labels noch den Status.
- **Einen Gate-Fix nicht in einen anderen PR kopieren** — nach dem Merge des Originals entsteht ein Konflikt (HTTP 422 beim Branch-Update) · auf den Merge des Originals warten und dann den Default-Branch mergen; die Reparatur eines blockierten PR übernimmt dessen ursprüngliche Session.
- Wenn Du den Captain änderst, aktualisiere den Golden-Snapshot seines Workflows in den Tests des Projekts.
