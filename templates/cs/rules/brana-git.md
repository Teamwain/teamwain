---
paths: {{rulePaths.git}}
---
# Brána a git
- **Sloučení až po zelené plné bráně** (`{{commands.checkFull}}`; `merge-pr` ji pouští vždy). Push na větev hlídá rychlá `{{commands.check}}` — ta je bez kotev, generovaných bloků a testů pravidel, takže před sloučením pusť plnou bránu (nebo nech `merge-pr`). PR se otevírá jednou, ne průběžně; červené CI kvůli něčemu, co šlo zjistit lokálně, je chyba postupu. Nejdražší je počet jobů (zaokrouhlení per job), druhý běh PR je celá sada znovu.
- **Plná brána razítkuje podle stromu;** obejít jde jen `SKIP_FULL="<důvod>"` (skutečný důvod, patří do deníku běhu), nikdy `--no-verify`.
- **Push-gates a nasazení z výchozí větve** se na dlouhé větvi nespustí samy → na větvi pouštěj brány ručně průběžně; před nasazením `git log <cíl>..<práce> --oneline` musí být prázdný.
- **`git worktree` nemá `node_modules` ani `.env`** → ve worktree znovu `{{commands.install}}`; nikdy junction na `node_modules` hlavního repa.
- **`git diff` na větvi srovnává proti HEAD té větve, ne výchozí větve** → rozsah ověřuj `git diff origin/{{defaultBranch}} --stat` nebo `git diff <A> <B> --stat`.
- Nikdy `git config core.worktree` — zapíše se do SDÍLENÉHO `.git/config` a přesměruje všechny checkouty · diagnostika `git rev-parse --show-toplevel` a `git config --show-origin --get-all core.worktree`; oprava `git config --unset core.worktree`.
- **Lokální session pracuje ve VLASTNÍM worktree** z `origin/{{defaultBranch}}`, nikdy v hlavním checkoutu (`git fetch origin {{defaultBranch}} && git worktree add ../wt-<úkol> -b <větev> origin/{{defaultBranch}}`); dvě session v jednom checkoutu = prokládané commity.
- **PR s base = větev jiného PR se po jeho sloučení ZAVŘE** (kapitán squashuje a větev maže) → závislé PR zakládej rovnou na `{{defaultBranch}}` s „Závisí na #N — slučovat až po něm“; zavřené: `git merge origin/{{defaultBranch}}` (konflikt v souborech rodiče = verze z výchozí větve) a nové PR.
