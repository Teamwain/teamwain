---
paths: {{rulePaths.git}}
---
<!-- Translated from templates/cs/rules/brana-git.md @ 5130c4902dffe6e8bf4cb9436ad1ede4e39c3add -->
# Gate und Git
- **Nur nach einem grünen vollen Gate mergen** (`{{commands.checkFull}}`; `merge-pr` führt es immer aus). Ein Push auf einen Branch wird vom schnellen `{{commands.check}}` bewacht — es hat keine Anker, generierten Blöcke oder Regeltests, also vor dem Merge das volle Gate laufen lassen (oder `merge-pr` es machen lassen). Einen PR einmal öffnen, nicht fortlaufend; rotes CI wegen etwas, das sich lokal hätte finden lassen, ist ein Prozessfehler. Am teuersten ist die Anzahl der Jobs (Rundung pro Job); ein zweiter PR-Lauf ist wieder die ganze Suite.
- **Das volle Gate stempelt nach Tree;** umgehen lässt es sich nur mit `SKIP_FULL="<Grund>"` (ein echter Grund, gehört ins Laufprotokoll), nie mit `--no-verify`.
- **Push-Gates und Deploys vom Default-Branch** starten auf einem langen Branch nicht von selbst → auf einem Branch die Gates regelmäßig von Hand ausführen; vor einem Deploy muss `git log <target>..<work> --oneline` leer sein.
- **`git worktree` hat kein `node_modules` und keine `.env`** → im Worktree `{{commands.install}}` erneut ausführen; nie eine Junction auf das `node_modules` des Haupt-Repos.
- **`git diff` auf einem Branch vergleicht mit dem HEAD dieses Branches, nicht mit dem Default-Branch** → den Umfang mit `git diff origin/{{defaultBranch}} --stat` oder `git diff <A> <B> --stat` prüfen.
- Nie `git config core.worktree` — es wird in die GEMEINSAME `.git/config` geschrieben und leitet alle Checkouts um · diagnostizieren mit `git rev-parse --show-toplevel` und `git config --show-origin --get-all core.worktree`; beheben mit `git config --unset core.worktree`.
- **Eine lokale Session arbeitet in ihrem EIGENEN Worktree** von `origin/{{defaultBranch}}`, nie im Haupt-Checkout (`git fetch origin {{defaultBranch}} && git worktree add ../wt-<task> -b <branch> origin/{{defaultBranch}}`); zwei Sessions in einem Checkout = vermischte Commits.
- **Ein PR, dessen Base der Branch eines anderen PR ist, wird GESCHLOSSEN, wenn jener gemerged wird** (der Captain squasht und löscht den Branch) → abhängige PRs direkt auf `{{defaultBranch}}` öffnen mit „Depends on #N — merge only after it“; bei einem geschlossenen: `git merge origin/{{defaultBranch}}` (ein Konflikt in den Dateien des Eltern-PR = die Version des Default-Branches) und ein neuer PR.
