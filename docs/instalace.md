# Instalace — `teamwain setup`

Průvodce nainstaluje Teamwain do vašeho repozitáře: zeptá se na pár voleb, vypíše, jaké účty budete potřebovat, zapíše soubory (stejně jako `teamwain init`) a na konci spustí `teamwain doctor`. Pak (T6b) nastaví repozitář přes `gh` s vaším přihlášením: štítky, environmenty se schvalovateli, ruleset, tajemství, soubory jako **draft PR** (nikdy push do výchozí větve) a volitelně zkušební issue. Před každým zápisem se zeptá; opakované spuštění nic nemění a nic existujícího nepřepisuje ani nemaže.

```bash
teamwain setup                         # interaktivně (otázky s výchozími hodnotami)
teamwain setup --plan --answers odpovedi.json   # jen vypíše kroky, na disku nic nezmění
teamwain setup --answers odpovedi.json  # bez ptaní (agenti, skripty); soubor JSON nebo přímo JSON
```

Odpovědi (`odpovedi.json`; klíče a hodnoty jsou přesně otázky průvodce, hlídá to test): `projectLanguage` (`en` | `cs` | `de`), `repo`, `owner`, `approvers`, `sessions` (`claude-routines` | `codex` | `github-copilot` | `agent-cli`), `agent` (`codex` | `opencode` | `gemini` | `aider`), `run` (`server` | `actions` | `manual`), `deploy` (`none` | `firebase` | `command` | `pages`), `notify` (`none` | `telegram` | `webhook`), `format` (`slack` | `discord` | `teams` | `json`), `build` (`none` | `codemagic` | `eas`), `trialIssue` (`ano` | `ne`), `chat` (`ne` | `ano`), `language`, `collaborators` (`ne` | `ano`), `packageJson` (`create` | `own`), `installCommand`, `buildCommand`, `checkCommand`, `checkFullCommand`, `design` (`link` | `screenshots` | `brand` | `reference` | `none`), `designDetail`. Ano/ne jde napsat `ano`/`ne` i `yes`/`no`. `projectLanguage` je jazyk projektu, `language` je jazyk vrstvy Chat (jen při `chat` = ano), `approvers` jsou loginy nebo týmy `org/tým` oddělené čárkou, `collaborators` platí jen pro repo organizace. Co chybí, má výchozí hodnotu.

Volby: `--skip-repo-check` vynechá ověření repozitáře (offline); `--no-github` jen zapíše soubory (jako T6a); `--yes` přeskočí potvrzování (nutné bez terminálu); `--secrets-stdin` přečte tajemství ze stdin jako řádky `JMÉNO=hodnota` (hodnota nikdy v příkazu). Vyžaduje přihlášené `gh` (ověřuje se čtením přes REST `gh api user`, ne `gh auth status`); bez přihlášení se nic nezapíše.

## Cloudová session / za proxy

Cloudová session agenta obvykle vede na GitHub přes proxy a omezený token. Průvodce s tím počítá, obchvaty (podstrčení `gh`) nejsou potřeba:

- Přihlášení a repozitář se ověřují přes REST (`gh api user`, `gh api repos/<owner>/<repo>`: existuje + právo admin). GraphQL (`gh repo view`) ani `gh auth status` se nepoužívají.
- Zvládne: soubory, štítky, draft PR a zkušební issue přes REST.
- Co GitHub nebo proxy odmítne (HTTP 403, „not permitted through this proxy“), průvodce nezastaví: krok se uloží jako **ručně** s přesnou stránkou a nastavením v „Zbývá ručně“ (např. environment `teamwain-dispatch` jen pro výchozí větev: `https://github.com/<repo>/settings/environments/new`, ruleset `…/settings/rules`, Actions `…/settings/actions`), ostatní kroky pokračují a návratový kód zůstane 0. Souhrn rozlišuje `Hotovo / beze změny / přeskočeno / ručně / selhalo`; `selhalo` (kód 3) je jen skutečná chyba (HTTP 500, síť, špatná data).
- Typicky zůstává ručně: environmenty, ruleset, Settings → Actions → Access a vydání tagu Teamwain (`docs/vydani.md`). Online doctor na konci ohlásí, že připnutý tag v repu Teamwain chybí.
- Offline `teamwain doctor` existenci tagu ověřit neumí: vypíše info řádek, `teamwain doctor --online` ho ověří.

## Repozitář bez `package.json`

CI Teamwain volá `npm ci --ignore-scripts` a `npm run build` / `check` / `check:full`. Prázdné repo nemá `package.json`, takže by hned po instalaci bylo červené. Proto:

- Repo **bez** `package.json`: průvodce se zeptá (`packageJson`). Výchozí `create` založí minimální `package.json` (`private`, bez závislostí, skripty `build`, `check`, `check:full` jen vypíšou „no checks yet“ a skončí 0) **a** `package-lock.json`, takže `npm ci` zůstává (config se nemění, lockfile je deterministický). Oba soubory jdou do instalačního PR; nahraďte skripty svými příkazy.
- Jiný jazyk / stack: `own` a čtyři příkazy (`installCommand`, `buildCommand`, `checkCommand`, `checkFullCommand`). Jdou do `teamwain.config.json` (`commands`) i do `deploy/local-checks.json`; příkazy se spouštějí bez shellu, takže bez uvozovek (složitější dejte do skriptu).
- Repo **s** `package.json`: nikdy se nepřepíše. Chybí-li mu skript, který volají příkazy Teamwain, výpis `init` i „Co zbývá ručně“ ho jmenují (CI je červené, dokud ho nedoplníte).
- Poslední řádek „Co zbývá ručně“ je jediné povinné kliknutí člověka: sloučit instalační PR (kapitán ještě neběží a mění se jím výchozí větev, takže ho nic nesloučí za vás).

## Teamwain už v repu je / přidání AI později / převzetí projektu

`teamwain setup` poznává stav cíle (`core/setup/detect.mjs`) a větví se:

- **čistý repozitář** (nic z Teamwainu): `init` zapíše všechno, jako dosud.
- **`installed`** (`teamwain.config.json` i `.teamwain/manifest.json`): typicky instalace bez AI (`sessions: none`), kde AI zapínáte později. Průvodce jen doplní, co chybí.
- **`foreign`** (config, manifest nebo `teamwain.templates.json` bez dvojice, nebo soubory, které by `init` zapsal, např. vlastní `.claude/**` a workflowy): ruční nebo starší instalace, projekt s vlastním nastavením. Průvodce ji převezme.

V obou případech platí: **nic existujícího se nepřepíše**, `--plan` výslovně vypíše stav a co by se doplnilo a opakované spuštění nic nemění (`Není co měnit`). Změny jdou jako obvykle do draft PR průvodce, nikdy do výchozí větve.

- **Config:** doplní jen chybějící klíče (`adapters.sessions`, `adapterOptions.<sessions-…>`, `dispatch`, `adapters.notify` / `deploy` / `build`, boti session v `trust`, `files.*`). Existující jinou hodnotu nemění a vypíše ji jako `ponecháno: X (průvodce by dal Y)`; `none` u adaptéru se bere jako „nevybráno“. Stejně pro všechny poskytovatele AI (`claude-routines`, `codex`, `github-copilot`, `agent-cli`).
- **Soubory:** chybějící založí a zapíše do manifestu. Existující soubor shodný s vyrenderovanou šablonou jen zapíše do manifestu (spravuje ho `sync`). **Liší-li se, nechá ho projektu**: manifest ho vede v seznamu `own`, `sync` ho nehlásí jako konflikt a `teamwain doctor` ho ukáže jen jako info.
- **Převzetí vlastního souboru:** `teamwain sync --adopt <soubor>` ho přepíše šablonou a začne spravovat (jen na výslovný pokyn; změnu uvidíte v git diffu / PR). `sync --check --adopt <soubor>` ukáže, co by se změnilo.
- **Datové soubory** (`deploy/*.json`, `REVIEW.md`): chybějící založí, existující nechá.
- **Doctor:** soubory v seznamu `own` nehlídá (`secrets: inherit`, zbylé zástupné hodnoty), jen je vypíše; knihovní workflowy `teamwain-lib-*` také ne.

## Co init založí a co v tom typicky změníte

Vedle configu a workflowů založí `init` výchozí datové soubory Teamwain (`templates/starter/`). Jsou bezpečné: Dispečer jede ve stínu (`shadow`), riziko jen A, jedna session, žádné nasazení. Existující soubor `init` nepřepíše (nechá ho a ohlásí); co v nich změníte, `sync` nepřepisuje ani nehlásí jako konflikt.

| Soubor | Co v něm typicky změníte |
|---|---|
| `deploy/dispatch.json` | Routines (names of your sessions) and the Dispatcher limits; usually the routine list once your sessions exist. |
| `deploy/work-queue.json` | Labels, the header of an issue (`prompt-meta`), limits of parallel sessions and the night shift, paths a session may never touch. |
| `deploy/release-train.json` | Merge / deploy windows and the time zone, which paths always need a human tap (`riskB`). |
| `deploy/risk.json` | Paths and accounts that make a pull request risk B (needs a human review); add the security-relevant folders of your project. |
| `deploy/gate-risk.json` | Which folders are code and which are docs, and which checks each area needs. |
| `deploy/pr-repair.json` | Names of the repair labels (rarely changed). |
| `deploy/approval-tiers.json` | Which steps need which approval level (A merge after review, B needs a human, C owner only). |
| `deploy/local-checks.json` | The commands of your checks (`npm run check`, `npm run check:full`); change them to what your project really runs. |
| `deploy/ruleset.json` | The checks the default branch requires before a merge (the gate stamp stays). |
| `deploy/deps-audit.json` | The folders whose libraries are checked for known holes (each needs its own `package-lock.json`). |
| `deploy/semgrep-starter.json` | What the code rules of `.semgrep/rules/` scan: the whole project except `scanExclude` (built output, libraries). |
| `deploy/approved-ai-addons.json` | AI add-ons (skills) a person approved: folder, source, exact version and fingerprint; empty in a new project. `teamwain addon check <link>` reads an add-on first and prints its line. |

## Přehled instalace: co se stane, kdo co dělá a proč

### 🤖 Průvodce (`teamwain setup`) — dělá sám

- **Štítky issue (prompt, stavy) se založí v repozitáři.** — podle nich se řídí fronta práce. (~1 min)
- **Environmenty (schvalování, dispečer) se založí.** — drží tajemství a schvalovatele mimo repozitář. (~2 min)
- **Ruleset chrání výchozí větev.** — nikdo (ani AI) nemůže obejít review a CI. (~2 min)
- **Na GitHubu je zapnuté skenování tajemství a ochrana při pushi.** — když omylem vložíte API klíč do kódu, GitHub push zastaví dřív, než se klíč zveřejní (pro veřejné repo zdarma). (~1 min)
- **Oprávnění týmu (kdo smí spustit práci) se doplní do konfigurace.** — v organizaci jsou kolegové MEMBER, jinak by jejich issue fronta odmítla. (~1 min)
- **Soubory Teamwain se zapíšou a otevře se draft PR.** — změna jde přes review jako každá jiná. (~3 min)
- **Zkušební issue se založí (nespustí).** — bezpečně vyzkoušíte celý tok na malém úkolu. (~1 min)

### 🧠 AI (Claude (Routines)) — dělá po instalaci

- **AI zvládne zkušební issue (PR sloučen / issue zavřeno).** — důkaz, že celý tok funguje; začněte přepnutím issue do stavu „připraveno“. <https://github.com/<owner>/<repo>/issues>
- **Implementátor: vezme issue ve stavu „připraveno“ a udělá z něj draft PR.** — píše kód v rámci issue (STOP a DO NOT z issue platí), nikdy neslučuje.
- **Recenzent: zkontroluje PR s nízkým rizikem a okomentuje ho.** — druhý pohled před vaším sloučením.
- **Zadavatel: promění váš nápad z formuláře v malé úkoly pro AI.** — popíšete, co chcete, vlastními slovy; je-li nápad nejasný, zeptá se jednou.
- **AI nikdy nic neslučuje a nenasazuje: výsledkem je vždy draft PR a komentář s hlášením.** — slučování a schvalování rizika B zůstává člověku, aby se nic nedostalo do produkce bez vás.

### 👤 Vy — jen to, co AI ani průvodce nesmí nebo nemůže

- **Tokeny a tajemství uložíte do GitHub environmentů (hodnotu napíšete vy).** — bezpečnost: hodnotu nesmí znát ani AI, ani průvodce v logu; jde jen přes skrytý vstup. <https://github.com/<owner>/<repo>/settings/secrets/actions> (~10 min)
- **Máte admin práva k repozitáři a Actions smí běžet.** — oprávnění nastavuje jen vlastník; průvodce je nemůže dát sám sobě. <https://github.com/<owner>/<repo>/settings/actions> (~5 min)
- **Routine pro každou roli vytvoříte v Claude a zapíšete jejich id.** — účet a tokeny Claude patří vám; AI si je nesmí vytvořit sama (`teamwain routines` připraví balíček). <https://claude.ai> (~15 min)
- **Schvalovatelé jsou nastaveni v environmentech.** — schválení je lidské rozhodnutí; bez schvalovatele by se nic nespustilo. <https://github.com/<owner>/<repo>/settings/environments> (~2 min)
- **Sloučíte instalační PR.** — jediné povinné kliknutí: Teamwain ještě neběží, takže ho nic nesloučí za vás. <https://github.com/<owner>/<repo>/pulls> (~1 min)
- **Schvalování změn s rizikem B.** — trvalá povinnost člověka: co zasahuje citlivé části, posuzujete vy. <https://github.com/<owner>/<repo>/pulls>

## Checklist se odškrtává sám (`setup-check`)

`teamwain setup` založí issue „Checklist instalace Teamwain“ (štítek `teamwain:setup`). Od T9h ho po instalaci udržuje workflow `.github/workflows/setup-check.yml` (volá `teamwain-lib-setup-check.yml`), takže se odškrtává i bez spuštění `teamwain doctor`.

- **Kdy běží:** po každém pushi do výchozí větve, ručně (`workflow_dispatch`), při vytvoření / úpravě / smazání štítku repa (událost `label`) a jednou denně v noční úloze (`teamwain-nightly.yml`). Vždy jen z výchozí větve, žádný PR kód.
- **Oprávnění:** jen `contents: read` a `issues: write`, token workflow (`GITHUB_TOKEN`), žádný secret navíc.
- **Co ověří:** to, co token workflow vidí: štítky, `teamwain.config.json`, zkušební issue. Chybějící checklist založí.
- **Co neověří:** environmenty, secrets, ruleset, admin práva, Routines (na to token workflow nestačí). Zůstanou ⚠️ „ověřte ručně“ s URL, **nikdy falešné ✅**; tyto položky se tokenem workflow ani nezkoušejí, aby 404 nevypadalo jako „chybí“.
- **Ruční zaškrtnutí:** u položky, kterou stroj neověří (⚠️), workflow vaše zaškrtnutí zachová a zobrazí ho jako „potvrzeno ručně“ (☑️, počítá se do hotovo x/y). U položek, které ověřit umí, rozhoduje skutečný stav. Ručně spuštěný `teamwain doctor --online --checklist` checklist přepíše podle skutečného stavu (i ruční zaškrtnutí).
- **Samo se vypne:** když je issue zavřené (zavře se samo, jakmile je vše hotovo, nebo ho zavřete vy), job skončí hned, nic nečte ani nepíše a issue znovu neotevře. Znovu zapnete otevřením issue.
- **Selhání zápisu** (např. organizace omezila `issues: write`): job vypíše `::warning::` a skončí zeleně; denní červený běh by lidé brzy přestali číst.

## Instalace bez terminálu (`setup --ci`)

Pro toho, kdo terminál nemá: odpovědi vyplní ve **formuláři issue** a průvodce poběží v GitHub Actions s tokenem workflow (`GITHUB_TOKEN`). Formulář generuje `issueFormYaml(lang)` přímo z otázek průvodce (`QUESTIONS`), takže se s nimi nerozejde; položky mají `id` = klíč otázky.

```bash
teamwain setup --ci --from-issue <N> [--dir P]   # token z GH_TOKEN / GITHUB_TOKEN, repozitář z GITHUB_REPOSITORY
```

V Actions ho spouští složená akce `actions/setup-ci` (vstupy `issue-number`, `github-token`; výstup `summary`; job potřebuje `contents: write`, `issues: write`, `pull-requests: write` a checkout repa).

- **Odpovědi:** tělo issue má tvar `### <název pole>` + hodnota. Pole se přiřadí k otázce podle názvu (česky i anglicky), nikdy se nehádá: neznámá sekce nebo hodnota mimo nabídku = chyba, instalace nic nezmění a chybu napíše do issue. Prázdné pole (`_No response_`) = výchozí hodnota otázky.
- **Bez otázek:** `--yes` je implicitní, formulář nemá `repo` ani `owner` (berou se z repozitáře, ve kterém job běží).
- **Nikdy nezapisuje do `.github/workflows/`:** token workflow to neumí a šablona repa workflowy už obsahuje. `init` proto běží v kopii bez workflowů a přenesou se jen ostatní soubory; pokus o zápis workflow je chyba s vysvětlením.
- **Soubory:** přímo do výchozí větve jen tehdy, když na ní ještě není ruleset ani ochrana větve (nečitelný stav, nebo zamítnutý push = draft PR). Jinak draft PR, který sloučíte vy.
- **Tajemství:** nečtou se ani nezapisují (ani seznam jmen). V checklistu jsou jen kroky „vložte token“ s URL.
- **Co token nesmí** (environmenty, ruleset, Settings → Actions): krok je `ručně` s přesným odkazem, nikdy chyba.
- **Konec:** komentář se souhrnem (🤖 průvodce / 🧠 AI / 👤 vy) a odkazem na checklist (T9g) se přidá do formulářového issue; issue se zavře, když žádný krok neselhal. Spustit instalaci smí jen autor issue s rolí OWNER / MEMBER / COLLABORATOR.

## Jaké účty budete potřebovat

Minimální cesta = GitHub + jedno předplatné AI.

| Účet / přihlášení | Co to je | Kde to založíte | Druh | Kam se uloží | Odhad |
|---|---|---|---|---|---|
| GitHub (vždy) **(nutné)** | Účet s admin právy k repozitáři (štítky, environmenty, secrety, ruleset). | <https://github.com/signup> | přihlášení (preferováno) | lokální přihlášení `gh` | 5 min |
| Claude: předplatné + Routine (práci dělá: claude-routines) **(nutné)** | Předplatné Claude s možností Routines; Routine pro každou roli (implementátor, recenzent) a její token spouštění (`sk-ant-…`) + ID routine (`trig_…`). | <https://claude.ai> | přihlášení + token | prostředí Dispečera na serveru (jména proměnných v `adapterOptions.sessions-claude-routines`) | 15 min |
| ChatGPT s Codexem (práci dělá: codex) **(nutné)** | Předplatné ChatGPT s Codexem; `codex login` na self-hosted runneru (doporučeno), alternativa API klíč OpenAI. Nehodí se pro veřejné repo. Navíc token pro spuštění workflow (`CODEX_DISPATCH_TOKEN`, právo `actions: write`). | <https://chatgpt.com> | přihlášení + token | trvalý `CODEX_HOME` na self-hosted runneru (adresář 700); token spouštění v prostředí Dispečera; pro API klíč environment secret `OPENAI_API_KEY` | 30 min |
| GitHub Copilot (práci dělá: github-copilot) **(nutné)** | Předplatné Copilot (Pro, Pro+, Business nebo Enterprise) s cloud agentem zapnutým pro repozitář + UŽIVATELSKÝ fine-grained token (API instalační token nepřijme). | <https://github.com/features/copilot> | přihlášení + token | prostředí Dispečera, proměnná `COPILOT_ASSIGN_TOKEN` | 20 min |
| Klíč OpenAI (agent Codex) (práci dělá: agent-cli, agent: codex) **(nutné)** | API klíč OpenAI pro agenta z příkazové řádky; navíc token spouštění `AGENT_DISPATCH_TOKEN`. | <https://platform.openai.com/api-keys> | klíč | GitHub environment `agent-session`, secret `AGENT_API_KEY` | 10 min |
| Klíč Gemini (agent Gemini) (práci dělá: agent-cli, agent: gemini) **(nutné)** | API klíč Gemini; navíc token spouštění `AGENT_DISPATCH_TOKEN`. | <https://aistudio.google.com/apikey> | klíč | GitHub environment `agent-session`, secret `AGENT_API_KEY` | 10 min |
| Klíč poskytovatele (agent OpenCode) (práci dělá: agent-cli, agent: opencode) **(nutné)** | API klíč poskytovatele modelu, který OpenCode použije; navíc token spouštění `AGENT_DISPATCH_TOKEN`. | <https://opencode.ai/docs/providers> | klíč | GitHub environment `agent-session`, secret `AGENT_API_KEY` | 10 min |
| Klíč poskytovatele (agent Aider) (práci dělá: agent-cli, agent: aider) **(nutné)** | API klíč poskytovatele modelu, který Aider použije; navíc token spouštění `AGENT_DISPATCH_TOKEN`. | <https://aider.chat/docs/llms.html> | klíč | GitHub environment `agent-session`, secret `AGENT_API_KEY` | 10 min |
| Server pro Dispečera (spouštění: server) **(nutné)** | Linux VPS (např. Oracle Cloud Free) a SSH přístup; Dispečer se k GitHubu hlásí fine-grained tokenem jen pro tento repozitář (viz docs/servery.md). | <https://www.oracle.com/cloud/free/> | SSH přístup | token Dispečera na serveru (root, režim 600); nic z toho nejde do repa | 45 min |
| Telegram bot (oznámení: telegram) | Bot přes BotFather (token) a ID chatu; jeden bot a jeden chat slouží pro oznámení i schvalování. | <https://t.me/BotFather> | token | GitHub secrets / environment `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (a prostředí Dispečera) | 10 min |
| Slack: příchozí webhook (oznámení: webhook, formát: slack) | URL příchozího webhooku (URL je tajemství). | <https://api.slack.com/messaging/webhooks> | token | `NOTIFY_WEBHOOK_URL` (GitHub secret + prostředí Dispečera) | 5 min |
| Discord: webhook kanálu (oznámení: webhook, formát: discord) | URL webhooku kanálu (URL je tajemství). | <https://support.discord.com/hc/en-us/articles/228383668> | token | `NOTIFY_WEBHOOK_URL` (GitHub secret + prostředí Dispečera) | 5 min |
| Teams: příchozí webhook (oznámení: webhook, formát: teams) | URL příchozího webhooku kanálu (URL je tajemství). | <https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook> | token | `NOTIFY_WEBHOOK_URL` (GitHub secret + prostředí Dispečera) | 10 min |
| Vlastní webhook (JSON) (oznámení: webhook, formát: json) | HTTPS adresa vašeho endpointu, který přijme JSON (URL je tajemství). | podle služby | token | `NOTIFY_WEBHOOK_URL` (GitHub secret + prostředí Dispečera) | 5 min |
| Firebase / GCP + Workload Identity Federation (nasazení: firebase) | Projekt GCP a federace identity GitHub → GCP (bez klíčů služebních účtů). Příkazy níže se nespouštějí samy; spustí je člověk a před ostrým použitím je vyzkouší na zkušebním projektu. | <https://console.firebase.google.com> | přihlášení (preferováno) | žádný klíč; jména účtů a provideru jdou do `workflows.*` v configu (to nejsou tajemství) | 60 min |
| Token platformy nasazení (nasazení: command) | Token platformy, jejíž CLI nasazuje (Vercel, Netlify, Cloudflare Pages…); jména proměnných viz docs/adaptery.md. | podle služby | token | GitHub environment `deploy-command` (s požadovanými schvalovateli), secret podle `tokenSecret` | 15 min |
| GitHub Pages (web zdarma na github.io) (nasazení: pages) | Žádný další účet ani token: web se zveřejní z GitHub Actions jen tokenem workflow. Pages se musí jednou zapnout se zdrojem GitHub Actions. | podle služby | přihlášení (preferováno) | nic se neukládá (žádné tajemství) | 2 min |
| Codemagic (build: codemagic) | API token Codemagicu (ID aplikace a workflow nejsou tajemství). | <https://codemagic.io/signup> | token | proměnná `CODEMAGIC_API_TOKEN` (jméno v `adapterOptions.build-codemagic.tokenEnv`) | 10 min |
| Expo (EAS) (build: eas) | Účet Expo (zdarma) a přístupový token. ID projektu (`projectId`) a profil z eas.json nejsou tajemství. | <https://expo.dev/signup> | token | secret `EXPO_TOKEN` v prostředí (environment) repozitáře, ne jako repository secret (jméno v `adapterOptions.build-eas.tokenEnv`) | 10 min |

## Tým

Pracuje na projektu víc lidí? Co nastavit (aktéři, role, schvalování, STOP, přehled `teamwain team`) je v [`docs/tym.md`](tym.md).

## Bezpečnost

Hodnotu tajemství zadáte do skrytého vstupu (bez echa) nebo ji průvodce přečte ze stdin; předá ji `gh secret set <JMÉNO> --env <ENV>` přes stdin, nikdy v argumentech, logu ani v souboru. Přeskočit jde („nastavím později“). Existující tajemství se nepřepisuje.
