# Šablony (T2h)

Šablony pro cílový projekt: `templates/<jazyk>/routines/` (9 rutin), `templates/<jazyk>/rules/` (pravidla pro Claude Code), `templates/<jazyk>/chat/` (pokyny pro Chat), jazykově neutrální `templates/hooks/session-start.sh` a `templates/settings.json` (T7g; viz „Jazyky šablon“ níže).
Vykreslení dělá knihovna `core/templates/render.mjs` (čistá funkce `render(text, context, name)`); CLI nad ní je `teamwain init` / `sync` / `doctor` (`bin/teamwain.mjs`, #13, `docs/zacatek.md`); volba `agent` v configu (`claude` | `agents-md` | `both`) vyrenderuje rules + routines i jako jeden `AGENTS.md` (`core/init/agents-md.mjs`, stejný renderer, jiný výstupní tvar). Workflow šablony jsou zvlášť (`templates/workflows/README.md`).

Pravidla vykreslení: `{{a.b}}` (tečkové cesty); neznámá proměnná, ne-skalár nebo nedokončené `{{` = **chyba** (nikdy tichá prázdná hodnota); prázdný řetězec je platná hodnota; jeden průchod
(hodnota se znovu nevykresluje). Šablona neobsahuje žádný fakt projektu – vše je proměnná. Hodnoty skládá `core/templates/context.mjs` (`buildContext`).

## Jazyky šablon (T7g)

Šablony agentů jsou po jazycích: `templates/cs/{routines,rules,chat}/` (zdroj, dnešní texty beze změny, vůči nim se porovnává upstream) a `templates/{en,de}/…` (překlady). `init` / `sync` vyberou `templates/<jazyk>/<soubor>` podle `project.language` (`pickLanguage`); **soubor, který v jazyce chybí, se vezme z `cs`** (`localizedFiles` v `core/init/plan.mjs`). Bez `project.language` = `cs` (stávající projekt se nemění). Pod `cs` zůstávají v šablonách literály tokenů; překlady používají `{{tokens.<id>}}` z registru `core/protocol/tokens.mjs` (např. `{{tokens.review.fix}}` → `## REVIEW — changes requested`), takže agent píše nadpisy v jazyce projektu. Řetězce, které Teamwain čte doslova a nejsou v registru (`## Rozhodnutí Chatu`, `## Rozšíření rozsahu`, `DISPEČER: neplatný payload`, `mimo-touches:`, `Kontext:`, značky `<!-- … -->`), zůstávají v překladu beze změny.

Každý překlad začíná razítkem `<!-- Translated from templates/cs/<soubor> @ <sha> -->` (SHA = commit, ze kterého se překládalo). `scripts/sync/stamps.mjs` (součást týdenního dorovnání) ohlásí **„en pozadu za cs“**, když se cs zdroj od razítka změnil; po aktualizaci překladu se razítko přepíše na nové SHA. Test `scripts/sync/__tests__/template-parity.test.mjs` hlídá strukturální shodu cs/en: stejné `{{proměnné}}` (en smí přidat jen `tokens.*`), stejné bloky s příkazy (bez komentářů), stejné tokenové nadpisy podle registru.

Přeložené do `en` a `de` jsou všechny (27. 12. 2026).

## Mapa upstream → šablona

Zdroj: `.claude/` v upstream repu (SHA v `UPSTREAM.md`). Test `templates.test.mjs` hlídá proti klonu upstream repa (`npm run parity:tests`), že každý převzatý upstream soubor má šablonu a nic navíc; bez klonu se tento test přeskočí.

| upstream | šablona | poznámka |
|---|---|---|
| `routines/bezpecnostni-hlidka.md` | `templates/cs/routines/bezpecnostni-hlidka.md` | rotace modulů a cesty skeneru jako proměnné |
| `routines/dorovnani.md` | `templates/cs/routines/dorovnani.md` | |
| `routines/hlidka-chatu.md` | `templates/cs/routines/hlidka-chatu.md` | `hlidka-fakta`, `dispatch-chat`, `routine-fire`, `{{teamwainBin}} chat-ok` |
| — (T50c, jen Teamwain) | `templates/cs/routines/hodinova.md` | jedna hodinová úloha; strop `hourlyRoutine.maxWorks` |
| `routines/implementator.md` | `templates/cs/routines/implementator.md` | `claim-input` |
| `routines/nocni-smena.md` | `templates/cs/routines/nocni-smena.md` | |
| `routines/opravar.md` | `templates/cs/routines/opravar.md` | |
| `routines/recenzent.md` | `templates/cs/routines/recenzent.md` | `dispatch-label`, `{{teamwainBin}} chat-ok` / `touches-scope` |
| `routines/revizor-zadani.md` | `templates/cs/routines/revizor-zadani.md` | |
| — (CH5, jen Teamwain) | `templates/cs/connect/connect.md` | `.claude/connect.md`: jak se Claude připojí k projektu; průvodce na něj odkáže, až bude v `wizard/config.json` `claudeInProject: true` |
| `routines/zadavatel.md` | `templates/cs/routines/zadavatel.md` | `dispatch-zadavatel`, `prompt-queue check` |
| `rules/automatizace-schvalovani.md` | `templates/cs/rules/automatizace-schvalovani.md` | `{{teamwainBin}} approval require` |
| `rules/brana-git.md` | `templates/cs/rules/brana-git.md` | |
| `rules/release-vlak.md` | `templates/cs/rules/release-vlak.md` | |
| `rules/testy-skenery.md` | `templates/cs/rules/testy-skenery.md` | |
| `rules/deploy-funkce.md` | `templates/cs/rules/deploy-firebase.md` | jen s adaptérem `firebase`; záležitosti konkrétního projektu vynechány |
| `rules/proverene-weby.md` | `templates/cs/rules/proverene-weby.md` | T104: jen když má projekt `trust.sites` |
| `hooks/session-start.sh` | `templates/hooks/session-start.sh` | install a build jako `{{commands.*}}` |
| `settings.json` | `templates/settings.json` | hook na jiné repo vynechán; `permissions.deny` navíc |

## Příkazy v šablonách

- `{{teamwainDir}}/core/...` – skript Teamwain z **připnuté** kopie (absolutní cesta), nikdy z PR ani z pracovní kopie. U `--sessions claude-routines` je výchozí `/tmp/teamwain`, kam ji cloudová session stáhne hook `session-start.sh` podle pinu (T10i, [`zacatecnik.md`](zacatecnik.md)).
- `{{teamwainBin}}` – CLI Teamwain z téže připnuté kopie (`node {{teamwainDir}}/bin/teamwain.mjs`, jeden zdroj v `core/templates/context.mjs`): `{{teamwainBin}} chat-ok …`, `{{teamwainBin}} approval require …`, `{{teamwainBin}} touches-scope …`.
- Skripty projektu (`scripts/`, `npm run`) se v šabloně nevyskytují, jsou to `{{commands.*}}`.
- Kroky Dispečera (dispatcher, claim-input, hlidka-fakta, routine-fire, dispatch-chat, dispatch-label) jsou v `core/dispatch/` (`bin/claim-input.mjs`, `bin/hlidka-fakta.mjs`); CLI Teamwain se v šablonách volá jako `{{teamwainBin}} <podpříkaz>` (`chat-ok`, `approval require`, `touches-scope`; T2i3 přepsal starý tvar `core/…/bin/*.mjs` a značky `→ #13`).
  Test hlídá, že každý příkaz buď existuje v Teamwain, nebo je takto označen.

## Proměnné

Zdroj hodnot: `config` = `teamwain.config.json`; `data` = data release-train / pr-repair projektu; `derived` = dopočítáno; `vars` = vlastní proměnné projektu, které nejsou v configu (`teamwain.templates.json`, `{ "schemaVersion": 1, "vars": {…} }`, zapíše `teamwain init`). `commands`, `docs`, `names.gateJob`, `prSections` a `ignore` jsou od #13 v `teamwain.config.json` (schéma, výchozí hodnoty).
Proměnná bez výchozí hodnoty je povinná. Tato tabulka se generuje ze `core/templates/variables.mjs`; test hlídá shodu.

| proměnná | zdroj | výchozí | význam |
|---|---|---|---|
| `{{repo}}` | config | **povinná** | `project.repo` (owner/name) |
| `{{defaultBranch}}` | config | **povinná** | `project.defaultBranch` |
| `{{timezone}}` | config | **povinná** | `project.timezone` |
| `{{owner}}` | config | **povinná** | first of `trust.actors` (login of the owner; empty list = error) |
| `{{teamwainDir}}` | vars | **povinná** | ABSOLUTE path of the pinned Teamwain checkout the agent runs scripts from (never from the PR / working copy) |
| `{{teamwainBin}}` | derived | **povinná** | command that runs the Teamwain CLI from the pinned checkout: `node <teamwainDir>/bin/teamwain.mjs` (`chat-ok`, `approval require`, `touches-scope`, …) |
| `{{trustedSites}}` | config | *(prázdné)* | T104: `trust.sites`, the websites the AI reads without asking (comma separated); the rule `proverene-weby.md` exists only when there are some |
| `{{dataPaths}}` | derived | **povinná** | `teamwain.config.json` + every set `files.*` path (what `git archive origin/<branch>` unpacks for `TEAMWAIN_PROJECT_ROOT`) |
| `{{labels.ready}}` | data | `ready-to-ship` | label (release-train / pr-repair data `labels`), default `ready-to-ship` |
| `{{labels.blocked}}` | data | `ship-blocked` | label (release-train / pr-repair data `labels`), default `ship-blocked` |
| `{{labels.needsRebase}}` | data | `needs-rebase` | label (release-train / pr-repair data `labels`), default `needs-rebase` |
| `{{labels.needsHuman}}` | data | `needs-human` | label (release-train / pr-repair data `labels`), default `needs-human` |
| `{{labels.needsChat}}` | data | `needs-chat` | label (release-train / pr-repair data `labels`), default `needs-chat` |
| `{{labels.opravar1}}` | data | `opravar-1` | label (release-train / pr-repair data `labels`), default `opravar-1` |
| `{{labels.opravar2}}` | data | `opravar-2` | label (release-train / pr-repair data `labels`), default `opravar-2` |
| `{{labels.dorovnani1}}` | data | `dorovnani-1` | label (release-train / pr-repair data `labels`), default `dorovnani-1` |
| `{{labels.dorovnani2}}` | data | `dorovnani-2` | label (release-train / pr-repair data `labels`), default `dorovnani-2` |
| `{{names.shipWorkflows}}` | data | `teamwain-ship-workflows.yml` | release-train data `names.shipWorkflows` |
| `{{names.environment}}` | data | `teamwain-workflows` | release-train data `names.environment` |
| `{{names.gateJob}}` | config | `gate` | name of the gate job / runner as it appears in the captain comment and job names |
| `{{files.workQueue}}` | config | `(nenastaveno)` | `files.workQueue` (path; `(nenastaveno)` when not set) |
| `{{files.risk}}` | config | `(nenastaveno)` | `files.risk` (path; `(nenastaveno)` when not set) |
| `{{files.releaseTrain}}` | config | `(nenastaveno)` | `files.releaseTrain` (path; `(nenastaveno)` when not set) |
| `{{files.prRepair}}` | config | `(nenastaveno)` | `files.prRepair` (path; `(nenastaveno)` when not set) |
| `{{files.approvalTiers}}` | config | `(nenastaveno)` | `files.approvalTiers` (path; `(nenastaveno)` when not set) |
| `{{files.gateRisk}}` | config | `(nenastaveno)` | `files.gateRisk` (path; `(nenastaveno)` when not set) |
| `{{files.runtimeSa}}` | config | `(nenastaveno)` | `files.runtimeSa` (path; `(nenastaveno)` when not set) |
| `{{files.publicEndpoints}}` | config | `(nenastaveno)` | `files.publicEndpoints` (path; `(nenastaveno)` when not set) |
| `{{files.conflictAllowlist}}` | config | `(nenastaveno)` | `files.conflictAllowlist` (path; `(nenastaveno)` when not set) |
| `{{files.selfCheck}}` | config | `(nenastaveno)` | `files.selfCheck` (path; `(nenastaveno)` when not set) |
| `{{files.dispatch}}` | vars | `(nenastaveno)` | dispatcher configuration file (→ #54) |
| `{{files.credentials}}` | vars | `(nenastaveno)` | file with the project credentials map (never opened by an agent) |
| `{{files.semgrepBaseline}}` | vars | `(nenastaveno)` | tolerated-findings baseline of the project scanner |
| `{{files.reviewChecklist}}` | vars | (prázdné) | optional review checklist (shadow mode); empty = the point is skipped |
| `{{commands.install}}` | config | `npm ci --ignore-scripts` | install command (lockfile binding, no lifecycle scripts) |
| `{{commands.build}}` | config | `npm run build` | build command |
| `{{commands.check}}` | config | `npm run check` | fast check (what a push runs) |
| `{{commands.checkFull}}` | config | `npm run check:full` | full gate (what a merge needs) |
| `{{commands.regenerate}}` | config | `(žádný příkaz)` | command that regenerates generated files locally |
| `{{installTrees}}` | vars | `.` | directories that have their own install (comma separated) |
| `{{docs.routines}}` | config | `(nenastaveno)` | project doc: how to set the routines up |
| `{{docs.routinesBackground}}` | config | `(nenastaveno)` | project doc: routine rationale and history |
| `{{docs.workflow}}` | config | `(nenastaveno)` | project doc: way of working incl. the REPORT format |
| `{{docs.security}}` | config | `(nenastaveno)` | project doc: security checklist (Bezpečnostní hlídka) |
| `{{docs.codeIndex}}` | config | `(nenastaveno)` | where names of functions / files can be verified (entry point or index) |
| `{{docs.gate}}` | config | (prázdné) | documentation gate before a push; empty = none |
| `{{prSections}}` | config | (prázdné) | PR description sections the project requires (e.g. `## Wiring`); empty = none |
| `{{ignore.titleTags}}` | config | ``[PRACTICE]`` | title tag of practice PRs the routines never touch |
| `{{ignore.numbers}}` | config | `#0` | number(s) of practice PRs the routines never touch |
| `{{protectedRepos}}` | vars | `(žádná další)` | other repositories the routines must never touch |
| `{{sensitiveFiles}}` | vars | `(nenastaveno)` | access-rule files nobody may change in a repair (e.g. rules, indexes) |
| `{{iamPaths}}` | vars | `(nenastaveno)` | permission / account scripts and data nobody may change in a repair |
| `{{endpointPaths}}` | vars | `(nenastaveno)` | directories with public endpoints (risk `contentScope`) |
| `{{endpointMarkers}}` | vars | `(nenastaveno)` | code markers of an endpoint (e.g. `onCall` / `onRequest`) |
| `{{trainPaths}}` | vars | `(nenastaveno)` | code of the release train in the project (a night shift never touches it) |
| `{{trainTestsPaths}}` | vars | `(nenastaveno)` | tests of the release train a workflow repair may touch |
| `{{serverPaths}}` | vars | `(nenastaveno)` | server configuration paths (deny list of the Hlídka) |
| `{{guidePaths}}` | vars | `(nenastaveno)` | guides an agent may adjust when they only reference a changed thing |
| `{{codeownersPath}}` | vars | `CODEOWNERS` | CODEOWNERS file |
| `{{hooksPaths}}` | vars | `.husky/**` | git hook paths (factory guard paths besides `.claude/**` and `CLAUDE.md`) |
| `{{hooksGlobsJs}}` | derived | **povinná** | JS array literal of the globs of `hooksPaths` (for the risk snippet of the Recenzent); an entry that cannot be compared becomes `**` = every change is B |
| `{{hooksPathsJs}}` | derived | **povinná** | `hooksPaths` as a JS string literal that is safe inside `node -e "…"` (for the risk snippet of the Recenzent) |
| `{{generatedPaths}}` | vars | `(nenastaveno)` | generated files with the `generated` conflict strategy |
| `{{securityScanPaths}}` | vars | `(nenastaveno)` | paths unpacked for the endpoint scanner (source roots + registry) |
| `{{securityModules}}` | vars | `(nenastaveno)` | rotation of modules for the weekly deep pass, in order (`**0** a → **1** b …`) |
| `{{securityModuleCount}}` | vars | `1` | number of modules in the rotation |
| `{{approveChannel}}` | derived | **povinná** | `adapters.approve` (the approval channel, `none` or a channel adapter) |
| `{{train.windows}}` | vars | `(nenastaveno)` | deploy windows (times) |
| `{{train.captainSchedule}}` | vars | `(nenastaveno)` | when the captain runs |
| `{{train.hotfixWorkflow}}` | vars | `(nenastaveno)` | hotfix workflow file |
| `{{train.sharedModules}}` | vars | `(nenastaveno)` | shared modules (a PR changing them is titled `[shared]`) |
| `{{rulePaths.git}}` | vars | `["**"]` | JSON list: `paths:` of the rule `brana-git.md` |
| `{{rulePaths.train}}` | vars | `[".github/workflows/**"]` | JSON list: `paths:` of `release-vlak.md` |
| `{{rulePaths.tests}}` | vars | `["**/__tests__/**", "**/*.test.*"]` | JSON list: `paths:` of `testy-skenery.md` |
| `{{rulePaths.approval}}` | vars | `[".claude/routines/**"]` | JSON list: `paths:` of `automatizace-schvalovani.md` |
| `{{rulePaths.deployFirebase}}` | vars | `["functions/**"]` | JSON list: `paths:` of `deploy-firebase.md` (adapter `firebase` only) |
| `{{firebase.projectId}}` | config | **povinná** | `adapterOptions.deploy-firebase.projectId` (adapter `firebase` only) |
| `{{firebase.region}}` | config | **povinná** | `adapterOptions.deploy-firebase.region` (adapter `firebase` only) |
| `{{firebase.discoveryTimeout}}` | config | **povinná** | `adapterOptions.deploy-firebase.discoveryTimeout` (adapter `firebase` only) |
