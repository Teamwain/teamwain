# Instalace bez terminálu — šablona repa „teamwain-start“ (T10b, #252)

Fáze 1 „instalace jako appka“. Začátečník nemá terminál: klikne **Use this template**, vyplní formulář (3 otázky) a zbytek udělá GitHub Actions přes `actions/setup-ci` (#251). Tahle stránka je pro toho, kdo šablonu **vydává a obnovuje**. Návod pro začátečníka je `README.md` (en) a `README.cs.md` v samotné šabloně (zdroj: `templates/template-repo/`). Průvodce instalací bez GitHub UI (T28c, #467) má backend v `worker/` (T28d, #468): repo ze šablony založí uživatel sám na `github.com/new`, aplikaci nainstaluje jen na to repo (i soukromé: krok 2 se ukáže hned po založení a repo vybere člověk; aplikaci s přístupem ke všem repům průvodce nepustí dál; soukromé repo nemá na bezplatném GitHubu náhled ani pulpit, T43); backend otevře toto instalační issue; průvodce má tři kroky (T100b, #1118): nápad bez přihlášení, projekt (název navrhne z nápadu) a Claude; instalace se spustí sama, jakmile je aplikace v projektu, a na druh appky, zařízení ani hodiny se neptá (výchozí: webová appka, počítač i telefon, kdykoli; změna pod **Upřesnit**); rozdělané odpovědi drží prohlížeč nejvýš 7 dní, po spuštění instalace s nimi i jméno účtu na GitHubu, který ji spustil (nikdy přihlášení ani kód); cesta Claude od T50b žádné tajemství neukládá (poslední krok je tlačítko **Otevřít Claude**, odkaz `claude.ai/new?q=…` se zprávou, kterou Claude provede v chatu: připojí repo `add_repo`, vytvoří hodinovou úlohu `teamwain-<repo>` na Sonnet, potvrdí připojení značkou v instalačním issue (průvodce ji pozná hned; vidí-li chat jiné připojené aplikace než GitHub nebo zápis nevyjde, značku nenapíše a doplní ji první běh úlohy, která smí pracovat) a teprve pak úlohu jednou spustí, i když značku nenapsal; zadání úlohy je `.claude/routines/hodinova.md` z T50c); zřízení a nasazení popisuje `worker/README.md`.

## Co je v šabloně a co ne

| Je v šabloně | Proč |
|---|---|
| `.github/workflows/*.yml` (volající workflowy začátečnického profilu) | `init` nikdy nepíše do `.github/workflows/` v `--ci` (token workflowu to neumí), takže je musí mít šablona |
| `.github/workflows/teamwain-bootstrap.yml` | spustí `actions/setup-ci` pro issue z formuláře (`on: issues: opened, edited` + ruční `workflow_dispatch` s číslem issue; úprava ještě otevřeného issue = oprava chyby formuláře, hotové zavřené issue se znovu nespustí) |
| `.github/ISSUE_TEMPLATE/teamwain-start.yml` | formulář „Install Teamwain“ / „Instalace Teamwain“ / „Teamwain installieren“ (název podle jazyka šablony, README ho cituje přesně): `issueFormYaml(lang, …)` z #251 zúžený na 3 otázky (jazyk, další schvalovatelé, zkušební issue) |
| `.github/ISSUE_TEMPLATE/new-idea.yml` | volný text „Co má appka umět?“ (štítek `teamwain:idea`) |
| `README.md`, `README.cs.md` | 4 kroky, kdo co dělá a proč, omezení fáze 1 |

**Není v šabloně:** `teamwain.config.json`, manifest, routines, pravidla, data (`deploy/*.json`), `package.json`. Závisí na jméně repa nebo na cestě k Teamwain (ověřeno vykreslením, viz níže) a stagovaný `init` v `--ci` existující soubor nepřepíše (vidí konflikt), takže je zapíše až bootstrap.

## Proč se workflowy v šabloně shodují s tím, co vykreslí `init`

Bootstrap zapíše config s `workflows.repoRef: "github.repository"` (T10b0, #261; `setup --ci` ho nastavuje vždy: workflowy nepíše, má je šablona). Pak `init` vykreslí `repo:` ve volání reusable workflowů jako `${{ github.repository }}`, takže workflowy neobsahují jméno repa a `teamwain sync --check` po instalaci hlásí 0 změn. `teamwain template build` to **dokazuje vykreslením**, ne důvěrou: začátečnický profil vykreslí třikrát (jiné repo + owner + cesta k Teamwain; druhý jazyk) a do šablony vezme jen workflowy, které jsou ve všech vykresleních stejné. Liší-li se některý, build skončí kódem 1 se jménem souboru a nic nezapíše.

## Vydání a obnova šablony

Předpoklady: repo šablony založí Chat (build žádné repo nevytváří); v jeho Settings je zapnuto **Template repository**.

1. Vyber **tag Teamwain**, na který se šablona připne. Musí už existovat v `teamwain/teamwain` (viz [`vydani.md`](vydani.md)) a obsahovat `actions/setup-ci` (#251) a pojistku proti forku (#261), jinak každý workflow nového repa spadne. **Tag `v0.1.0` je starší než oba**, vydej novou verzi.
2. Naklonuj repo šablony do prázdné složky, smaž vše kromě `.git`.
3. Z repa Teamwain:

   ```bash
   npm ci
   npm run template:build -- --out ../teamwain-start --lang en --ref vX.Y.Z   # --ref vynech = verze z package.json
   ```

   `--out` musí být nová, prázdná složka nebo složka jen s `.git`; nic existujícího se nepřepisuje. Výstup vypíše seznam souborů a upozornění na tag.
4. V repu šablony zkontroluj `git diff`, commitni a pushni (jen Chat / Filip, ne session).

Každé vydání Teamwain (nový tag) = nový build šablony. Už vytvořená repa se tím **nemění** (zkopírovala si soubory v okamžiku „Use this template“). Jazyk: `--lang` určuje jazyk formuláře (předvybraný jazyk projektu), `README.md` a název formuláře; druhý README je `README.<jiný jazyk>.md`. Jeden běh = jedna šablona; chceš-li dvě repa (en a cs), spusť build dvakrát do dvou složek.

## Kde routines hledají Teamwain (T10i, #280)

Routine běží v cloudové session, která nevidí ani počítač, kde proběhl `init`, ani runner, kde běží `setup --ci`. Proto je u `--sessions claude-routines` výchozí `teamwainDir` **vždy** `/tmp/teamwain` (jeden zdroj `core/init/teamwain-dir.mjs`), ať `init` běží lokálně nebo v `--ci`; vykreslené routines, hook, nastavení i `teamwain.templates.json` jsou stejné, takže `sync --check` po bootstrapu hlásí 0 rozdílů. Výslovné `--teamwain-dir` má přednost; ostatní druhy sessions mají výchozí cestu k balíčku jako dřív. Už nainstalované projekty se nemění (cestu nesou v `teamwain.templates.json`). Složku naplní `.claude/hooks/session-start.sh` při startu cloudové session: `git fetch --depth 1` přesně té verze, která je v `.teamwain/manifest.json` (`ref`), z repa, které jmenují nainstalované workflowy (názvy repa se do šablon nepíšou; bez workflowů hook jen varuje). Nikdy z PR ani z pracovní kopie. Když se stažení nepovede, session pokračuje a hook vypíše `WARNING: teamwain (…) could not be fetched`; routine pak spadne na chybějící cestě. Po `sync` na novou verzi si další session stáhne novou verzi sama.

## Už mám appku: převzetí existujícího projektu bez terminálu (T18d, #370)

Šablona počítá s prázdným repem. Máš-li už rozdělanou appku (Lovable, Bolt, v0, vlastní), nemusíš začínat znovu ani otevírat terminál. Postup:

1. **Vytvoř repo ze šablony** (**Use this template** → **Create a new repository**), ale **formulář zatím neodesílej**.
2. **Dostaň svůj kód do repa přes web GitHubu.** Dvě cesty:
   - **Nahrání souborů:** v novém repu **Add file → Upload files**, přetáhni soubory a složky své appky (bez `node_modules`; `.git` nenahrávej), dole **Commit changes** přímo do hlavní větve. Web GitHubu bere najednou max. 100 souborů, větší projekt nahraj ve více dávkách.
   - **Import:** vlastní kód už leží v jiném repu? V jeho ZIPu (**Code → Download ZIP**) rozbal soubory a nahraj je stejně. Soubory šablony (`.github/`, `README*`) nepřepisuj ani nemaž.
3. **Teprve teď odešli formulář „Install Teamwain“ (podle jazyka šablony).** Bootstrap uvidí, že v repu jsou tvoje soubory, a:
   - **nezapíše startovní appku** a **nepřepíše žádný tvůj soubor** (ani `package.json`, ani `index.html`);
   - rozpozná stack a zapíše do configu odpovídající profil (`web-pwa`, `web-auth` při `@supabase/*`, `expo`, `android-kotlin`, `ios-swift`; jinak `unsure`) a příkazy `install` / `build` / `check` z tvých existujících skriptů;
   - v komentáři pod formulářem napíše checklist rozdílů, např. „tvoje appka nemá testy → první zadání může být přidat testy“.
4. **Zkontroluj komentář.** Příkazy, které Teamwain spouští, jsou v `teamwain.config.json` (`commands`); spouští se jen `npm run <název skriptu>`, který ve tvém `package.json` opravdu je. Když tvůj projekt spouští něco jiného, oprav je tam.

Co rozpoznání **nedělá**: nečte tajemství, nic nespouští (jen čte seznam souborů a manifesty `package.json`, `app.json`, `pubspec.yaml`, `build.gradle*`, `Package.swift`, `pyproject.toml`), nesahá do `.github/workflows/`. Stack, který nepozná (např. Python), zůstane `unsure` s výchozími příkazy; Flutter se pozná, ale profil dostane až po přidání do katalogu (T16a, #363), do té doby je `unsure`. Projekt s `pnpm` / `yarn` / `bun` Teamwain nainstaluje přes npm: komentář na to upozorní. Spustíš-li bootstrap znovu, už nic neopraví ani nepřepíše (config existuje = převzetí se nepočítá).

## Omezení fáze 1
- Plně podporovaný je **Claude (chat-task)**. ChatGPT / Codex a GitHub Copilot mají v průvodci pod **Používám jinou AI** tlačítko „Dokončit s …“ (T59a, #589), ale jejich workflowy potřebují hodnoty, které začátečník v šabloně ještě nemá, a `--ci` workflowy nepíše: stránka `codex-login.yml` vznikne až po klasické instalaci (`teamwain setup`).
- Nasazení (`deploy`) je u webu a mobilní appky `pages`, u nástroje `none`; Pages zapíná člověk (karta v průvodci, #1101). Cokoli, co mění seznam workflowů, ve formuláři není (jinak by `sync --check` hlásil rozdíl). **Soubor v prvním kroku průvodce** (T100c, #1119): od T100e (#1120) libovolně souborů i celá složka: Excel, CSV, výpisy, Word (.docx) a PDF s textem; skeny a fotky pozná a řekne, že je zatím neumí. Stropy jsou v `core/intake/batch/limits.mjs`, PDF čte přibalená `pdf.js` (Apache-2.0, `wizard/vendor/pdf`, verze v `package.json`; nová verze = zkopírovat tři soubory, hlídá test). Čte se jen v prohlížeči v odděleném rámu; po jednom zaškrtnutí čeká schválený popis v úložišti té jedné záložky (`teamwain.wizard.file`, nikdy originál, jméno souboru ani skryté hodnoty) a po instalaci se sám předá do **soukromého** projektu dřív, než jde otevřít Claude. Předání má stálé číslo, takže obnovení stránky ani druhá záložka nezaloží druhý nápad. Popis platí jen pro nápad, se kterým byl schválen: když změna nápadu přinese jiné věty souhlasu, nepošle se a soubory se vyberou znovu. Hodiny, kdy AI pracuje, se vybírají v prvním kroku pod „Upřesnit“.
- Formulář „Co má appka umět?“ je napojený na roli **Zadavatel** (T10h, #281): Dispečer pro issue se štítkem `teamwain:idea` (autor v `trust.actors`) spustí roli, ta založí 1–5 malých zadání s `prompt-meta v1` (model Sonnet) a okomentuje nápad lidskou řečí. Riziko A vznikne jako `prompt:pripraveno`, riziko B jako `prompt:navrh` (čeká na schválení člověka štítkem). Nejasný nápad = jedna otázka v komentáři, nic se nezaloží; po odpovědi se role spustí znovu. Má-li nápad víc než jeden soubor, AI nejdřív v komentáři napíše, jak k sobě patří, a stavět začne až po potvrzení člověka z `trust.actors` (T100g, #1121; tvar a stav `core/connections/`, brána v Dispečeru i v `claim`); přehled ukáže otázku jako kartu jen na počítači (`teamwain ui`) a u veřejného projektu, stránka soukromého projektu odkáže na GitHub. Role **nemá vlastní Routine**: sdílí ji (stejně jako Recenzent A) s Implementátorem (`sharesWith` v `dispatch.json`); Dispečer napíše na první řádek textu běhu `role: <druh>` a krátký sdílený prompt odkáže na prompt té role (T28b), takže začátečník zakládá jen **1 Routine**. Značky v komentářích: `<!-- teamwain-idea v1 ask|done -->`.
- Bootstrap spouští issue se štítkem `teamwain:start` **nebo** s titulkem začínajícím `[teamwain:start]` (nové repo ze šablony štítky nemá a GitHub neexistující štítek z formuláře nepřidá). Zbývá ruční `workflow_dispatch` s číslem issue. Nové repo je do zápisu `teamwain.config.json` tiché: push workflowy (master-health, setup-check, pr-health, deploy-pages) hlídá job `installed`, bez configu jsou přeskočené, běh zůstane zelený a žádné issue nevznikne.
- Aktualizace Teamwain v už vytvořeném repu: Dependabot týdně otevře PR s novým pinem (T74a), pulpit ukáže kartu „Je dostupná vX“ s odkazem na něj (T31b); úplnou aktualizaci udělá Claude po stisku „Aktualizovat“ v průvodci podle [`update-with-claude.md`](update-with-claude.md), bez Claude ji přinese T31a (klíč). Průvodce instalací jako webová stránka (`wizard/`, T28c, běží proti `worker/` z T28d, bez sítě `?demo=1`; složení webu `node scripts/wizard/stage.mjs <složka>`, hosting `.github/workflows/pages.yml`) bere odpovědi do stejných polí jako tento formulář, nápad do pole `advisor` (popis appky a „co znamená, že to funguje“ jsou jedna řádka prvního úkolu `firstWin`, nikdy ne důvod profilu `why`; otázky kdo / na čem / sdílená data se neodvozují natvrdo, nevyplněná odpověď se počítá jako „nevím“; PWA kostra místo bílého bliku při načtení).

## Co je ověřeno offline a co jen na živém GitHubu

Offline (testy `core/template/__tests__/`): obsah šablony, workflowy nezávislé na repu a jazyku, YAML a actionlint, žádné tajemství, simulace `setup --ci --from-issue` s falešným `gh` na sestavené šabloně (en i cs, jiné repo) → `sync --check` bez změny, doctor offline bez chyby.

Jen na živém GitHubu (záludnost 29, statické čtení to nerozhodne): (1) že formulář z nového repa spustí bootstrap (štítek, nebo titulek); (2) že `github.event.repository.is_template` je v payloadu `issues` / `workflow_dispatch`; (3) že push z `actions/checkout` s tokenem workflowu projde na repu bez rulesetu; (4) jak GitHub vykreslí formulář; (5) že nové repo po „Use this template“ do 3 minut nemá červený běh ani nové issue (živý test T22c to kontroluje). Ověření: vytvořit z šablony testovací repo, vyplnit formulář, vidět komentář se souhrnem a checklist issue.
