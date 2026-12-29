# Vlastní server místo minut GitHubu (např. Oracle Free)

> **Dispečer (tick) si může běžet i bez serveru** — režim `dispatch.mode: actions`, viz oddíl [Tři způsoby, jak spustit Dispečera](#tři-způsoby-jak-spustit-dispečera) dole. Zbytek tohoto dokumentu je o serveru s self-hosted runnery.

Teamwain běží celá na GitHub Actions. Placené minuty se dají šetřit vlastním (i bezplatným, např. Oracle Cloud Free) Linuxovým serverem se self-hosted runnery. Server je **volitelný**: bez něj nic z tohoto nemusíš dělat a vše běží jako dřív.

## Co kde běží

| role | klíč v `teamwain.config.json` | co smí běžet | server? |
|---|---|---|---|
| řídicí joby (guard, plan, report, souhrny) | `runners.control` | joby bez kódu z PR | ano (řídicí runner) |
| brána (testy PR) | `runners.gate` | kód z PR, **bez tajemství** | ano (JIT pool) |
| nasazení | `runners.deploy` | přihlášení do cloudu | jen vlastní uživatel a runner, nikdy sdílený s bránou |
| lehké / ostatní hostované joby | `runners.light` (výchozí `ubuntu-slim`), `runners.hosted` (výchozí `ubuntu-24.04`) | joby s environmentem a tajemstvím, objekty PR, dlouhá čekání | **ne — jen GitHub-hosted štítky** |

**Malý stroj.** Minuta `ubuntu-slim` stojí třetinu, stejné odeslání do hlavní větve vyšlo 2,4× levněji. V `runners.control`, `hosted` a `deploy` (tak to má nový projekt) znamená: krátké úlohy na malém, dlouhé a stavba appky samy na `ubuntu-24.04`; seznam s důvody je `core/runners/job-sizes.mjs`. Brána zůstává na velkém: stojí stejně a čeká se na ni 3,5× kratší dobu. Existujícímu projektu to `sync` jen nabídne. Jiný hostovaný štítek (např. `ubuntu-latest`) platí 1:1. `teamwain doctor` (kontrola `runners`) odmítne štítek self-hosted nebo vlastní štítek: job s tajemstvím nebo kódem z PR nesmí na sdílený server (seznam jobů a důvodů: `core/runners/hosted-allowlist.mjs`, převzato z upstreamu). Doctor hlídá i to, že každý z těchto jobů bere runner z klíče a že lehký job má `timeout-minutes` ≤ 15 (strop `ubuntu-slim`).

Přehled jobů a klíčů: `light` = b-request (request), batch (verify, prepare, push_wf), newfn-request (request), review-record (record), ship-one (verify, prepare, prepare_wf), ship-workflows (verify, merge, merge_r1, merge_r2, close), unblock-on-push (unblock, ready); `hosted` = b-tap (tap, captain), batch (finish), brake-train (brake), codex-session (prepare, claim, publish), flake-hunt (report), hotfix (hotfix), newfn-tap (tap, run), ship-one (await_wf). **Audit minut (#629).** `templates/workflows/minutes-audit.json` má řádek pro každou šablonu: cron, použité `__RUNS_ON_*__` a třídu. `server` = jde na server uživatele, když ho má (`runners.*`), jinak běží na GitHubu jako dřív. `worker` = `schedule:` má nahradit Worker cron Dispečera. `github` = musí zůstat hostovaně (tajemství nebo nasazení), s důvodem. Bez serveru se uživateli nic nevnucuje; test `minutes-audit.test.mjs` jen zabrání tomu, aby přibyl cron bez řádku (strop 17 šablon se `schedule:`).

Soukromé repo platí minuty Actions za každý job na runneru od GitHubu (veřejné repo a self-hosted = 0). `teamwain doctor` (kontrola `runners-cost`) a `setup` u soukromého repa vypíšou hrubý odhad minut a USD pro `runners.gate` / `control` / `deploy`; viditelnost čtou z `project.private` (`setup` ji zapíše z GitHubu, bez klíče doctor jen poradí ho nastavit), ceny a předpoklady jsou konstanty v `core/runners/cost-guard.mjs`, joby z allowlistu se nepočítají, macOS se nepočítá (je dražší). Varování zmizí, jakmile ty tři klíče míří na self-hosted štítky (návod níže). **Změřeno 28. a 29. 12. 2026** (soukromá cvičná appka, 0.8.0 a zkušební 0.9.0): jedna část appky ≈ 25 účtovaných minut (5 stavba a kontrola, 20 sloučení), skutečné práce asi 6,5; odeslání do hlavní větve = 11 jobů. Rozdíl dělá zaokrouhlení každého jobu na celou minutu. Měsíce jsou výpočet z jedné naměřené části. Měsíčně: klid ≈ 45, jedna část denně ≈ 600, tři ≈ 1 700, pět ≈ 2 800. Limit je společný pro celý účet nebo organizaci. Když tenhle projekt sám spotřebuje 80 %, noční souhrn založí jeden úkol za měsíc; bez klíče `plan` v datech vlaku (`free`, `pro`, `team`, `enterprise`) počítá s Free.

## Nejrychlejší cesta: jeden runner jen pro CI

Chceš jen přestat platit minuty za CI? Stačí jeden obyčejný runner, bez JIT poolu a bez firewallu. Ověřeno na ARM64; x64 stejným postupem.

1. **Uživatel a runner.** Jako root `useradd -m twci`; architektura z `uname -m` (`aarch64` → `arm64`, `x86_64` → `x64`), verze z `api.github.com/repos/actions/runner/releases/latest`; balíček rozbal do domovské složky uživatele `twci`.
2. **Registrace.** Token jen ze stránky *Settings → Actions → Runners → New runner*; zadej ho přes `read -rs TOKEN` (nikdy do historie shellu) a spusť `./config.sh --unattended --url <repo> --token "$TOKEN" --labels <štítek>`.
3. **Služba.** Jako root nespouštěj nic ze složky runneru (ani `svc.sh`): `twci` ji může přepsat. Jako `twci` v ní `cp bin/runsvc.sh runsvc.sh`; jako root sám napiš `/etc/systemd/system/<jednotka>.service` (`[Unit]`: `After=network-online.target`; `[Service]`: `User=twci`, `ExecStart=<složka>/runsvc.sh`, `WorkingDirectory=<složka>`, `KillMode=process`, `TimeoutStopSec=5min`; `[Install]`: `WantedBy=multi-user.target`), pak `systemctl daemon-reload && systemctl enable --now <jednotka>`; limity `systemctl set-property <jednotka> CPUWeight=50 MemoryMax=2G`. Kroky 1–3 udělá za tebe skript z [instalace jedním příkazem](server-jednim-prikazem.md).
4. **Přepnutí CI.** Proměnná repa `CI_RUNS_ON` = `["self-hosted","<štítek>"]` (Settings → Variables). Zpět: proměnnou smaž.
5. **Dvě poučení z ostrého běhu.** Starý `pip` na Ubuntu 22.04 ARM nenainstaluje `actionlint-py` — nejdřív `python3 -m pip install -U pip`. Testy po sobě nechávají soubory v `/tmp`, proto mají testy a brány (ne nasazovací joby na `runners.deploy`) na vlastním serveru `TMPDIR` pod `RUNNER_TEMP`, i když runner z instalačního skriptu používá `~/tmp`; JIT pool má vlastní složku a maže ji sám. **Plný disk** (pod 2 GB nebo 100 000 inodů job jen varuje `The disk of this runner is almost full`, pod 200 MB nebo 5 000 inodů skončí s `The disk of this runner is full`): `df -h`, `df -i`; bez běžícího jobu smaž jen soubory uživatele runneru (`sudo -u <uživatel> find /tmp -mindepth 1 -user <uživatel> -mtime +1 -delete`, stejně jeho `~/tmp`), nic cizího.
6. **Hranice.** Tento runner je jen pro CI repa **bez tajemství**. Brány PR a řídicí joby patří na JIT pool níže.

## Postup

1. **Server.** Linux (Ubuntu 22.04+, systemd ≥ 247), root, `python3`, `curl`, `iptables`/`ip6tables`, Node ≥ 20 mimo `/home`. Egress firewall s řetězci pro uživatele jobů a systemd slice `teamwain-ci.slice` s limity (jména jsou v konfiguraci; slice a firewall si zakládáš sám — šablona je jen vyžaduje, bez firewallu pool nespustí job).
2. **Konfigurace.** V `teamwain.config.json` přidej `"servers": { "runnerPool": {}, "ctlRunner": {} }` (každá sekce zvlášť; hodnoty mají neutrální výchozí, viz schéma `servers.*`). Doporuč `runnerPool.mode: "shadow"` (jen loguje). `runnerPool.repos` je výchozí `project.repo` se štítkem `teamwain-ci`; `ctlRunner.label` = štítek řídicího runneru.
3. **Render.** `teamwain sync` (nebo `runInit({ runners: true })` při založení) vytvoří `deploy/server/runner-pool/` a `deploy/server/ctl-runner/`. Příznak `teamwain init --runners` existuje (`bin/teamwain.mjs`, test `bin/__tests__/cli.test.mjs`); `teamwain sync` ho nepřijímá.
4. **Runnery v GitHubu.** Tokeny (fine-grained, jen tento repozitář): *Administration: write* (JIT runnery) a *Actions: read*; ulož je root 600 do `<configDir>/factory-token`. Runner volí jen štítky z konfigurace.
5. **Instalace** (člověk, `sudo`, nejdřív `--dry-run`): `install.sh` v obou adresářích; ověří soubory proti git blob id zadaného commitu (`--sha`, `--expected`), nainstaluje, zapne jednotku. Pool nejdřív v `shadow`, pak `live`. Nic z toho se nespouští samo ani z testů (žádná síť, žádný systemd).
6. **Přepnutí jobů.** Až runnery fungují, nastav `runners.control` (např. `["self-hosted","Linux","teamwain-ctl"]`) a `runners.gate`, `teamwain sync`, spusť `teamwain doctor`. `gate` ≠ `control` ≠ `deploy` (jiný uživatel / host).
7. **Zpět.** Vrať `runners.*` na hostované štítky a `teamwain sync`; `install.sh --uninstall` odstraní jednotky.
8. **Server s jiným poolem (např. ARM64 sdílený se druhým projektem).** Všechna jména musí být jiná: `unitPrefix`, `jobUser`, `slice`, `prefix`/`stateDir`/`configDir`/`runtimeDir`, `firewallUnit`, `egressChains`, štítky. Slice dej pod `-.slice` s nižším `CPUWeight` než druhý pool a se stropem paměti, `totalMax: 1`. Firewall render nevytváří: napiš vlastní jednotku s řetězci z konfigurace (bez sdíleného DNS druhého poolu). `baseLabels` přepiš na architekturu serveru (výchozí obsahuje `X64` i `ARM64`). Příklad s příkazy po dávkách: `docs/rozhodnuti/T68-runner-aif.md`.

## Hranice důvěry (pevně, ne konfigurace)

- Pool **nikdy** neobslouží štítek řídicího ani nasazovacího runneru (`ctlLabel`, `deployLabel` jsou povinné; bez nich pool nevznikne) ani štítek mimo `baseLabels` + štítky repa; porovnání bez ohledu na velikost písmen.
- Každý job běží pod vlastním jednorázovým uživatelem v transientní jednotce, JIT konfigurace jen v prostředí, token jen přes stdin a jen root.
- Hook řídicího runneru je allow-list (repo, výchozí větev, dvojice soubor workflow + událost; `pull_request*` nikdy). Další dvojice jen v datech projektu: `servers.ctlRunner.extraAllow`. Seznam na serveru se sám neaktualizuje: když `sync` změní `hook-job-started.sh`, pusť `install.sh` řídicího runneru znovu (ve verzi 0.9.0 přibyla noční úloha `teamwain-nightly.yml`).
- Brána na vlastním serveru: viz `docs/rozhodnuti/BRANA-RUNNER.md` (jednorázový runner, jiný uid, root-owned Node, bez tajemství).

## Časovač vlaku a pulse (T4b)

Obojí je **volitelné** a běží z kódu snapshotu Dispečera (`server.prefix` + `packageDir`), proto obě sekce vyžadují `server` v konfiguraci. Bez sekcí `servers.releaseTimer` / `servers.pulse` se nerenderuje nic a vše běží jako dřív.

**Časovač vydání** (`servers.releaseTimer`, výchozí `enabled: false`). Systemd časovače na serveru spouštějí kapitána (hodinový slot v minutě `captainSlotMinute`), okno nasazení (`windowHours`) a událostního kapitána (`captainEventMinutes`) přes `workflow_dispatch`; GitHub `schedule:` nespouští nic. Postup:

1. `servers.releaseTimer: { "enabled": false }` + `server` → `teamwain sync` vytvoří `deploy/server/release-timer/` (sedm jednotek, `install.sh`, README). Cron v `captain.yml` / `window.yml` zůstává, nic se nemění.
2. Token (fine-grained, jen tento repozitář, *Actions: write*) root/uživatel časovače, mode 600, do `<configDir>/token`. Uživatel časovače **nesmí** být uživatel runneru ani zakázaný uživatel (`forbiddenUser`).
3. `install.sh --dry-run`, pak instalace člověkem (`sudo`). Časovač si ověř v logu jednotek.
4. Teprve potom `enabled: true` + `teamwain sync`: workflow `captain.yml` a `window.yml` se vyrenderují **bez** bloku `schedule:` (značky `TIMER-CRON-BEGIN/END`). `teamwain doctor` hlásí chybu `release-timer-cron`, pokud je časovač zapnutý a cron zůstal, a varování `release-timer-hours`, když `windowHours` nepokrývá hodinu z `windows.deploy`.
5. Zpět: `enabled: false` + `teamwain sync` (cron se vrátí), `install.sh --uninstall`.

Oznámení o selhání jednotky jdou jen přes adaptér `notify` (přihlašovací údaje z `EnvironmentFile=-<notifyEnvFile>`, výchozí `<configDir>/dispatch.env`).

**Pulse** (`servers.pulse`, výchozí `enabled: true`, jen pozorování). Jednotka `…-pulse-probe` po deseti minutách zapíše do deníku, zda kapitán, okno, tap a rutiny Dispečera běžely v rytmu (`ok|pozde|mrtvy|neznamy`); nic neřídí a neoznamuje. Čte stav Dispečera jen pro čtení (`BindReadOnlyPaths`), má vlastní `StateDirectory`. Instalace ručně dle `deploy/server/pulse/README.md` (bez `install.sh`; čtení tokenu `githubTokenFile`, strop `maxApiCalls`, retence `retentionDays`).

**Zpráva o čekání runnerů** (`core/runners/wait-report-cli.mjs`): výchozí repo = `project.repo`, bez sítě v testech.

Příznaky `teamwain init --release-timer` / `--pulse` jsou zatím jen programové (`runInit({ releaseTimer, pulse })`); v `bin/teamwain.mjs` chybí (`bin/` není v `touches` zadání #149) — navazující zadání.

## Tři způsoby, jak spustit Dispečera (T6c)

`dispatch.mode` v `teamwain.config.json` říká, kdo spouští `teamwain dispatch tick` (hledání práce a start sessions). Právě jeden z nich; doctor (`dispatch-mode`) odmítne `actions` spolu se sekcí `server` i nainstalovaný `dispatch-tick.yml` mimo režim `actions`.
`teamwain init --dispatch actions|server|manual` zapíše volbu (`server` přidá i sekci `server`). Rozhodnutí a protokol stavu: `docs/rozhodnuti/T6c-dispecer-actions.md`.

| | **server** (`dispatch.mode: server`) | **actions** (`dispatch.mode: actions`) | **manual** (`dispatch.mode: manual`) |
|---|---|---|---|
| Co spouští tick | systemd časovač každých 15 min (:03, :18, :33, :48) | naplánovaný workflow `dispatch-tick.yml`, `dispatch.actions.cron` (výchozí `*/15 * * * *`, UTC) | nic; spustíš `teamwain dispatch tick` sám |
| Náklad | vlastní server (Oracle Free = 0 Kč); minuty Actions nic | minuty Actions: ≈ 2 900 běhů / měsíc při 15 min × 1–2 min = **2 900–5 800 min**; Free 2 000, Pro/Team 3 000, veřejný repozitář a self-hosted runner 0 (tabulka podle cronu: rozhodnutí T6c) | 0 |
| Rychlost reakce | tick do 15 min; příkazy bota do 1 min | tick do `cron` + zpoždění GitHubu (typicky minuty, ve špičce víc); minimum 5 min | podle toho, kdy to spustíš |
| Příkazový kanál bota (`/pause`, `/limit`, `/strop`, `/veto`) | ano (jednotka `-dispatch-bot`, každou minutu) | **ne** (žádný proces mezi běhy; pozastavení = `dispatch.actions.mode: shadow` commitem nebo zakázání workflow) | ne |
| Podpis Recenzenta B (démon s klíčem) | ano | **ne** (kód Recenzenta B se nevydá, B se spouští jen s `chat-ok`) | ne |
| Měření týdenního využití (sonda `-dispatch-usage`) | ano | **ne** (hlídání tokenů počítá jen z ledgeru) | ne |
| Pulse (mrtvý muž), časovač vlaku, runner pool, řídicí runner | ano (volitelně, oddíly výše) | **ne** — to jsou serverové věci; vlak běží dál na `schedule` v `captain.yml` / `window.yml` | ne |
| Stav mezi běhy | disk serveru | `actions/cache` + marker; po ztrátě **shadow, dokud člověk nespustí workflow s `confirm_state=true`** | disk, kde to spouštíš |
| Tajemství sessions / notify | soubory v `<configDir>` (600) | environment secret `TEAMWAIN_DISPATCH_ENV` (řádky `dispatch.env`), volitelně `TEAMWAIN_DISPATCH_GITHUB_TOKEN` | proměnné prostředí |
| Přepnutí na ostro | soubor `dispatch-mode` = `live` | `dispatch.actions.mode: live` (commit) + jednou `confirm_state` | `dispatch-mode` |

### Instalace režimu `actions`

1. `teamwain init --dispatch actions` (nebo ručně `"dispatch": { "mode": "actions" }`), nastav `files.dispatch` (data Dispečera: Routines, limity) a `adapters.sessions`.
2. V repozitáři vytvoř GitHub environment `teamwain-dispatch` (jméno: `dispatch.actions.environment`) a v něm secret `TEAMWAIN_DISPATCH_ENV` — řádky `NAME=value` (id a tokeny Routines podle `adapterOptions`, přihlašovací údaje notify), stejný obsah jako `dispatch.env` na serveru, jedna hodnota na řádek. Doporučeno i `TEAMWAIN_DISPATCH_GITHUB_TOKEN` (fine-grained PAT jen tento repozitář: Issues write, Pull requests / Contents / Actions / Statuses / Checks read) — bez něj štítky zapsané workflow nespustí další workflowy.
3. `teamwain sync` vykreslí `.github/workflows/dispatch-tick.yml` (i s `schedule`; šablona `teamwain-start` ho nese bez cronu a bez tohoto kroku se nespouští sám); `teamwain doctor --online` ověří prostředí a secret.
4. Spusť workflow jednou ručně s `confirm_state=true` (první stav neexistuje, bez potvrzení běží tick jen jako shadow). Pak běží sám podle cronu; `dispatch.actions.mode` je `shadow`, dokud ho v commitu nepřepneš na `live`.
5. Interval a minuty: `dispatch.actions.cron`. Soukromý repozitář na Free/Pro/Team: `*/30 * * * *` nebo pracovní okno (např. `*/15 5-19 * * 1-5`), jinak limit minut přeteče.
6. Zpět na server: `dispatch.mode: server` + sekce `server`, smazat `dispatch-tick.yml` (`teamwain sync`), doctor musí být bez chyby `dispatch-mode`.
