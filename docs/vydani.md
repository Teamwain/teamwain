# Vydání verze (tag, který uživatelé pinují)

Workflowy, které `teamwain init` / `teamwain setup` zapíšou do cílového repa, volají Teamwain přes tag ve **veřejném** repu `teamwain/teamwain`. **Dokud tag (a GitHub Release) ve veřejném repu neexistuje, každý takový workflow v cílovém repu spadne** (a `teamwain doctor --online` hlásí `online-pin`).

## Nový postup (T11a, #262): dvě repa

| repo | role |
|---|---|
| `FilHerCZ/tovarna-dev` (dnešní soukromé repo; přejmenování provede Chat nebo Filip po sloučení T11a) | vývoj, issues, PR, CI, **příprava** vydání (`tag.mjs`) |
| `teamwain/teamwain` (veřejné, licence FSL-1.1-MIT) | jen čistý snímek bez historie + **tagy a Release**; workflowy projektů pinují `teamwain/teamwain@vX.Y.Z` |

**Tagy jsou jen ve veřejném repu.** V `tovarna-dev` se tag nevytváří; skripty tvoří snímek ze zadaného commitu (`--from <commit>`, nebo ze štítku, pokud lokálně existuje).

1. V `tovarna-dev`: zelené CI na `main`, `package.json` › `version` = vydávaná verze, napsaný text vydání (soubor, např. `release-notes.md`) s povinnou sekcí `## Pro uživatele` (viz níže). V `CHANGELOG.md` přejmenuj `## Unreleased` na `## X.Y.Z (den měsíc rok)` anglicky; bez toho `tag.mjs` vydání odmítne (T221). **Kontroly knihoven a kódu (T88o, #1062):** CI spouští `deps-audit` (`teamwain.deps-audit.json`; jen knihovny v `dependencies`, ne vývojové) a `semgrep-run` (`.semgrep/` = kopie `templates/code-rules` + vlastní `baseline.json`, výjimky platí nejvýš 90 dní). Na vlastním serveru se Semgrep sám neinstaluje; dokud tam není, kontrola kódu jen varuje. Instalace jednou pod rootem (Python 3.12 nebo novější, z kopie `main`): `python3.12 -m venv /opt/teamwain-tools/semgrep/$(cat .semgrep/VERSION)` a `/opt/teamwain-tools/semgrep/$(cat .semgrep/VERSION)/bin/pip install --no-deps --require-hashes --only-binary=:all: -r .semgrep/requirements.txt`; složky musí patřit rootovi a nesmí do nich zapisovat nikdo jiný.
2. Kontrola a plán vydání (jen čte): `node scripts/release/tag.mjs --version X.Y.Z --sha <commit> --notes release-notes.md --lang cs`. **Bez sekce „Pro uživatele“ v textu vydání skript vydání odmítne** (exit 1, nevypíše žádné příkazy).
3. Čistý snímek: `node scripts/release/publish-public.mjs --tag vX.Y.Z --from <commit> --out <prázdná-složka> --notes release-notes.md` (`--dry-run` jen zkontroluje a nic nevytvoří).
   - Povinné kontroly před snímkem (nález = exit 1, vypíšou se jen místa, nikdy hodnoty): secret-scan celého snímku; žádný text ani název souboru s názvem soukromého upstreamu mimo seznam povolených souborů (`ALLOWED_ORIGIN_FILES` v `publish-public.mjs`: prázdný seznam; `docs/dorovnani.md` je ve `publish-exclude.txt`); žádné `import/`; všechny příkazy `coupling-check` z `.github/workflows/ci.yml` zelené; `package.json` › `version` = tag; text vydání má sekci „Pro uživatele“.
   - Živý test (T22b, #442): vydání projde jen s úspěšným během „E2E · Live profiles“ na `main` pro **všechny profily** a **stejný commit** (nebo novější, kde se nezměnilo nic v `templates/`, `actions/`, `.github/workflows/teamwain-*`); jinak exit 1 a příkaz, jak test spustit. Nouzově `--skip-live-test "<důvod, aspoň 10 znaků>"`; důvod skript zapíše do poznámek vydání (`*.live-skip.md`). Běh `changed` se do podmínky nepočítá.
   - **Připnutí (T24a, #565):** ve snímku se každý vnitřní odkaz `<owner>/teamwain/…@vX` (`.github/workflows`, `actions`) přepíše na `@vX.Y.Z` (`scripts/release/pin.mjs`); zbylý pohyblivý odkaz = exit 1 (kontrola čte YAML: každé `uses` i checkout Teamwain; jediná výjimka je checkout nové verze v `teamwain-lib-update.yml`, job `render`). Projekt s pinem `vX.Y.Z` (nebo SHA jeho commitu) tak i ve vnitřních krocích s tajemstvími spouští jen tohle vydání. Plný tag, ne SHA: snímek je jeden commit a jeho SHA závisí na obsahu, sám sebe pojmenovat nemůže; neměnnost tagu drží ochrana z oddílu „Zámek vydání“. Výsledek: složka s **jedním commitem** „Teamwain vX.Y.Z“ (bez historie, datum = datum zdrojového commitu) a anotovaným tagem `vX.Y.Z`. Tag se jen **pushuje** z této složky; tag založený přes API nebo `gh release create` je lehký (tak vznikly lehké `v0` a `v0.3.1` před přejmenováním).
   - **Seznam součástí (SBOM, T88o, #1062):** vedle složky vznikne `teamwain-vX.Y.Z.cdx.json` (CycloneDX 1.5, `scripts/release/sbom.mjs`): zamčené knihovny npm a Pythonu (i ze šablon) a cizí akce GitHubu. Bez něj skript vydání odmítne; vypsané příkazy ho před pushem porovnají se snímkem, přiloží k Release (příloha jde přidat jen při založení, vydání je pak zamčené) a ověří, že tam je. Zkopírovaný kód a knihovny bez zámku verzí v seznamu nejsou.
   - Skript **nic nepushuje, nezakládá repo ani Release**: jen vypíše příkazy.
4. **Nejdřív jednou zapni ochranu (oddíl „Zámek vydání“).** Příkazy z výpisu spustí vlastník po schválení Filipem (blok vlož celý: řádky spojuje `&&`, chyba zastaví další kroky; pořadí: `verify-pin.mjs --tag vX.Y.Z --dir <složka>`, push `main`, push tagu, `verify-pin.mjs --tag vX.Y.Z` proti veřejnému repu — anotovaný tag, žádný pohyblivý odkaz — **až potom** `gh release create` se SBOM a kontrola `sbom.mjs`; Release je nutný, protože workflow `update` čte `releases/latest`, samotný tag nestačí).
5. Ověření: v projektu, který pinuje `vX.Y.Z`, spusť `teamwain doctor --online`; `online-pin` už nesmí hlásit chybu.
6. **Průvodce (T42, #511):** poslední vypsaný příkaz `node scripts/release/check-pages.mjs --tag vX.Y.Z` musí být zelený (`/wizard/` = 200 a `version.json` = vydaná verze; nasazuje `pages.yml` na Release / tag). Červený = vydání není hotové; skript vypíše `gh workflow run pages.yml …`. Po vydání nové verze 0.x spusť `npm run compat:snapshot` a commitni baseline (T74b, #643). Rozbitá smlouva workflow neprojde ani mezi 0.9 a 0.10, jen s novou hlavní verzí: projekty si 0.x berou samy (T265); snapshot pak nic nezapíše. Volba vlastních hodin (`hours` ve `wizard/config.json`) smí být `true` až po vydání 0.5.0 **a** obnově šablony `teamwain-start`: instalace ve v0.4.0 zná jen `day` a `always` a na `8-18` skončí chybou.

Veřejné repo je vždy jen poslední snímek (`git push --force origin main`); historie je v `tovarna-dev`. **Vydání z telefonu (T11r, #1190, vypnuté):** workflow „Vydat verzi“ (`release.yml`) udělá kroky 2–6 stejnými skripty a před zápisem čeká na schválení v prostředí `release`; text bere z `docs/vydani/vX.Y.Z.md` vydávaného commitu. Zapíná Filip proměnnou `RELEASE_WORKFLOW=on`; co nastavit, stojí v hlavičce workflow. Bez povinných schvalovatelů (soukromé repo je má jen s GitHub Enterprise) nezapíše nic a platí ruční postup. Žádný tag se po vydání nepřesouvá: `vX.Y.Z` nikdy, `v0` zůstává na 0.3.2 (T88a, #820).

Před vydáním spusť `git fetch origin main` (vydává se commit `origin/main`). `tag.mjs` ověří: verze je `X.Y.Z`; všechny odkazy Teamwain na sebe jsou `@v0` (značka, kterou snímek přepíše na přesný tag); výchozí ref vykreslených workflow (`package.json`) = vydávaný tag; commit je zelený (check runs přes `gh api`, **nejde-li ověřit, neprojde**); plný tag ještě neexistuje. Při jakémkoli problému nevypíše žádný příkaz (exit 1). **Vydání v0.4.0 (T63e):** přejmenovává knihovní workflowy na `teamwain-lib-*`. Tag `v0` je nemá, proto se neposouvá a projekty na něm běží dál beze změny. Přechod projektu: nejdřív `@v0` → `@v0.4.0`, teprve potom `teamwain migrate --apply` (opačné pořadí ho rozbije); `teamwain doctor` to radí ve varování `teamwain-pin`.

## Živý test před vydáním (T22a, #420)

- Spuštění: Actions → „E2E · Live profiles“ → Run workflow na `main` (vstup `profiles`: výchozí `changed` = jen profily změněné od posledního zeleného běhu všech, bez změny neběží nic, bez zeleného běhu všech na `main` skončí chybou a chce `all`; `all` = všechny, asi 0,5 USD, jen před vydáním; nebo čárkou oddělené profily; `ref` = tag, který vykreslené workflowy pinují; prázdný = verze checkoutu). Potřebuje secret `E2E_TOKEN` (soukromé repo `FilHerCZ/tovarna-e2e`, rotace v `teamwain.secret-rotation.json`).
- Výsledek je jeden komentář v issue „Živý test“ (aktualizuje se) + souhrn běhu: profil → job → stav → odkaz. Zelené je jen `success`; `skipped`, chybějící job a `timeout` zelené nejsou.
- Pád profilu: otevři odkaz na běh v `tovarna-e2e`, oprav šablonu v `tovarna-dev` (typicky chybějící tag `ref` ve veřejném repu = „action not found“) a spusť jen ten profil (`profiles=<profil>`). `ios-swift` se přeskočí, dokud `runners.macos` není v `teamwain.config.json`.
- Větve `e2e/*` v `tovarna-e2e` starší než 7 dní maže každý běh sám; token (PAT) vyprší 2027-03-15, `teamwain doctor` hlásí blížící se rotaci.

## Odkud se ref bere

| Co | Hodnota | Zdroj |
|---|---|---|
| ref ve vykreslených workflow cílového repa (`…/.github/workflows/teamwain-*.yml@v0.1.0`) | `v` + `version` z `package.json` | `core/init/init.mjs:19` (`defaultRef`), dosazení do `__TEAMWAIN_REF__` v `core/init/workflows.mjs:56`, šablony `templates/workflows/*.yml` (např. `window.yml:58`) |
| ref akcí a reusable workflow uvnitř Teamwain (`…/actions/setup@v0`) | v `tovarna-dev` značka `v<major>`, ve vydaném snímku `vX.Y.Z` (T24a) | `.github/workflows/*.yml` (např. `teamwain-batch.yml:72`) a `actions/**` |

## Text vydání: povinná sekce „Pro uživatele“ (T12c)

Každé vydání (GitHub Release u tagu `vX.Y.Z`) **musí** mít v popisu sekci s nadpisem `## Pro uživatele` (anglicky `## For users` se bere také). Píše se lidskou řečí pro někoho, kdo nezná kód: co je nového, co se opravilo, jestli musí něco udělat. Bez zkratek, bez čísel PR, 3–8 krátkých odrážek.

```markdown
## Pro uživatele
- Teamwain ti teď sama napíše, když vyjde nová verze.
- Opravená chyba, kvůli které se někdy nezavřel úkol po sloučení.
- Nic dalšího dělat nemusíš.

## Technicky
(odkazy na PR, změny pro vývojáře; tuhle část workflow nepřebírá)
```

Týdenní workflow `update` v projektu (`templates/workflows/update.yml` → `teamwain-lib-update.yml`) vezme z nejnovějšího vydání (`GET /repos/teamwain/teamwain/releases/latest`, bez tokenu) **jen tuto sekci a od 0.9.0 i nepovinnou `## Co udělat` / `## What to do`**, v jazyce projektu, jinak anglicky (T265; kroky samotné aktualizace piš pod vlastní podnadpis, starší projekty vidí jen první sekci pro uživatele; každá nejvýš 3 000 znaků, HTML se zneškodní, zmínky `@jméno` se rozbijí) a vloží ji do úkolu „Nová verze Teamwain“. Vydání bez sekce se do projektů pošle taky, ale úkol řekne, že popis chybí, a odkáže na stránku vydání: **je to chyba vydání, ne uživatele**.

Sekci vynucuje `tag.mjs` (a `publish-public.mjs`): vydání, jehož text ji nemá, se odmítne.

### Jak se verze dostane do projektu

| cesta | co je potřeba | výsledek |
|---|---|---|
| výchozí (amatér) | nic navíc | jeden úkol „Nová verze Teamwain: vX.Y.Z“ s changelogem a odkazem „upravit soubor“ u každého workflow, které se mění; po úpravě se úkol sám zavře při dalším běhu |
| volitelná | tajemství `TEAMWAIN_UPDATE_TOKEN` (PAT nebo token GitHub App s právem měnit soubory a workflowy) | hotový pull request `teamwain/update-vX.Y.Z` s changelogem; slučuje člověk; při selhání spadne zpět na úkol |
| terminál / Codespace | – | `teamwain sync --ref vX.Y.Z` (ne pro piny na SHA, ty `sync` drží: `update` jim dá SHA nového vydání s poznámkou `# vX.Y.Z`, jen když starý commit prokazatelně patří staršímu vydání) |

**Proč výchozí cesta není PR:** `GITHUB_TOKEN` workflowu nesmí měnit soubory v `.github/workflows/` (GitHub to odmítne a žádné `permissions:` to nezmění; je to samostatné právo `workflows`, které tomuto tokenu nelze dát). Aktualizace Teamwain mění právě tyto soubory (pin `@vX.Y.Z`), takže PR bez dalšího přístupu nejde. PAT / GitHub App je pro amatéra moc kroků, proto je jen volitelný.

### Zámek vydání (T88a, #820; postup vlastníka v `teamwain/teamwain`, v tomto pořadí)
1. Settings → General → Releases → **Enable release immutability**. Platí jen pro vydání založená potom; vydání do 0.3.2 zamčená nebudou.
2. Settings → Rules → Rulesets → New **tag** ruleset: Active, bypass prázdný, cíl `v*`, zapnout **Restrict updates** a **Restrict deletions** (ne creations, nový tag by nešel pushnout).
3. Vydej (krok 4 výše), pak `node scripts/release/verify-pin.mjs --tag vX.Y.Z` a `gh api repos/teamwain/teamwain/releases/tags/vX.Y.Z --jq .immutable` = `true`. Jinak se aktualizace v projektech samy nesloučí (`core/update/automerge.mjs`) a čekají na člověka. **Není `true`:** zámek zapnutý až potom toto vydání nezamkne; zapni ho (krok 1) a vydej další číslo, tag nepřesouvej.
**Stáhnout vadné vydání:** tag nepřesouvej ani nemaž, číslo verze už nejde použít znovu. (1) Hned smaž jen Release, tag nech: `gh release delete vX.Y.Z --repo teamwain/teamwain` (bez `--cleanup-tag`). Projekty s touto verzí běží dál, `releases/latest` vrátí předchozí vydání a žádná další aktualizace si automatické sloučení nezapne, protože vydání chybí. **PR, který ho už zapnuté má, se ale sloučí, jakmile kontroly zezelenají:** v projektech, kam máš přístup, ho u otevřených aktualizací vypni (`gh pr merge <číslo> --disable-auto --repo <projekt>`, nebo v PR „Disable auto-merge“). (2) Vydej opravu jako další číslo a do textu napiš, kterou verzi nahrazuje; projekt s vadnou verzí ji připne ručně. Dependabot čeká ve výchozím nastavení 3 dny, to je okno na stažení; nezkracuj ho.

## Soukromé repo Teamwain

Reusable workflow a akce z **soukromého** repa jde z jiných repozitářů volat jen když to dovolí jeho nastavení: `teamwain/teamwain` → Settings → Actions → General → **Access** → „Accessible from repositories owned by …“ (vlastník repa nebo organizace, podle toho, kam repo patří).

- Repo **organizace** nemůže použít soukromé repo **uživatele** (osobního účtu) — tam to nejde nastavit. Cílové repo musí patřit témuž vlastníkovi, nebo musí být Teamwain veřejná (případně v téže organizaci).
- Nastavení Access zpřístupní repo i jeho akce; bez něj workflow v cílovém repu padá na „repository not found“ i když tag existuje.
- Tag to nenahradí: i veřejně viditelný tag soukromého repa cizí repo nenačte.

## Co hlásí doctor

`online-pin` (chyba): tag `vX.Y.Z`, který workflow pinuje, v repu Teamwain neexistuje. Hláška říká, že chybí **tag ve teamwain/teamwain** (nejde o token) a co udělat; u soukromého repa připomíná i to, že GitHub na repo, které přihlášení nevidí, odpovídá také 404.
