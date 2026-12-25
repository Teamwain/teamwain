# Týmový kanál a přehled

> **In short (en).** Send factory notifications into a team channel with `notify: webhook` (Slack or Teams), and lay out the queue as a GitHub Projects board whose columns are the queue states. Configuration and docs only, no code. Example config: `examples/team/teamwain.config.json`. Context: `docs/tym.md`.

## 1. Týmový kanál (`notify: webhook`)

V `teamwain.config.json`:

```json
"adapters": { "notify": "webhook" },
"adapterOptions": {
  "notify-webhook": {
    "targets": [
      { "urlEnv": "NOTIFY_WEBHOOK_URL",        "format": "slack", "minLevel": "info",  "mention": "none" },
      { "urlEnv": "NOTIFY_WEBHOOK_URL_ALERTS", "format": "slack", "minLevel": "error", "mention": "here" }
    ]
  }
}
```

Celý příklad (ověřený proti schématu testem) je v `examples/team/teamwain.config.json`.

- **Dva cíle.** Běžný kanál dostane vše od úrovně `info`; kanál pro poplachy jen `error` s `@here`. Cílů je 1 až 5.
- **Formát.** `slack`, `teams` (Workflows webhook), `discord`, nebo `json` pro vlastní endpoint.
- **URL webhooku je tajemství.** V configu je jen *jméno* proměnné (`urlEnv`). Hodnotu ulož jako GitHub secret a do prostředí Dispečera (`teamwain setup` si ji vyžádá ze skrytého vstupu). Do repa ji nikdy nedávej.
- **Teams:** URL vzniká ve Workflows (příchozí webhook kanálu), viz odkaz v `docs/instalace.md`.
- **Osobní Telegram** zůstává jen adminovi jako poslední alarm (`adapters.approve` / bot). Ostatní členy týmu nepáruj ručně; dostávají kanál.
- **Příkazy** (`/strop`, `/pause`) kanálem nejdou; viz STOP v `docs/tym.md` § 8.

## 2. Board GitHub Projects

Board nad štítky `prompt:*` dává týmu pohled „co se děje“ bez kódu. Zvol *Projects → New project → Board*.

| Sloupec | Filtr (štítek) | Význam |
|---|---|---|
| Návrh | `label:prompt:navrh` | Zadání se píše, nespouštět. |
| Připraveno | `label:prompt:pripraveno` | Implementátor ho smí vzít. |
| Běží | `label:prompt:bezi` | Session pracuje. |
| Review | `label:prompt:review` | Čeká na Chat / recenzenta. |
| Sloučeno | `label:prompt:slouceno` | Hotovo. |

(Jména štítků jsou ve startovním `deploy/work-queue.json` › `labels.state`; pokud je projekt má jinak — například `prompt:ready` pro `project.language: en` — použij je.)

Nastavení:

1. **Auto-add:** workflow „Auto-add to project“ s filtrem `is:issue label:prompt`.
2. **Pohledy:** *Board* seskupený podle štítku stavu; *Tabulka* se sloupci Assignee, Priority a Model, filtr podle assignee („moje“).
3. **Assignee** na PR = kdo recenzuje (`docs/tym.md` § 7); na issue = kdo ho zadal.
4. **Stavové issue** Dispečera (`stateIssue.number`) připni v repu; ukazuje frontu a metriky za 7 dní.

## 3. Co přehled neumí

- „Kdo co dělá“ plyne jen z assignee; Teamwain osobu nezná (PM-5).
- Spotřeba na osobu a účet není (M8); sleduj u poskytovatele.
- Souhrnný „kdo schválil co“ report zatím není (T8e); historie je v komentářích PR a v ledgeru Dispečera.
