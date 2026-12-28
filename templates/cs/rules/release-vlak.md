---
paths: {{rulePaths.train}}
---
# Release train
- 🚂 **Release train:** nasazení jsou okna ({{train.windows}}, {{timezone}}); kapitán sloučení běží podle `{{train.captainSchedule}}`. Hotfix kdykoli ručně ({{train.hotfixWorkflow}}) — jen při rozbité produkci nebo kvůli bezpečnosti; jinak změna počká na okno.
- 🔴 **Cloud PR NIKDY nesloučí sám.** Postup: draft PR → vlastník (nebo Chat na jeho pokyn) dá štítek `{{labels.ready}}` → kapitán ho sloučí v nejbližším okně. Štítky `{{labels.ready}}` a `{{labels.blocked}}` cloud session nedává ani nesundává.
- **PR, který mění sdílený modul** (`{{train.sharedModules}}`), má v titulku **`[shared]`**. Kapitán podle toho řadí (sdílené nakonec, nejvýš 1 na okno) a hlídá to i podle souborů.
- **`[docs-skip] <důvod aspoň z 5 slov>` patří do titulku PR** (squash commit ho pak má v předmětu). Má-li ho commit a titulek ne, kapitán ho doplní.
- **PR, který mění `.github/workflows/`**, kapitán nedá do slotů: po slotech ho pustí bránou a místo sloučení pošle schvalovacímu kanálu ({{approveChannel}}) tlačítko Schválit; sloučí ho až workflow `{{names.shipWorkflows}}` po klepnutí vlastníka (environment `{{names.environment}}` jen z výchozí větve, token s právem workflows jen v kroku sloučení, nikdy v bráně). Bez environmentu = odloženo s komentářem.
- **PR s rizikem B** (po zapnutí `riskB.requireTap`): do slotů nejde bez klepnutí vlastníka. Kapitán ve slotech `riskB.tapSlots` a při ostrém ručním běhu pošle JEDNU zprávu, klepnutí zapíše workflow `b-tap`, a jen success status `release-train/b-approval` s platným `ok=` na přesné hlavě pustí PR dál. Hodinový slot mimo `tapSlots` žádost neposílá. Cloud session štítky ani status nezapisuje.
- **Opravu brány nekopíruj do jiného PR** — po sloučení originálu vznikne konflikt (HTTP 422 při update větve) · počkej na sloučení originálu a pak merguj výchozí větev; opravu blokovaného PR dělá jeho původní session.
- Změníš-li kapitána, aktualizuj golden snímek jeho workflow v testech projektu.
