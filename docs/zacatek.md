# Začátek v novém projektu (10 kroků)

Předpoklad: Node 22, `git`, GitHub repozitář projektu. Příkazy běží lokálně, **nic z toho nevyžaduje tajemství** – do configu patří jen *jména* secretů.
Podrobnosti o šablonách: `docs/sablony.md`, `templates/README.md`, `templates/workflows/README.md`.

1. **Připni Teamwain.** Naklonuj `teamwain/teamwain` na verzi (tag nebo SHA), kterou chceš používat, mimo projekt (např. `/srv/teamwain`). Rutiny z ní spouštějí skripty, nikdy z PR.
2. **Přepni se do projektu** (čistá větev, `git status` bez změn): `cd /cesta/k/projektu`.
3. **Nanečisto:** `node /srv/teamwain/bin/teamwain.mjs init --repo owner/name --teamwain-dir /srv/teamwain --dry-run` – vypíše, co by vzniklo. Pro nasazení přes Firebase přidej `--adapter-deploy firebase`.
4. **Ostře:** stejný příkaz bez `--dry-run`. Vznikne `teamwain.config.json`, `teamwain.templates.json`, `.claude/…`, `.github/workflows/…` a `.teamwain/manifest.json`. Existující soubor se nikdy nepřepíše (exit 1, nic se nezapíše) – u projektu, který už něco z toho má, použij `sync` (krok 8).
5. **Uprav `teamwain.config.json`:** `trust.actors` (kdo smí schvalovat), `adapters`, `runners`, `commands` (instalace, build, kontrola), `docs`, `workflows` (jména secretů a proměnných). U adaptéru `firebase` nahraď zástupné hodnoty (`adapterOptions`, `workflows.wifProvider`, `deployerSa`, `dotenvLine`, `liveEnvDefaults`).
6. **Založ datové soubory,** na které config ukazuje v `files.*` (fronta, riziko, vlak, …); vzory jsou v `examples/`. Soubory, které config pojmenuje, jsou řídicí (změna = riziko B).
7. **Doplň `teamwain.templates.json`** (`vars`) o proměnné, které config nemá (cesty `trainPaths`, `securityScanPaths`, `rulePaths.*` …). Seznam a výchozí hodnoty: tabulka v `docs/sablony.md`.
8. **Zkontroluj:** `node /srv/teamwain/bin/teamwain.mjs sync --check` – 0 = vše sedí; chybějící proměnná se vypíše celá najednou (exit 2). Potom `node /srv/teamwain/bin/teamwain.mjs doctor` – čte projekt a nic nezapisuje; chyba (✗) = exit 1, varování (!) se jen vypíše. Hlídá bránu (hosted / self-hosted), `workflowTapFiles`, umístění balíku Teamwain mimo projekt, pin, zástupné hodnoty `init`, jména secretů a rozjeté šablony. S `--online` (token v proměnné pojmenované v `doctor.tokenEnv`, výchozí `GH_TOKEN`) navíc jen čtením GitHub API ověří ruleset tagů `v*`, required reviewers prostředí rollbacku hostingu, secrety jen v environmentu (jen jména) a existenci tagu pinu; `--json` dá strojový výstup.
9. **Nastav GitHub:** secrety a proměnné podle jmen z configu, environmenty (`factory-secrets`, `teamwain-workflows`), ochranu větve (`npm run ruleset`), pak commit a PR s vygenerovanými soubory. Pin `@vX` ve workflow musí odkazovat na existující tag nebo SHA Teamwain.
10. **Udržuj:** po nové verzi Teamwain `sync --ref <nový tag>` (změněné soubory jen nahlásí, neuspořádané vlastní úpravy zůstanou); `sync --check` patří i do CI projektu.

Volba `agent` v configu (`claude` výchozí, `agents-md`, `both`; `init --agent …`): `agents-md` místo `.claude/**` vyrenderuje jeden `AGENTS.md` (pravidla + routines) pro jiné AI agenty, `both` obojí. Přepnutí hodnoty a `sync` soubor doplní, staré soubory jen nahlásí jako `orphan` a nesmaže.

Co `init` nedělá: nezakládá datové soubory (krok 6), neposílá nic na síť, nesahá mimo `--dir` (symlink ven = chyba) a nespouští `doctor` (samostatný příkaz, krok 8).
