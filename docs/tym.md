# Teamwain pro tým (1–15 lidí)

> **In short (en).** The factory works for a team with configuration: list the people in `trust.actors` (optionally split them into `trust.roles`: reviewers, approvers, admins), add `MEMBER` to `nightShift.authorAssociations` for an organization repo (`teamwain setup` does it), map people to GitHub roles, put a GitHub team on the deployment environments as reviewers (`approvers` accepts `org/team`), and send notifications to a team channel (`notify: webhook`). Risk A may be approved by the author of the task (the gate and the Reviewer B are the independent check); **risk B in a team (two or more actors) is not approved by the author of the task**: the author's `chat-ok` does not count and the author's tap counts only after a valid `chat-ok` of another reviewer. Two reviewers do not overwrite each other's verdict (a conflict makes the Dispatcher wait; the assignee is the lock, an OK of a non-assignee does not count). Any actor may stop the factory (`/teamwain pauza`), only an admin starts it again. `teamwain team` is a read-only overview of the team. Telegram stays with the admin only. Decisions: `docs/rozhodnuti/T8-tym.md`.

Rozhodnutí Filipa z 11. 12. 2026 jsou v `docs/rozhodnuti/T8-tym.md` (§ „Rozhodnutí Filipa 11. 12.“), mezery M1–M12 tamtéž. Tato stránka říká, **co nastavit** a co z toho už Teamwain vynucuje (stav po T8b–T8h; přehled řezů je v `docs/rozhodnuti/T8-tym.md` § „Stav po T8b–T8h“).

## 1. Zásady

1. **Velikost týmu neznáme** → návod je pro 1–15 lidí, bez pevných limitů v Teamwain.
2. **Role = role GitHubu** (admin / maintain / write / triage / read). Vlastní seznam rolí Teamwain nezná a nepřidáváme ho.
3. **Čtyři oči.** Riziko A smí schválit i zadavatel (brána a Recenzent B jsou nezávislá kontrola). **Riziko B v týmu (≥ 2 aktéři v `trust.actors`) schvaluje jiný člověk než autor zadání.** Teamwain to vynucuje (T8g): `chat-ok` autora zadání se nepočítá a klepnutí autora platí jen po platném `chat-ok` jiného recenzenta; zamítnout smí každý. Jeden aktér = beze změny.
4. **Žádné povinné lidské review navíc** (`required_approving_review_count` = 0). Kontrolou je brána Teamwain a Recenzent B.
5. **Účty:** lidé mají týmový účet na Chat (Claude Team nebo ChatGPT Business); **sessions Teamwain běží přes firemní API klíč**, ne přes osobní předplatné.
6. **Ovládání bez práce admina:** schvalování přes GitHub, oznámení do týmového kanálu; osobní Telegram zůstává jen adminovi jako poslední alarm.

## 2. Konfigurace v jedné tabulce

| Co | Kde | Pro tým |
|---|---|---|
| Komu Teamwain věří | `teamwain.config.json` › `trust.actors` | Loginy všech, kdo smí zadávat, dávat `chat-ok` a číst REPORT. Prázdný seznam = nikdo (fail closed). |
| Role uvnitř týmu | `teamwain.config.json` › `trust.roles` (volitelné) | `reviewers` (smí `chat-ok` / verdikt), `approvers` (smí klepnout na schválení), `admins` (smí znovu rozjet po STOP). Login role musí být v `trust.actors`, jinak se config nenačte. Chybějící role = všichni aktéři (dnešní chování). Příklad v § 3. |
| Kdo smí zadat noční práci | `deploy/work-queue.json` › `nightShift.authorAssociations` | Repo **organizace**: přidej `"MEMBER"` (kolegové nemají asociaci `OWNER`). Bez toho claim issue kolegy odmítne, i když je v `trust.actors` (M1). `teamwain setup` to u repa organizace udělá (po potvrzení, změna jde do PR průvodce); `teamwain doctor --online` varuje, když v org repu zůstalo jen `OWNER`. Podle obecného chování GitHubu `author_association`; ověř na vlastním repu. |
| Zobrazené jméno | `names.owner` | Název týmu (jen text). Značka `## DEN — STOP → <jméno>` dál nese `actors[0]` (M3) — dej tam kontaktní osobu. |
| Kdo smí slučovat mimo kapitána | `deploy/dispatch.json` › `mergeWatch.allowed` | Jinak je každé ruční sloučení kolegy alarm „sloučeno mimo kapitána“ (M10). Doplň loginy vědomě; výchozí je jen `github-actions[bot]`. |
| Oznámení | `adapters.notify: "webhook"` + `adapterOptions.notify-webhook` | Slack/Teams/Discord/JSON, viz `docs/tym-prehled.md` a `examples/team/teamwain.config.json`. URL webhooku je tajemství (jen jméno proměnné v configu). |
| Recenzenti nasazení | GitHub › Settings › Environments | Tým GitHubu jako *Required reviewers* (§ 4). |

`trust.actors` jsou **jen loginy**. Tým GitHubu se do něj nerozbaluje — změna toho, kdo smí schvalovat, musí být vidět v gitu. Změnu `trust.actors` by měli vždy vidět aspoň dva lidé (CODEOWNERS, § 5).

## 3. Role GitHubu → co kdo dělá

| Role GitHubu | Typická osoba | V Teamwain |
|---|---|---|
| **admin** | správce Teamwain (2–3 lidé) | Mění `teamwain.config.json`, `deploy/**`, ruleset a environmenty; **znovu rozjíždí** zastavenou Teamwain; drží server Dispečera a tajemství. |
| **maintain** | vedoucí týmu | Spravuje štítky a milníky, slučuje (jen kapitán/Chat podle pravidel), řeší zaseknutá PR. |
| **write** | vývojář / recenzent | Zadává issue, v roli Chatu recenzuje (`chat-ok`), čte REPORT. Musí být v `trust.actors`, jinak jeho `chat-ok` nic neznamená. |
| **triage** | produkťák, QA | Třídí issue, štítky, assignee. Nevyvolá nic, co vyžaduje aktéra. |
| **read** | ostatní | Vidí frontu, board a oznámení; nic nemění. |

Role GitHubu a `trust.actors` jsou dvě různé věci: role říká, co smí GitHub, `trust.actors` říká, komu věří Teamwain. Člověk s právem `write`, který není v `trust.actors`, může psát kód, ale jeho zadání ani `chat-ok` Teamwain nepřijme.

Jemnější rozdělení uvnitř `trust.actors` (T8g, volitelné):

```json
"trust": {
  "actors": ["anna", "bob", "cyril"],
  "roles": { "reviewers": ["bob", "cyril"], "approvers": ["cyril"], "admins": ["cyril"] }
}
```

`reviewers` smí dát `chat-ok`, `approvers` klepnout na schválení nasazení a `admins` znovu rozjet Teamwain po STOP. Chybí-li role, platí pro všechny aktéry. Role v `trust.roles` jsou pravidla Teamwain; role GitHubu zůstávají to, co smí GitHub.

## 4. Schvalování nasazení (environmenty)

Workflow nasazení čeká na schválení v GitHub environmentu (`workflows.*ApprovalEnvironment`). Nastav:

1. *Settings → Environments → <prostředí> → Required reviewers*: přidej **tým GitHubu** (např. `acme/teamwain-schvalovatele`), ne jednotlivce. Složení týmu pak měníš na jednom místě (M11). V *Deployment branches and tags → Selected branches and tags* povol **jen výchozí větev**: ostrý běh environment bez schvalovatelů nebo s jinou větví odmítne (T94q; nový tak založí už `teamwain setup`).
2. Zapni *Prevent self-review*, aby autor nasazení nemohl schválit sám sebe.
3. `teamwain setup` (T8d) přijme v odpovědi `approvers` i týmy ve tvaru `org/tym` (tým musí patřit organizaci repa) a nastaví je jako recenzenty environmentů; do `trust.actors` se tým **nerozbaluje**, tam jdou jen loginy. Neexistující tým je chyba kroku. Setup existující environment jen doplní, nepřepíše. `teamwain doctor --online` upozorní, když má environment při ≥ 2 aktérech jediného uživatele jako recenzenta.

## 5. CODEOWNERS

Dej admin tým na cesty, které mění pravidla hry:

```
# CODEOWNERS (příklad)
/teamwain.config.json   @acme/teamwain-admins
/deploy/               @acme/teamwain-admins
/.github/workflows/    @acme/teamwain-admins
```

CODEOWNERS je tu **viditelnost** (GitHub automaticky přidá recenzenta), ne brána: ruleset Teamwain má `require_code_owner_review: false` (M12) a to podle bodu 4 zůstává. Chceš-li z toho bránu, je to rozhodnutí mimo Teamwain (ruleset vedle tovarního).

## 6. Ruleset bez povinného lidského review

Ruleset, který `teamwain setup` založí, má `required_approving_review_count: 0` a `bypass_actors: []`. Nikdo (ani admin) nepřeskočí bránu, ale GitHub také nevyžaduje klik „Approve“. Schválení dělá Chat (`chat-ok` vázané na přesnou hlavu PR) a u rizika B Recenzent B + tap. Neměň to na `1`: PR od session by čekalo na člověka, který nemá co kontrolovat navíc, a Teamwain by stála.

## 7. Souběh recenzentů: assignee jako zámek

GitHub nemá pro „tohle recenzuji já“ zámek; Teamwain od T8h hlídá aspoň to, aby si dva recenzenti verdikt nepřebili (jen v týmu, tj. ≥ 2 aktéři; u jednoho aktéra beze změny):

1. Recenzent se **přiřadí jako assignee PR** a napíše komentář „beru review“.
2. **Konflikt verdiktů.** Dá-li jeden aktér k téže hlavě OK a jiný `## RECENZE — oprav` (nebo „potřebuje Chat“), OK se neutralizuje a Dispečer čeká; poznámka jmenuje assignee jako toho, na jehož rozhodnutí se čeká. Nerozhoduje poslední komentář.
3. **Assignee.** Je-li PR přiřazeno aktérovi, OK od jiného aktéra se nepočítá (poznámka `verdikt-cizi-assignee`). Záporný verdikt kteréhokoli aktéra se počítá vždy, i když není assignee. Assignee tedy cizí záporný verdikt **nepřebije**: přednost assignee jen zpřísňuje, nikdy neoslabuje. Bot nebo cizí účet jako assignee nezamyká.
4. Chce-li verdikt převzít někdo jiný, nejdřív se domluví a assignee se změní. Druhý člověk v roli Chatu u PR s cizím assigneem **jen hlásí** (hlídka).

Skutečný override (OK assignee přebije cizí `oprav`) Teamwain nedělá; byl by to oslabení kontroly a je to rozhodnutí Filipa. Odstavce pro Chat jsou v `docs/chat/recenze.md` a `docs/chat/hlidka.md`.

## 8. STOP (andon)

- **Zastavit smí kdokoli z `trust.actors`.** Zastavení nic nemaže, jen brzdí.
- **Znovu rozjet smí jen admin** (`trust.roles.admins`, jinak admin repa přes bota nebo podepsaný pulpit).
- **Jak (T8g):** napiš do stavového issue (`commands.issue`) komentář, jehož CELÝ text je `/teamwain pauza` (nebo `/teamwain stop`). Dispečer ho přečte, ověří autora proti `trust.actors` a pozastaví Teamwain (`control.json`). Komentář bez ověřeného aktéra, upravený komentář a starší než hodina se ignorují. Nepodepsaný `/teamwain start` se ignoruje: rozjet smí jen bot (chat admina) nebo podepsaný příkaz pulpitu (klíč admina).
- Telegram zůstává **jen adminovi** (rozhodnutí Filipa): příkazy bota ostatním aktérům nepřibudou (PM-4 se nedělá). Ostatní aktéři zastavují komentářem výše; `## STOP <důvod>` k issue/PR a zpráva do týmového kanálu zůstávají vhodný způsob, jak ostatním říct proč.

## 9. Účty a API klíč

- **Chat** (zadávání, recenze, hlídka): týmový účet, Claude Team nebo ChatGPT Business, na člověka jedno místo.
- **Sessions Teamwain** (implementátor, recenzent): firemní **API klíč**, uložený jako tajemství (environment / prostředí Dispečera), ne osobní Pro/Max. Podle dokumentace Claude Code není sdílení jednoho osobního předplatného pro týmovou službu zamýšleno (zdroj v `docs/rozhodnuti/T8-tym.md` § 4). Podmínky Routines pod jedním týmovým místem nejsou ověřeny; před nasazením si je zkontroluj.
- Náklady sleduj u poskytovatele; spotřebu sessions po lidech a účtech ukazuje `teamwain team` (viz níže).

### Účty a spotřeba (T8i)

Bez nastavení platí dnešní chování: jeden účet (adaptér z `adapters.sessions`), jeden strop souběhu (`limits.maxParallelSessions`). Volitelně:

1. **Víc účtů** — `deploy/dispatch.json` (soubor `files.dispatch`), klíč `accounts`. Účet je jen **jméno proměnné prostředí** s přihlašovacím údajem, nikdy hodnota (validace hodnotu odmítne a nevypíše):

   ```json
   "accounts": [
     { "id": "claude-api", "adapter": "claude-routines", "secretEnv": "TEAM_CLAUDE_KEY", "limits": { "concurrent": 3, "weeklyPercent": 80 } },
     { "id": "chatgpt", "adapter": "codex", "secretEnv": "TEAM_CODEX_TOKEN", "limits": { "concurrent": 2 } }
   ]
   ```

   - Dispečer bere účty **v pořadí zápisu** (stabilně, ne náhodně) a vybere první s volnou kapacitou a použitelnou Routine. Účet bez proměnné, s blokovanou Routine (429, špatný klíč) nebo vyčerpaným limitem přeskočí. Když nemá volný žádný, práce **čeká** (jako dnes při vyčerpání).
   - `limits.concurrent` = kolik sessions účtu běží najednou (podle evidence). `limits.weeklyPercent` = strop vlastního **odhadu** týdenní spotřeby účtu od resetu (jednotky běhů × `tokenWatch.pctPerUnitInitial`); není to údaj poskytovatele.
   - `claude-routines`: `secretEnv` je API klíč (`sk-ant-…`), id Routine zůstává u role (`adapterOptions`). `codex`: `secretEnv` je GitHub token pro spuštění workflow `codex-session.yml`; přihlášení **ChatGPT Business** drží self-hosted runner (`codexHome`, `auth: chatgpt`), nepatří do `accounts`. `github-copilot` a `agent-cli` berou `secretEnv` také. Adaptér pro účet se načte podle `accounts[].adapter`.
   - **Recenzent B jiným účtem** (`"roles": { "reviewerB": { "account": "claude-api" } }`, vedle `accounts`): Recenzent B (i jeho kód) běží jen na tomto účtu. Pro stavitele, jehož adaptér kód neumí (Copilot); stejně `implementer` / `fixer` připnou Implementátora / Opraváře (např. na účet `agent-cli` s `auth: endpoint`, T76a), Recenzent B zůstává na Claude; bez klíče platí pořadí účtů jako dnes, doctor `reviewer-b-account` varuje.
   - Pozor: `limits` účtu omezuje jen Dispečera; kolik smí poskytovatel, nastavíš u něj.
2. **Strop na osobu** — `deploy/work-queue.json` › `limits.perPerson.concurrent`: kolik zadání **jednoho zadavatele** (autor issue) běží souběžně. Další zadání téhož člověka čeká, zadání ostatních jedou dál (nikdo neblokuje celou frontu). Platí pro Implementátora; pomocníci (recenze, opravy) ho nemají.
3. **Spotřeba po lidech** — evidence Dispečera zapisuje ke každému spuštění `zadavatel` (login autora zadání) a `ucet` (id účtu); jen jména, žádné tajemství. `teamwain team` přidá sekci „Spotřeba za 7 dní“: sessions, modely a tokeny po zadavateli a účtu. Tokeny jsou jen tam, kde je adaptér zná; jinak **„neznámo“, nikdy 0**. Příkaz čte evidenci z adresáře projektu (`files.dispatchLedger`); kde evidence není (běžíš jinde než Dispečer), napíše „neznámo“.

Příklad výstupu (`teamwain team`, výřez):

```
Spotřeba za posledních 7 dní (sessions podle zadavatele a účtu)
  alice — claude-api — 5 session(s) (opus 1, sonnet 4); tokeny: neznámo
  bob — chatgpt — 3 session(s) (sonnet 3); tokeny: nejméně 41200 (známo u 2 z 3 sessions)
  neznámý zadavatel — výchozí účet — 2 session(s) (sonnet 2); tokeny: neznámo
```

## 10. Přehled týmu: `teamwain team`

`teamwain team` (nebo `teamwain team audit`, T8e) vypíše, kdo je v `trust.actors` × kdo má k repu přístup (role GitHubu), kdo co dělá (zadání, PR, assignee, poslední verdikt a zda sedí na aktuální hlavu), poslední `chat-ok` a schválení nasazení a recenzenty environmentů včetně členů týmů. Je to **jen čtení** (pouze GET přes `gh`, klient jinou metodu odmítne dřív, než cokoli spustí). Volby: `--repo owner/repo`, `--json`, `--dir`.

- Rozdíly (např. aktér bez přístupu, člověk s právem write mimo `trust.actors`, environment bez recenzenta) se vypíšou a vrátí **exit 1**; exit 2 = špatné použití, exit 3 = nejde číst. Neúplné čtení se nikdy neprezentuje jako „vše OK“.
- **Token:** použij přihlášení `gh` / token **admina repa**. Výpis spolupracovníků vyžaduje právo push, environmenty a týmy mohou vyžadovat práva admina; týmy organizace navíc obor `read:org`. Bez toho dostaneš chybu 403 s návodem, ne prázdný přehled. Přesné minimum oprávnění pro jemný (fine-grained) token není ověřeno; první běh udělej s tokenem admina.
- `chat-ok` se hledá v otevřených PR a v 10 naposledy zavřených (konstanta `LIMITS.recentClosedPulls`), schválení nasazení z posledních 10 běhů; starší se nezobrazí.
- Doplňkem je `teamwain doctor --online` (T8c): jen varování, žádný zápis (jen `OWNER` v org repu, environment s jediným uživatelem při ≥ 2 aktérech, ruleset s povinným lidským review).

## 11. Co bylo návrhem pro PM a jak to dopadlo

Teamwain je samostatný produkt (`docs/rozhodnuti/2026-12-11-samostatny-produkt.md`); body PM-1…PM-6 se proto řeší přímo zde.

| ID | Návrh | Stav |
|---|---|---|
| PM-1 | Role v `trust` (zadavatel / recenzent / schvalovatel) | **Hotovo** v T8g: `trust.roles` (`reviewers`, `approvers`, `admins`), § 3. |
| PM-2 | Zákaz self-approve u rizika B | **Hotovo** v T8g: `chat-ok` autora se nepočítá, klepnutí autora jen po `chat-ok` jiného recenzenta (od ≥ 2 aktérů). STOP smí každý aktér (`/teamwain pauza`), rozjet jen admin; start jen admin. |
| PM-3 | Konfliktní verdikty a assignee | **Hotovo** v T8h: konflikt = Dispečer čeká, assignee jako zámek, přednost assignee jen zpřísňuje (§ 7). |
| PM-4 | Více příjemců Telegramu | **Nedělá se** (rozhodnutí Filipa: Telegram jen admin). |
| PM-5 | Stavové issue a metriky „kdo co dělá“, strop souběhu na osobu | **Hotovo v T8i**: `limits.perPerson.concurrent`, spotřeba po lidech a účtech v `teamwain team` (viz § Účty a spotřeba). |
| PM-6 | Více AI účtů: rotace, limity na účet | **Hotovo v T8i**: `dispatch.accounts` (viz § Účty a spotřeba). |

Týmový kanál a board: `docs/tym-prehled.md`. Řezy T8c (setup a doctor pro `MEMBER`), T8d (týmy v `approvers`), T8e (`teamwain team`), T8g/T8h a T8i jsou hotové.
