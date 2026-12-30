# Adaptéry — jak je zapnout

Adaptér se vybírá v `teamwain.config.json` › `adapters` (`deploy`, `approve`, `notify`, `sessions`, `build`). Loader (`core/adapters/load.mjs`) načte `adapters/<typ>-<jméno>/index.mjs`, ověří kontrakt (`core/adapters/contract.mjs`) a při chybě **selže** (fail closed). Adaptér, který potřebuje config, exportuje `create(config)`; ostatní exportují hotový `default`.

| typ | jména | výchozí |
|---|---|---|
| deploy | `none`, `firebase`, `command`, `pages` | `none` |
| approve | `none`, `telegram` | `none` (nic se neschválí) |
| notify | `console`, `telegram`, `webhook` | `console` (výpis po redakci) |
| sessions | `none`, `claude-routines`, `codex`, `github-copilot`, `agent-cli` | `none` (nic se nespustí; klíč `sessions` smí v configu chybět) |
| build | `none`, `codemagic`, `eas` | `none` (žádný build se nespustí; klíč `build` smí v configu chybět) |

Flutter bez Macu (iPhone přes Codemagic): [`flutter.md`](flutter.md).

## Databáze (profil `web-auth`) — změna schématu přes schválení (T14g4, #383)

Není to adaptér, ale workflow profilu: `backend-migrate.yml` (ručně) → job `plan` bez tajemství (destruktivní SQL a RLS nad `backend/supabase/migrations`, u starších projektů `supabase/migrations`, výjimka jen značkou `-- teamwain:allow-destructive <důvod>`) → job `apply` v environmentu `supabase-production` s povinnými schvalovateli (`supabase db push --dry-run`, pak `db push`, secrets `SUPABASE_ACCESS_TOKEN` + `SUPABASE_DB_PASSWORD` jen z environmentu, proměnná `SUPABASE_PROJECT_REF`). `teamwain doctor --online` hlídá environment, schvalovatele a jména secretů. Postup: `docs/backend.md`.

## Deploy (`deploy: command`) — nasazení skriptem projektu (T5d, #164)

Pro projekt, který se nasazuje vlastním příkazem (Vercel, Netlify, Cloudflare Pages, cokoli s CLI). **Kontrakt `deploy` se nemění**: okno, kapitán a rollback volají jen ho. Adaptér má **jednu jednotku** (`unitName`, výchozí `app`), nasazuje ji **celou najednou** (žádné funkce, žádné otisky): plán je vždy „changed“, *kdy* se nasazuje, rozhoduje okno.

Nastavení: `teamwain init --repo o/n --adapter-deploy command`, pak upravit `adapterOptions.deploy-command`:

| klíč | význam |
|---|---|
| `deployCommand` | **povinné**, argv pole (program + argumenty), **bez shellu**: jen prosté tokeny (`A-Za-z0-9_@%+=:,./-`), žádné mezery, `$`, `;`, `|`, `&`, `>`, `..`, absolutní cesta; program nesmí být shell (`sh`, `bash`, `env`, `xargs`…). Shellový řetězec nebo metaznak = chyba configu (doctor i běh). |
| `buildCommand` | volitelný build (běží **bez tokenu**) |
| `smokeUrl` | volitelná HTTPS adresa; po nasazení musí vrátit **200 bez přesměrování** (5 pokusů po 10 s) |
| `rollbackCommand` | volitelný rollback; **chybí = rollback je nedostupný**: reálný běh, který o rollback žádá (`ROLLBACK_ENABLED` + `context.rollback` z okna), se **odmítne před nasazením** (červený běh), nic se nenasadí |
| `tokenEnv` + `tokenSecret` | `tokenEnv` = proměnná, ze které CLI čte token; `tokenSecret` = **jméno** environment secretu s tokenem. Dohromady, nebo oboje chybí. `tokenEnv` nesmí být `GITHUB_*`, `RUNNER_*`, `NODE_*`, `PATH`… |
| `environment` | GitHub environment s required reviewers = **schválení** reálného nasazení. **Prázdné = reálný běh se odmítne** (fail closed). |
| `env` | prosté (ne tajné) proměnné, např. ID účtu / site; max. 10 |

Workflow `teamwain-lib-deploy-command.yml` (šablona `deploy-command.yml`, soubor se musí jmenovat `deploy-*`; `deploy.workflow` v datech vlaku na něj ukazuje, `deploy.mode: fast`): job `gate` (kontrola vstupů a configu, plán, rozhodnutí o rollbacku) → job `deploy` (jen `dry_run=false`, čeká na environment; instalace bez lifecycle skriptů → build **bez tokenu** → deploy → smoke → rollback po červeném smoke) → job `after` (souhrn okna / hotfixu). Token je environment secret, čte se **jen** ve dvou krocích (deploy, rollback) a do příkazu jde jen přes proměnnou `tokenEnv`; v argv se nikdy neobjeví. Výchozí běh je dry run (vypíše plán, nic nespustí). Smoke běží na deploy runneru, ten musí dosáhnout veřejné adresy.

### Příklady configu (jen ukázky; příkazy ověřeny v oficiálních docs 10. 12. 2026, před ostrým použitím vyzkoušej na zkušebním projektu)

**Vercel** — CLI čte token z `VERCEL_TOKEN` (doporučeno pro CI; nedávej `--token` do argv), projekt z `VERCEL_ORG_ID` + `VERCEL_PROJECT_ID` (obě musí být nastavené) ([global options](https://vercel.com/docs/cli/global-options), [deploy](https://vercel.com/docs/cli/deploy)):
```json
"deploy-command": {
  "buildCommand": ["npm", "run", "build"],
  "deployCommand": ["npx", "vercel", "deploy", "--prod", "--yes", "--non-interactive"],
  "tokenEnv": "VERCEL_TOKEN", "tokenSecret": "VERCEL_TOKEN",
  "env": { "VERCEL_ORG_ID": "team_xxx", "VERCEL_PROJECT_ID": "prj_xxx" },
  "smokeUrl": "https://example.com/", "environment": "deploy-command"
}
```
Rollback pro Vercel zde **není** ukázán: příkaz `vercel rollback` jsem v docs neověřil. Bez `rollbackCommand` je rollback nedostupný (viz výše).

**Netlify** — `netlify deploy --prod --dir <složka>` (`--no-build` přeskočí build), token `NETLIFY_AUTH_TOKEN`, site `NETLIFY_SITE_ID` (= Project ID) ([deploy](https://cli.netlify.com/commands/deploy/), [get started](https://docs.netlify.com/api-and-cli-guides/cli-guides/get-started-with-cli/)). Netlify CLI musí být dostupné (např. `npx netlify-cli`, verzi si připni v `package.json` projektu a nainstaluj `install-command`em):
```json
"deploy-command": {
  "buildCommand": ["npm", "run", "build"],
  "deployCommand": ["npx", "netlify", "deploy", "--prod", "--no-build", "--dir=dist"],
  "tokenEnv": "NETLIFY_AUTH_TOKEN", "tokenSecret": "NETLIFY_AUTH_TOKEN",
  "env": { "NETLIFY_SITE_ID": "00000000-0000-0000-0000-000000000000" },
  "smokeUrl": "https://example.com/", "environment": "deploy-command"
}
```

**Cloudflare Pages** — `wrangler pages deploy <složka> --project-name=<projekt>` (volitelně `--branch`), token `CLOUDFLARE_API_TOKEN`, účet `CLOUDFLARE_ACCOUNT_ID` ([pages](https://developers.cloudflare.com/workers/wrangler/commands/pages/), [system env](https://developers.cloudflare.com/workers/wrangler/system-environment-variables/)). Cloudflare u nových projektů doporučuje Workers (`wrangler deploy`); stejné nastavení platí i pro něj:
```json
"deploy-command": {
  "buildCommand": ["npm", "run", "build"],
  "deployCommand": ["npx", "wrangler", "pages", "deploy", "dist", "--project-name=my-site"],
  "tokenEnv": "CLOUDFLARE_API_TOKEN", "tokenSecret": "CLOUDFLARE_API_TOKEN",
  "env": { "CLOUDFLARE_ACCOUNT_ID": "0123456789abcdef0123456789abcdef" },
  "smokeUrl": "https://my-site.pages.dev/", "environment": "deploy-command"
}
```
`environment` a secret nastav v repozitáři (Settings › Environments: required reviewers + secret se jménem z `tokenSecret`); `teamwain doctor` hlásí prázdný environment, shell / metaznaky v argv, smoke bez HTTPS a chybějící rollback.

## Deploy (`deploy: pages`) — „Otevři svoji appku“ zdarma na GitHub Pages (T10d, #256)

Pro začátečníka bez serveru a bez účtu u jiné služby: web projektu se po každém sloučení do výchozí větve zveřejní na `https://<owner>.github.io/<repo>/`. Platí jen `GITHUB_TOKEN` workflow: **žádné tajemství, žádný token, žádné environment se schvalovateli**.

Nastavení: `teamwain init --repo o/n --adapter-deploy pages` (v průvodci volba `deploy: pages`, „zdarma, web na github.io“; zapnutí Pages průvodcem: krok `pages`, viz níže). Volitelně `adapterOptions.deploy-pages`:

```json
"deploy-pages": { "dir": "dist", "uiDir": ".teamwain/ui" }
```

- `dir` — složka s výstupem `commands.build` (výchozí `dist`). Jen prostá relativní cesta uvnitř projektu; `.`, `..`, `.git`, `.github`, `node_modules`, `.env` a absolutní cesty doctor i adaptér odmítnou.
- `uiDir` — složka pulpitu (přidá T10E). Když existuje, zkopíruje se do webu jako `teamwain/` (`https://<owner>.github.io/<repo>/teamwain/`). Symbolické odkazy se nekopírují; vlastní `teamwain/` v buildu se nikdy nepřepíše. Tady je jen slot, samotný pulpit není součástí T10d.

Jak to běží (`templates/workflows/deploy-pages.yml`, samostatný, bez reusable workflow; dostane ho jen projekt s `deploy: pages`):

1. `build` (oprávnění `contents: read`): install, build, pak úloha `deploy-pages --which=stage` zkontroluje výstup a přidá slot `teamwain/`; potom `actions/upload-pages-artifact`.
2. `deploy` (jen `pages: write`, `id-token: write`, environment `github-pages`): `actions/deploy-pages`.
3. `announce`: komentář „Otevřete na telefonu: <url>“ (jazyk podle `project.language`) pod sloučeným PR, jen když sestavení appku má; bez PR (přímý push) jen řádek v logu.

**Sestavení bez appky** (složka `dir` chybí, je prázdná nebo v ní není `index.html`; T263). Krok `stage` se nejdřív podívá na adresu projektu. **Appka tam už je:** běh skončí chybou a nic nezveřejní, venku zůstane poslední funkční verze; zkontroluj výstup buildu a `dir`. Není-li tam appka, nebo ji chceš odebrat: Settings → Pages → Unpublish site (doménu vedoucí na jiný web odeber v Custom domain) a spusť běh znovu. **Appka tam ještě nebyla:** zveřejní se jen přehled (`teamwain/`) s `::warning::` a bez komentáře „Otevřete na telefonu“; bez složky přehledu se běh přeskočí (`::notice::`, zelený). **Nejde to zjistit** (výpadek, chyba API, doména bez hotového DNS, Pages za přihlášením): běh skončí chybou a nic nezveřejní; přehled zveřejní jen profily, které web nemají (`python-data`, `android-kotlin`, `ios-swift`).

**Zapnutí Pages (jednou).** Settings → Pages → Source: **GitHub Actions**. Funkce `enablePages` (`adapters/deploy-pages/lib/enable.mjs`, úloha `deploy-pages --which=enable` s tokenem, který smí spravovat repozitář) to zkusí přes `POST /repos/{repo}/pages` s `build_type: workflow`. Odmítnutí (403) není chyba: výsledek je ruční krok s odkazem na nastavení. **Průvodce to zapíná sám** (T10j, #284): krok `core/setup/steps/pages.mjs` (v `teamwain setup` i `setup --ci`) nejdřív čte stav, zapíná jen vypnuté Pages a odmítnutí (403) vrátí jako ruční krok s odkazem na nastavení. Už zapnuté Pages s jiným zdrojem se nepřepínají potichu. `teamwain doctor --online` varuje (jen GET), když Pages vypnuté jsou nebo běží z jiného zdroje.

**Piny akcí.** `actions/upload-pages-artifact` v3.0.1 a `actions/deploy-pages` v4.0.5 jsou připnuté na SHA (test `actions-pinned`). SHA byly při psaní zapsány z paměti a v cloudové session NEBYLO možné je ověřit proti GitHubu: před prvním ostrým použitím ověř `git ls-remote https://github.com/actions/deploy-pages refs/tags/v4.0.5` a `git ls-remote https://github.com/actions/upload-pages-artifact refs/tags/v3.0.1` (u anotovaných tagů hodnotu `^{}`).

**Hranice.** Jen statický web (Pages nespouští server). Soukromý repozitář vyžaduje plán GitHubu, který Pages pro soukromá repa umožňuje; jinak běh `deploy` selže a doctor ukáže, že Pages nejsou zapnuté.

## Telegram (`notify: telegram`, `approve: telegram`)

Obě jména používají **jednoho bota a jeden chat**. Tajemství jsou **jen v prostředí**, v configu jsou jen **jména** proměnných:

```json
{ "adapters": { "approve": "telegram", "notify": "telegram" },
  "adapterOptions": { "notify-telegram": { "tokenEnv": "TELEGRAM_BOT_TOKEN", "chatIdEnv": "TELEGRAM_CHAT_ID", "quietMode": "always" } } }
```

| volba (`adapterOptions.notify-telegram`) | výchozí | význam |
|---|---|---|
| `tokenEnv` | `TELEGRAM_BOT_TOKEN` | jméno proměnné s tokenem bota |
| `chatIdEnv` | `TELEGRAM_CHAT_ID` | jméno proměnné s ID chatu |
| `quietMode` | `always` | `always` = zpráva s verdiktem ✅ a bez akce se z CI neposílá; `night` = jen v `quietHours` (data release-train); `never` = nic se nezahazuje |

Jména secretů (GitHub secrets / environment): **`TELEGRAM_BOT_TOKEN`**, **`TELEGRAM_CHAT_ID`** (výchozí), nebo jiná jména podle voleb výše. Zakládá je vlastník projektu; adaptér je nikdy nevypíše, ani v chybě (hlásí jen *jména* chybějících proměnných). Hodnota místo jména v `tokenEnv` / `chatIdEnv` se odmítne.

Chování:
- `send` před odesláním projde redakcí (přihlašovací údaje + osobní údaje: e-mail, telefon, IP, uid, pole `Jméno: hodnota`) a krátí na 4000 znaků.
- Opakování jen při chybě sítě, 5xx a 429 (3 pokusy; zpráva s tlačítky 5 pokusů a časový rozpočet). 4xx = konec.
- Chybějící proměnná = `{ sent: false, error }`; výjimka ani tichý úspěch.
- `approve.deliver` pošle žádost s tlačítky (`bap:` / `brj:` / `wfa:`), `approve.parseResponse` převede klepnutí (`callback_data`, `callback_query` nebo celý update) na `{ kind, action, nonce, prs }`. HMAC adaptér **nepočítá ani neověřuje**: nonce generuje jádro, klepnutí jádro znovu ověří. Výstup `parseResponse` musí jít přes `parseTapInputs`.
- Schvalování kroků úrovně B (`/schvaluji …`) tento adaptér **neumí** (potřebuje účetní knihu Dispečera, #54): `request` → `denied`, `verify` → `ok: false`.
- Příjem klepnutí (webhook, spuštění `teamwain-b-tap.yml` / `teamwain-ship-workflows.yml`) je věc projektu; adaptér jen dekóduje.
- Příkazy `/veto_N`, `/unveto_N`: `parseVetoCommand`, `parseUnvetoCommand` (`adapters/approve-telegram/lib/veto.mjs`), zápis vetování patří Dispečerovi (#54).

Poznámka: loader při načtení volá `send` s `probe: true`; adaptér pak **nekontaktuje** Telegram, ani když jsou proměnné nastavené.

## Vlastní přehled (`events`) — podepsaná kopie zpráv a žádostí o schválení (T94c, #904)

```json
"events": { "url": "https://prehled.example.com/udalosti", "timestampHeader": "X-Teamwain-Timestamp", "signatureHeader": "X-Teamwain-Signature" }
```

- **Co odchází** (bez `events` nic): `message` = každá zpráva z `notify: telegram`, i tichá; `approval-request` = doručená žádost z `approve: telegram` s jednorázovými kódy tlačítek (`type`: `b`, `wf`, `nf`, `mr` = verze mobilní appky, ta nese i `version`, `tag` a `platforms`); `approval-done` = klepnutí je vyřízené. Odmítnuté klepnutí se hlásí jen tehdy, když jím žádost na GitHubu skončila. Projekt, který volající workflowy ještě nemá z verze 0.5.0, zprávy z nasazení nedostává (`teamwain sync`). Každá zpráva nese podepsané `attention`: `alarm` (poplach, má zvonit) / `waiting` (čeká na člověka) / `info`; zdroj `core/messages/attention.mjs`. Příjemce, který neznámé pole odmítne (HTTP 400 / 422), dostane zprávu hned znovu bez něj. Přehled jen oznamuje: o schválení dál rozhoduje schvalovací workflow a jeho ověření.
- **Podpis:** hlavička podpisu = `sha256=` + hex HMAC-SHA256(tajemství, `čas + "." + tělo`), čas v sekundách je i v těle (`ts`). Příjemce má odmítnout čas mimo 300 s. Tajemství = secret `workflows.eventHmacSecret`; workflowy ho předávají v proměnné `FACTORY_EVENT_HMAC` (`secretEnv`, jiné jméno jen pro Dispečera na serveru).
- **Druhá cesta:** jde až po Telegramu, jeden pokus (i s opakováním bez `attention`) do 12 s, jen https, bez přesměrování; selhání = řádek v logu bez obsahu. `names.stateLine` mění první slovo řádku stavu Dispečera (výchozí `Teamwain`).

## Webhook (`notify: webhook`) — Slack, Discord, Teams, vlastní server (T5c, #163)

Posílá zprávy `notify` na jeden nebo více webhooků. **URL webhooku je tajemství** (kdo ji zná, může psát do kanálu), proto je **jen v prostředí**; v configu je jen **jméno** proměnné. Kontrakt `notify` je beze změny (`send`, `redact`).

```json
{ "adapters": { "notify": "webhook" }, "adapterOptions": { "notify-webhook": { "urlEnv": "NOTIFY_WEBHOOK_URL", "format": "slack" } } }
```

Rychlý start: `teamwain init --repo owner/name --notify webhook --format slack|discord|teams|json`. Pak v GitHub secrets / variables (a v prostředí Dispečera) založ `NOTIFY_WEBHOOK_URL` s URL webhooku a spusť `teamwain doctor`.

| volba (`adapterOptions.notify-webhook`) | výchozí | význam |
|---|---|---|
| `urlEnv` | `NOTIFY_WEBHOOK_URL` | jméno proměnné s URL (musí být `https://`) |
| `format` | `json` | `slack` / `discord` / `teams` / `json` |
| `minLevel` | `info` | zprávy pod touto úrovní (`info` < `warn` < `error`) se na cíl neposílají |
| `mention` | `none` | `here` = hlasitá zpráva (úroveň `warn` / `error`, ne tichá) začne `@here` (Slack, Discord); tichá zpráva nikdy |
| `targets` | — | seznam 1–5 cílů `{ urlEnv, format, minLevel, mention }`; když je, horní klíče se ignorují |

Více cílů (např. Slack pro vše, Discord jen pro chyby):

```json
"notify-webhook": { "targets": [{ "urlEnv": "SLACK_HOOK_URL", "format": "slack" }, { "urlEnv": "DISCORD_HOOK_URL", "format": "discord", "minLevel": "error" }] }
```

Chování:
- **Bezpečnost:** jen HTTPS (jiné schéma ani URL s přihlašovacími údaji se neodešle), **žádné přesměrování** (`redirect: 'error'`), timeout 10 s. Hodnota URL se **nikdy** nevypíše: ani ve výsledku, ani v chybě (chybí-li proměnná, chyba nese jen její jméno).
- **Redakce** před odesláním: přihlašovací údaje jako u ostatních adaptérů (`core/adapters/redact.mjs`) + samotné webhook URL (Slack, Discord, Teams / Power Automate) a podepsané parametry (`sig=`…). Osobní údaje (e-mail, telefon…) se **neredigují** (to dělá jen Telegram adaptér).
- **Úroveň = jen vzhled:** značka před textem (ℹ️ / 🟡 / 🔴, pokud text už nezačíná ✅ / 🟡 / 🔴) a volitelné `@here`. Tichá zpráva (`silent: true`, jinak úroveň `info`) = bez zmínky; v Discordu navíc `SUPPRESS_NOTIFICATIONS`. Text zprávy nikdy nezpůsobí hromadnou zmínku sám (Slack: `&`, `<`, `>` se escapují; Discord: `allowed_mentions.parse: []`).
- **Velikost:** text se ořízne podle formátu (`…` na konci): Discord 2000 znaků, Teams 5000, Slack 3000, JSON 8000.
- **Opakování** jen při chybě sítě, 5xx a 429 (3 pokusy, mezery 2 a 5 s, `Retry-After` do 15 s); 4xx a přesměrování = konec.
- **Chyba se vrací, nevyhazuje:** `{ sent: false, error }`. Více cílů: `delivered` = kolik jich zprávu přijalo, `error` = `target N (formát): důvod` za každý neúspěšný; cíl pod `minLevel` se nepočítá, když žádný cíl nepřísluší, je to `{ sent: false, reason: 'below minLevel' }`.
- **`probe: true`** (kontrola kontraktu při načtení) nevolá síť, ani když je proměnná nastavená.
- `doctor`: chybí proměnná (varování), hodnota není `https://` nebo není URL (chyba), neznámý `format` / `minLevel` / `mention`, příliš mnoho cílů. URL v `urlEnv` odmítne už schéma configu.

### Tvar payloadu (ověřeno 10. 12. 2026 z oficiálních docs)

| formát | tělo | zdroj | ověřeno |
|---|---|---|---|
| `slack` | `{ "text": "…" }`, `Content-Type: application/json`, úspěch = HTTP 200 `ok`; `&` `<` `>` se escapují na `&amp;` `&lt;` `&gt;`; `<!here>` = zmínka | docs.slack.dev (incoming webhooks, formatting message text) | tvar, escapování, zmínka ano; **limit délky textu neověřen** (3000 je naše opatrná volba) |
| `discord` | `{ "content": "…", "allowed_mentions": { "parse": [] }, "flags": 4 \| 4096 }`; `content` max 2000 znaků; `flags`: `SUPPRESS_EMBEDS` = 4, `SUPPRESS_NOTIFICATIONS` = 4096; úspěch = HTTP 204 (bez `wait`) | docs.discord.com (Webhook, Message resource) | ano; chování 429 / `retry_after` v docs, které jsem četl, nebylo (spoléháme na hlavičku `Retry-After`) |
| `teams` | `{ "type": "message", "attachments": [{ "contentType": "application/vnd.microsoft.card.adaptive", "content": { "type": "AdaptiveCard", "$schema": "http://adaptivecards.io/schemas/adaptive-card.json", "version": "1.0", "body": [{ "type": "TextBlock", "text": "…", "wrap": true }] } }] }`; limit 28 KB; více než 4 požadavky/s = throttling | learn.microsoft.com (Workflows webhook) | tvar, limit, rate limit ano; **návratový kód neověřen** (bereme každé 2xx); jaký tvar tělo chce konkrétní workflow, určuje jeho trigger (šablona „Send webhook alerts to a channel“ bere kartu) |
| `json` | `{ "level", "attention", "text", "links": [], "silent" }` (`attention` viz Vlastní přehled) | vlastní kontrakt tohoto adaptéru | — |

Konektory Office 365 (starý Teams incoming webhook) Microsoft v květnu 2026 vyřadil; `teams` míří na webhook z **Workflows** (Power Automate), ne na starý konektor.

## Sessions (`sessions: claude-routines`)

Spouští session agenta přes Claude Routines (`POST /fire`). Kontrakt: `fire({ routine, payload }) → { fired, id?, url?, http?, outcome?, retryAfterTs?, error? }`, nikdy nehází.
`routine` je **jméno role** (`implementator`, `recenzent-b`…), `payload` je jen `#N` nebo `#N kod:<32 hex>` (jiný tvar adaptér odmítne dřív, než cokoli odešle). U **sdílené Routine** (`sharesWith`, T28b) Dispečer předá adaptéru ve druhém argumentu `{ role }` a adaptér napíše do textu běhu první řádek `role: <druh>`; bez sdílení je text beze změny jen `#N`.
ID routine a token jsou **jen v prostředí**, v configu jsou jen **jména** proměnných:

```json
{
  "adapters": { "sessions": "claude-routines" },
  "adapterOptions": {
    "sessions-claude-routines": {
      "tokenEnv": "CLAUDE_ROUTINE_TOKEN",
      "routines": { "implementator-sonnet": "ROUTINE_IMPLEMENTATOR_SONNET_ID", "recenzent-a": "ROUTINE_RECENZENT_A_ID" },
      "tokenEnvByRole": { "implementator-sonnet": "ROUTINE_IMPLEMENTATOR_SONNET_TOKEN", "recenzent-a": "ROUTINE_RECENZENT_A_TOKEN" }
    }
  }
}
```

| volba (`adapterOptions.sessions-claude-routines`) | výchozí | význam |
|---|---|---|
| `routines` | `{}` (`teamwain init` zapíše všechny role z `deploy/dispatch.json`) | role → jméno proměnné s ID routine (`trig_…`); role mimo mapu = `{ fired: false, error }` |
| `tokenEnv` | `CLAUDE_ROUTINE_TOKEN` | jméno proměnné s tokenem (`sk-ant-…`) pro role bez vlastního |
| `tokenEnvByRole` | `{}` | role → jméno proměnné s tokenem téže routine (token platí jen pro jednu routine) |

- **Jména proměnných bez prefixu `TEAMWAIN_`** (T9f, #245): Dispečer načítá id a tokeny ze secretu `TEAMWAIN_DISPATCH_ENV` (řádky `JMÉNO=hodnota`) a jména s vyhrazeným prefixem (`TEAMWAIN_`, `GITHUB_`, `GH_`, `RUNNER_`, `ACTIONS_`, `NODE_`, `NPM_`…) **odmítne** (`parseDotenv` v `core/dispatch/actions-state.mjs`, pravidlo `DENIED_NAME`). Výchozí jména z `init` jsou `ROUTINE_<ROLE>_ID` / `ROUTINE_<ROLE>_TOKEN`; `teamwain doctor` zakázaný prefix hlásí jako chybu `sessions-routines-prefix`, prázdnou mapu jako `sessions-routines-map` a roli bez záznamu jako `sessions-routines-role`.
- **`teamwain routines`** vypíše (a zapíše do `.teamwain/routines-setup.md`) hotový balíček každé role: název, repo, base větev, model Sonnet (Opus jen s důvodem), **žádné konektory**, spouštěč API, jména proměnných a přesný prompt z `templates/<lang>/routines/`; navíc prompt pro Claude in Chrome. Ručně zbývá jen vygenerovat token a vložit id + token do secretu (token je tajemství, vkládá ho jen uživatel).
- Limity a víc-repovost Routines (30 fire/h na rutinu, 100 fire/h na účet, repo se při `/fire` nevolí, sada repo je uložená v rutině): `docs/rozhodnuti/t35d-routines.md` (T35d, část údajů neověřena); návrh pro víc projektů: `docs/rozhodnuti/T35a-navrh.md`.
- Žádné opakování uvnitř jednoho volání: API nemá idempotenční klíč, další pokus rozhoduje volající (další tick). `429` vrací `retryAfterTs`, `5xx` / síť / timeout `outcome: 'nezname'`, `4xx` `outcome: 'chyba'`.
- Zkušební volání kontraktu (`probe: true`) nečte prostředí ani nevolá síť. Chybějící proměnná = `{ fired: false, error: 'missing environment variable(s): JMÉNO' }` (jména, nikdy hodnoty).
- Evidence spuštění (`core/dispatch/dispatch-ledger.mjs`): cesta `files.dispatchLedger` (výchozí `.teamwain/state/dispatch-ledger.jsonl`), nikdy token ani hlavičky.
- Klíč GitHub App (`core/dispatch/dispatch-identity.mjs`): `identity.keyFileEnv` = jméno proměnné s **absolutní cestou** k souboru klíče (vlastník = uid Dispečera, režim 600); klíč není v repu ani v configu. Místo proměnné smí být rovnou cesta `identity.keyFile`; `identity.patFallback` (`true` / `false`) říká, zda se při nefunkčním klíči smí zapsat pod osobním tokenem.

## Sessions (`sessions: codex`) — OpenAI Codex (T3a, #125)

Stejný princip jako u Claude: Dispečer volá `sessions.fire({ routine, payload })`, výsledek je **větev, draft PR (`Refs #N`) a komentář `## REPORT pro Chat`**, stejné štítky (`prompt:bezi` na startu, `prompt:review` po PR). Dispečer, ledger, hlídače ani recenze poskytovatele nerozlišují (test `adapters/sessions-codex/__tests__/dispatcher-parity.test.mjs`).
Pravidla agenta jsou z **jednoho zdroje**: `AGENTS.md` i `.claude/**` se renderují ze stejných šablon (`templates/cs/rules`, `templates/cs/routines`, pro projekt s `project.language: en` `templates/en/…` s návratem na cs po souborech; `agent: both` dá obojí), prompt role je stejná šablona jako u Routines, Codex-specifický text neexistuje.

### Claude vs Codex — co nastavit

| | `claude-routines` | `codex` (režim `action`) |
|---|---|---|
| platba | předplatné Claude | **předplatné ChatGPT** (`auth: chatgpt`, výchozí); alternativa `api-key` = tokeny API OpenAI za běh |
| kde běží session | Routine u Anthropic | workflow `codex-session.yml` v repu projektu → **self-hosted runner** (pro `chatgpt`) nebo hosted (`api-key`) |
| přihlášení | token Routine v prostředí Dispečera | `codex login` (ChatGPT) na runneru do trvalého `CODEX_HOME` (adresář 700, `auth.json` 600), Codex tokeny obnovuje na místě; pro `api-key` environment secret `OPENAI_API_KEY` |
| spuštění | `POST /fire` | `POST …/actions/workflows/codex-session.yml/dispatches` (token Dispečera v proměnné `dispatchTokenEnv`, oprávnění `actions: write`) |
| modely | Routine (nastavení v Claude) | `adapterOptions['sessions-codex'].models` (`small|medium|large` → jméno modelu OpenAI) |
| úrovně modelu role | podle Routine | `roleTiers` (role → úroveň; výchozí `medium`; kontrakt `sessions` úroveň nenese) |
| výstup, štítky, REPORT, Dispečer | — | **shodné** |
| připravenost před startem (`sessionsCheck`) | id a token Routine dané role jsou v prostředí | proměnná `dispatchTokenEnv` existuje a není prázdná (hodnota se nikdy nevypisuje) |
| kontroly `teamwain doctor` | `secret-names`, `placeholders`, … (společné) | navíc: `sessions-codex-runner` (chyba: `auth: chatgpt` bez self-hosted `runsOn`), `sessions-codex-environment` (chyba: prázdný `codexEnvironment`), `sessions-codex-models` (chyba: chybí model pro některou úroveň `small|medium|large`), `online-sessions-codex-public` (**varování**, jen s `--online`: `auth: chatgpt` a veřejné repo; OpenAI to nedoporučuje) |
| redakce chyb v Dispečeru | `sk-ant-…`, tokeny GitHubu | totéž + klíče OpenAI (`sk-…`, `sk-proj-…`) |

Kontroly doctoru platí pro režim `action` (režim `mention` workflow nespouští, runner / environment / modely nepotřebuje). Schéma configu už samo odmítne **prázdný** `codexEnvironment`; takový config doctor hlásí jako `config: Invalid …` ještě před kontrolou adaptéru, kontrola `sessions-codex-environment` pokrývá chybějící klíč.

Postup zapnutí: (1) účet ChatGPT s Codexem (nebo OpenAI API účet pro `api-key`); (2) GitHub environment (např. `codex-session`, doporučeno s požadovanými schvalovateli), pro `api-key` v něm secret `OPENAI_API_KEY`; (3) self-hosted runner jen pro Codex, pod vlastním uživatelem, `codex login`, `mkdir -m 700 $CODEX_HOME`, `chmod 600 auth.json`; (4) config níže, `teamwain sync`; (5) token Dispečera (`CODEX_DISPATCH_TOKEN`) s právem spouštět workflow, vystavený **pod účtem člověka** (běh spuštěný robotem, tedy i aplikací GitHubu, akce Codexu odmítne). Pozn.: OpenAI uvádí, že tento postup (auth z ChatGPT v CI) se nemá používat pro **veřejná / open-source repa**. Hosted runner s `chatgpt` jde jen přes secret (níže); hosted runner s `codexHome` i směs štítků se odmítne.

### ChatGPT bez vlastního runneru (T29)

`runsOn` = hosted štítek (např. `ubuntu-24.04`) a **bez** `codexHome` → `authStore: secret`: `auth.json` je v secretu **`CODEX_AUTH_JSON`** environmentu `codexEnvironment`, hosted runner ho pro jeden běh obnoví, Codex ho sám obnoví a poslední krok ho zapíše zpět (jen obnovený, použitelný a ne starší soubor; jinak secret zůstane). Zápis secretu umí jen token s právem zapisovat secrety (`GITHUB_TOKEN` ne): secret **`CODEX_SECRETS_TOKEN`** (fine-grained token / token GitHub App, jen tohle repo, oprávnění Secrets: write). Jen **soukromé repo** (OpenAI: ne pro veřejná). `auth.json` nejde do artefaktu, logu ani cache; hodnoty jsou maskované.

1. Environment `codexEnvironment` (doporučeno se schvalovatelem), v něm secret `CODEX_SECRETS_TOKEN`.
2. Actions → **Codex login** (`codex-login.yml`) → zadej přesnou verzi npm balíčku `@openai/codex` → souhrn běhu ukáže odkaz a jednorázový kód (`codex login --device-auth`, beta; v nastavení zabezpečení ChatGPT musí být povolené přihlášení kódem) → přihlas se → login uloží `CODEX_AUTH_JSON`. Ručně (záloha): na důvěryhodném počítači `cli_auth_credentials_store = "file"`, `codex login`, obsah `~/.codex/auth.json` do secretu (jen s `auth_mode` `chatgpt` a refresh tokenem).
3. Souběh (jen přihlášení v secretu): jedno přihlášení = jedna sériová fronta. `codex-session.yml` a `codex-login.yml` sdílejí `concurrency: codex-auth` (bez rušení běžícího); Dispečer smí mít běžet **jednu** session (`serialPlan`, pulpit: „běží po jedné, další čeká“).
4. `teamwain doctor` (`authFindings`): chybí `CODEX_AUTH_JSON` → chyba; přihlášení se víc než 16 dní neobnovilo → varování (práh je volba Teamwain, platnost refresh tokenu OpenAI neuvádí). Přihlášení po výpadku nebo 401: spusť `codex-login.yml` znovu.

```json
{
  "adapters": { "sessions": "codex" },
  "adapterOptions": {
    "sessions-codex": {
      "mode": "action",
      "auth": "chatgpt",
      "codexEnvironment": "codex-session",
      "codexHome": "/var/lib/teamwain-codex/home",
      "runsOn": ["self-hosted", "Linux"],
      "dispatchTokenEnv": "CODEX_DISPATCH_TOKEN",
      "models": { "small": "<model>", "medium": "<model>", "large": "<model>" },
      "roleTiers": { "recenzent-b": "large", "implementator": "medium" }
    }
  }
}
```

**Názvy modelů** si projekt doplní podle aktuálního seznamu OpenAI (https://developers.openai.com/codex/models); `teamwain` žádné nezná (workflow odmítne úroveň bez modelu). `teamwain init` zapíše záměrné zástupné `SET-*-MODEL`; Starter config s Codexem zapíše `teamwain init --repo owner/name --sessions codex` (hodnoty `none`, `claude-routines`, `codex`; jiná = konec s kódem 2 a nic se nezapíše).

| volba | výchozí | význam |
|---|---|---|
| `mode` | `action` | `action` = plně autonomní workflow; `mention` = komentář `@codex` v issue (**experimentální**, plán ChatGPT; neověřeno, že Codex přijme zmínku z tokenu bota ani že vznikne draft PR; výsledek `nezname`; neumí kód Recenzenta B; ověř na testovacím repu) |
| `repo` | `project.repo` | kde workflow běží |
| `workflowFile` | `codex-session.yml` | soubor, který adaptér spouští |
| `dispatchTokenEnv` | `CODEX_DISPATCH_TOKEN` | jméno proměnné s tokenem Dispečera (nikdy hodnota v configu) |
| `auth` | `chatgpt` | `chatgpt` \| `api-key` (`oidc` bez klíče zatím není) |
| `codexEnvironment` | — | GitHub environment Codex jobu (prázdný = workflow odmítne) |
| `codexHome` | — | absolutní trvalý `CODEX_HOME` mimo checkout (povinný pro `chatgpt`) |
| `runsOn` | `["self-hosted","Linux"]` / `ubuntu-24.04` | runner Codex jobu (ostatní joby jsou hosted) |

**Odhad ceny:** `chatgpt` = v rámci limitů plánu ChatGPT (žádný účet za tokeny); `api-key` = tokeny API OpenAI za běh podle ceníku zvoleného modelu (session čte repo a issue, řádově stovky tisíc vstupních tokenů; skutečné číslo změř na prvním běhu v dashboardu OpenAI, ceník v tomto repu není ověřen).

**Bezpečnost workflow:** Codex job nemá žádný GitHub token ani zápis do repa, `safety-strategy` je jen `drop-sudo` (`unsafe` a `read-only` zakázané), `.git` je po dobu běhu Codexu mimo pracovní strom. Změny vrací jako **patch (data)**; job `publish` ho aplikuje, odmítne `.github/**`, `.claude/**`, `AGENTS.md`, `CLAUDE.md`, `teamwain.config.json` a soubory z `files.*`, odkazy a submoduly, pushne větev `codex/issue-<N>-<run>` a otevře **draft PR**. Nikdy neslučuje. **Na vlastním serveru akce neběží (T59S, #1192):** `drop-sudo` bez sudo nezačne a se sudo ho uživateli runneru nevratně odebere (vyzkoušeno se skutečnou akcí). Session tam proto projde společným workflow `teamwain-lib-agent-session.yml`: `codex exec` v oddělení `bubblewrap`, uživatel runneru **bez sudo**, `bubblewrap` jednou nainstaluje správce. **Přihlášení ChatGPT na serveru:** každý běh dostane novou `CODEX_HOME` jen s `auth.json` (práva 600), po běhu se vrací jen obnovené přihlášení stejného účtu. Příkazy modelu běží ještě v ochraně samotného Codexu: přihlášení nepřečtou, do `CODEX_HOME` nezapíšou a nemají síť (tedy ani `npm install`); platí to i s API klíčem. Před každou prací se to zkusí, a když to nedrží, práce nezačne. S `auth: home` se výpis programu do záznamu běhu nedává. Neověřeno naživo: jestli do vnořeného běhu dorazí `OPENAI_API_KEY` uložený jen v prostředí; když ne, práce skončí větou o odmítnutém přihlášení. Config ani soubor `codex-session.yml` se nemění. `CODEX_HOME` se předává vstupem akce `codex-home` (proměnnou prostředí akce přepíše).

## Sessions (`sessions: agent-cli`) — obecný agent z příkazové řádky (T5b, #159)

Zobecnění workflow Codexu: krok „agent pracuje“ je vyměnitelný, zbytek je **jeden společný** (guard, prepare, claim, patch jako data, chráněné cesty, draft PR + `## REPORT pro Chat`, štítky, žádný GitHub token v kroku agenta). Adaptér `sessions-agent-cli` jen spouští workflow `agent-session.yml` (stejný dispatch, stejné třídy výsledků jako `sessions-codex`, Dispečer rozdíl nepozná). **Oprava po recenzi a otázka (T257, i `codex`; naživo nevyzkoušeno):** role `opravar` dostane číslo PR a začne, jen když je PR otevřené, z téhož repa, na větvi od session a poslední recenze této verze od účtu z `trust.actors` říká oprav (upravený komentář se nepočítá). Výsledek je další commit v témže PR, nejvýš dva pokusy, pak `needs-human`; posunutá větev zůstane beze změny. Když se oprava odmítne nebo nedokončí, napíše workflow do PR jednu větu s důvodem; po nedokončené vrátí sundané štítky a přidá `needs-human`. Dlouhý vstup se zkrátí a v REPORTu je napsáno o kolik. Otázka AI přidá do zadání komentář a štítek `teamwain:ceka-na-info`; odpověď novým komentářem dostane AI v dalším běhu. **Agent určuje config projektu** (`adapterOptions['sessions-agent-cli'].agent`, vyplní se do šablony), ne dispatch – token Dispečera agenta přepnout nemůže. Režim `mention` tu není.

| agent | co to je | jak běží headless (příkaz ve workflow) | platba / přihlášení | stav |
|---|---|---|---|---|
| `codex` | OpenAI Codex | hosted: `openai/codex-action@7c536bb…`; vlastní server: `codex exec --skip-git-repo-check --color never -c <ochrana> --model M "<prompt>"` v našem oddělení (akce tam nejde, viz výš) | `auth: home` = předplatné ChatGPT (`CODEX_HOME` na self-hosted); `api-key` = secret `AGENT_API_KEY` | **vyzkoušeno nanečisto** s 0.180.0 |
| `aider` | `aider-chat` (pip, wheel) | `aider --model M --message-file in/prompt.md --yes-always --no-auto-commits --no-gitignore --no-analytics --no-check-update …`; vidí jen soubory v gitu, proto dostane dočasný git bez historie; potřebuje Python 3.10 až 3.12 | API klíč poskytovatele (proměnnou jmenuje projekt: `apiKeyEnv`, např. `ANTHROPIC_API_KEY`) | **vyzkoušeno nanečisto** s 0.86.2; poslední vydání únor 2026, raději `opencode` |
| `opencode` | `opencode-ai` (npm) | `opencode run --auto --model provider/model "<prompt>"` | API klíč poskytovatele (`apiKeyEnv`) | **experimentální**, ale vyzkoušeno nanečisto s 1.19.6 a naostro s malým modelem v Ollamě. S `--ignore-scripts` se samo nespustí, instalace proto pustí jeho `postinstall.mjs` (bez tajemství) |
| `gemini` | Gemini CLI (`@google/gemini-cli`, npm) | `gemini --model M --approval-mode=yolo --prompt "<prompt>"` | API klíč `GEMINI_API_KEY`; `google-cloud` = Google Cloud firmy bez klíče (naživo nevyzkoušeno) | **experimentální**, ale vyzkoušeno nanečisto s 0.74.1 (všechny příznaky i `GEMINI_API_KEY` platí). Od 18. 6. 2026 Gemini CLI pro spotřebitele (Google AI Pro / Ultra, zdarma) **nahradil Antigravity CLI**; Gemini CLI zůstává pro API klíče a enterprise |
| `muse` | Muse Code od Mety (není v npm ani pip, přes 500 MB) | `muse exec --model M --workspace <projekt> --trust-workspace --approval-mode never --sandbox-network restricted --contributor-mode off --prompt-file in/prompt.md …` | API klíč `META_API_KEY` (secret `AGENT_API_KEY`); jinou proměnnou nečte | **Připravujeme**, viz „Muse Code“ níž |
| Antigravity CLI | nástupce Gemini CLI | **není v allowlistu**: headless režim (`agy -p`) už oficiální dokumentace má (antigravity.google/docs/cli/headless, 26. 12. 2026), ale program nejde připnout jako npm / pip balíček, jen stáhnout skriptem | – | neimplementováno, sleduj T59V |

Verze, které byly v registrech v den zadání (jen orientačně, **projekt si je připíná sám** v `agentVersion`): `aider-chat` 0.86.2, `opencode-ai` 1.19.6, `@google/gemini-cli` 0.74.1. **Zkouška nanečisto (T59R):** `node scripts/ai-rehearsal/run.mjs` pustí skutečné programy našimi skutečnými kroky proti vymyšlenému modelu na tomhle počítači (bez účtu a zdarma): úspěch, špatný klíč, vyčerpaný limit, neznámý model, model bez nástrojů, prázdná odpověď, krátká paměť. Pusť ji před každým zvednutím verze. Co ukáže jen skutečný účet: přihlášení, názvy modelů, kvalita práce. Doctor hlásí varování `sessions-agent-cli-experimental` u `opencode` a `gemini`; než je zapneš, vyzkoušej je na zkušebním repu (skutečný běh agenta je v tomto repu zakázán). **Vlastní model přes OpenAI-kompatibilní adresu (T76a)** — `auth: "endpoint"`, jen `aider` a `opencode` (`codex`, `gemini` adresu nepřijmou): **paměť modelu aspoň 32 768 tokenů, doporučeno 65 536**: Ollama má na běžném počítači výchozích 4 096 a delší zadání potichu uřízne (vyzkoušeno: stejný model s 4 096 úkol nesplnil, s 32 768 ano); nastav `OLLAMA_CONTEXT_LENGTH=65536`, v LM Studiu Context Length u modelu, u llama.cpp `-c 65536`; session s menší pamětí nezačne a řekne proč (Ollama, LM Studio, vLLM, llama.cpp). **Model musí umět nástroje**, jinak AI nezmění ani soubor; vLLM k tomu chce `--enable-auto-tool-choice` a `--tool-call-parser`. Vlastní server vyzkoušíš jedním příkazem: `node scripts/ai-rehearsal/run.mjs --endpoint <adresa> --model <model>`. `endpoint` = `http(s)://host[:port][/cesta]`, bez hesla a query; `models` = název modelu, který server nabízí; `apiKeyEnv` a secret `AGENT_API_KEY` jsou volitelné (server bez klíče dostane zástupnou hodnotu). Příklady: Ollama `http://server:11434/v1`, LM Studio `http://server:1234/v1`, llama.cpp `http://server:8080/v1`, vLLM `http://server:8000/v1`, OpenRouter `https://openrouter.ai/api/v1` (klíč jako secret). Aider dostane `OPENAI_API_BASE` a model `openai/<název>`; OpenCode vložený provider (`OPENCODE_CONFIG_CONTENT`, klíč přes `{env:NAME}`) a model `teamwain/<název>` (dokumentace: aider `OPENAI_API_BASE` https://aider.chat/docs/llms/openai-compat.html; OpenCode `OPENCODE_CONFIG_CONTENT` a provider `@ai-sdk/openai-compatible` https://opencode.ai/docs/providers/). OpenCode zůstává `experimentalni`: Chat 19. 12. ověřil aider; aktuální docs OpenCode popisují nový tvar (`providers`, `package`, `settings.baseURL`), Teamwain vkládá starší (`provider`, `npm`, `options`) — ověří živý běh T76c s připnutou verzí. Soukromá adresa (localhost, 10/8, 172.16/12, 192.168/16, `*.local`, `*.internal`, jedno-slovní jméno, IPv6 ULA) ⇒ `runsOn` musí obsahovat `self-hosted`; GitHub-hosted runner ji nikdy nevolá. V logu je jen host, ne celá adresa (adresa se čte jen z `teamwain.config.json` výchozí větve). Omezení: kontrola je textová, DNS jméno, které míří na soukromou IP, nepozná. `teamwain doctor --online` zavolá `GET <endpoint>/models` (jen z tvého počítače / runneru; klíč pošle jen když je uvedeno `apiKeyEnv`, a nikdy přes `http` na veřejného hosta) a ověří, že model server nabízí. **Gemini přes Google Cloud firmy, bez klíče (T45i, T45j)** — `auth: "google-cloud"`, jen `gemini`. **Nic z toho nebylo vyzkoušeno naživo**, jen proti falešnému Googlu se skutečným Gemini CLI 0.74.1. `init` / `sync` místo běžné šablony nainstaluje pod stejným jménem `agent-session.yml` variantu s `id-token: write`; její workflow se generuje z běžného (`scripts/workflows/agent-google.mjs --write`). Běh prokáže Googlu, kdo je, a přihlášení vyzkouší dřív, než pustí AI; když ho Google odmítne, důvod je v zadání. AI dostane jedno potvrzení pro jednu důvěru (platí minuty) a z něj přístup nejvýš na hodinu. O další potvrzení GitHub požádat nemůže. **Co musí udělat správce Google Cloudu:** zapnout Vertex AI; založit **vlastní Workload Identity Pool jen pro AI** (ne další provider v poolu, přes který projekt nasazuje: práva se dávají celému poolu a AI by je dostala také) a v něm OIDC provider s vydavatelem `https://token.actions.githubusercontent.com`, mapováním `google.subject = assertion.sub` a podmínkou jen na tenhle projekt a prostředí (`assertion.repository_id == '<číslo>' && assertion.environment == '<agentEnvironment>'`); této důvěře (nebo servisnímu účtu, přes který má běh jít) dát **jen** roli Vertex AI User (`roles/aiplatform.user`). Cokoli navíc by dostala i AI, a protože má otevřenou síť, prohledání výsledku nezabrání tomu, aby přístup poslala jinam. Údaje v `googleCloud` nejsou tajemství: `project` (ID projektu), `location` (`eu`, `europe-west4`…; `global` nezaručuje zpracování v EU, doctor na to upozorní), `provider` (celý název důvěry: `projects/<číslo>/locations/global/workloadIdentityPools/<pool>/providers/<provider>`) a volitelně `serviceAccount` (`<jméno>@<projekt>.iam.gserviceaccount.com`). Klíč se nezadává: `apiKeyEnv` se odmítne a secret `AGENT_API_KEY` se nechce. Špatný údaj odmítne načtení, schéma i doctor a hlášky jmenují jen pole, nikdy hodnotu. Kvalitu modelu Teamwain neposuzuje; měsíční coding plány (předplatné) automatické použití zakazují, používej API nebo vlastní server.

```json
{
  "adapters": { "sessions": "agent-cli" },
  "adapterOptions": {
    "sessions-agent-cli": {
      "agent": "aider",
      "agentVersion": "0.86.2",
      "apiKeyEnv": "ANTHROPIC_API_KEY",
      "agentEnvironment": "agent-session",
## Sessions (`sessions: github-copilot`) — GitHub Copilot cloud agent (T5a, #158)

Dispečer volá stejné `sessions.fire({ routine, payload })`; adaptér **přiřadí issue `#N` Copilotu** (`POST /repos/{repo}/issues/{n}/assignees`, assignee `copilot-swe-agent[bot]`, `agent_assignment`: `target_repo`, `base_branch`, `custom_instructions`, `custom_agent`, `model`). Copilot sám vytvoří **draft PR**. `custom_instructions` = **stejná šablona role** jako u Routines (`.claude/routines/<role>.md`, jinak oddíl `<!-- zdroj: routine/<role>.md -->` z `AGENTS.md`) + pevný výstup: draft PR s `Refs #N` a sekce `## REPORT pro Chat` **v těle PR** (Copilot neumí psát komentáře mimo vlastní PR). Šablony se čtou z kořene projektu, ve kterém běží Dispečer.

### Claude × Codex × Copilot — co nastavit

| | `claude-routines` | `codex` | `github-copilot` |
|---|---|---|---|
| platba | předplatné Claude | předplatné ChatGPT (nebo API OpenAI) | **předplatné GitHub Copilot** (Pro, Pro+, Business, Enterprise) |
| kde běží session | Routine u Anthropic | workflow v repu projektu, self-hosted / hosted runner | **GitHub** (cloud agent Copilota), bez vlastního runneru |
| co nastavit | token a ID Routine v prostředí | environment, runner, `codex login`, `models` | Copilot cloud agent zapnutý v repu, **uživatelský** token v `assignTokenEnv` |
| token Dispečera | `sk-ant-…` (Routine) | GitHub token `actions: write` | **uživatelský** GitHub token (fine-grained PAT: metadata read + actions, contents, issues, pull requests read/write; nebo GitHub App user-to-server). **Ne** instalační token aplikace |
| spuštění | `POST /fire` | `workflow_dispatch` | `POST …/issues/{n}/assignees` (před tím GraphQL `suggestedActors` = Copilot zapnut) |
| modely | Routine | `models` (OpenAI) | `models` (jména modelů Copilotu; prázdné = výchozí Copilotu) |
| úroveň role | podle Routine | `roleTiers` | `roleTiers` (výchozí `medium`) |
| kód Recenzenta B (`kod:`) | ano | ano (`action`) | **ne** (adaptér odmítne; log session čtou zapisovatelé repa) → B pustí jiný účet: `dispatch.roles.reviewerB.account` (`docs/tym.md`) |
| REPORT | komentář v PR | komentář v PR | **tělo PR** (autor PR `copilot-swe-agent[bot]` v `trust.sessionBots`, viz „Kdo smí napsat REPORT“) |
| výsledky `fire` | `ceka` / `chyba` / `nezname` / `retryAfterTs` | shodné | **shodné** (201 = `ceka`, 4xx `chyba`, 5xx / síť `nezname`, 429 a vyčerpané 403 `retryAfterTs`) |
| doctor | `secret-names`, … | `sessions-codex-*` | `sessions-copilot-token` (varování), `sessions-copilot-approval` (varování), `online-sessions-copilot-enabled` (varování, `--online`) |

```json
{
  "adapters": { "sessions": "github-copilot" },
  "adapterOptions": {
    "sessions-github-copilot": {
      "assignTokenEnv": "COPILOT_ASSIGN_TOKEN",
      "models": { "small": "<model>", "medium": "<model>", "large": "<model>" },
      "roleTiers": { "recenzent-b": "large", "implementator": "medium" }
    }
  }
}
```

| volba | výchozí | význam |
|---|---|---|
| `agent` | – (povinné) | `codex` \| `opencode` \| `gemini` \| `aider` \| `muse` (připravujeme) |
| `agentVersion` | – | **přesná** verze `x.y.z` balíčku (rozsah, `latest`, URL se odmítne); u `codex` prázdná (`CODEX_VERSION` ve workflow, 0.180.0), u `muse` také |
| `auth` | `api-key` | `api-key` = environment secret **`AGENT_API_KEY`** (workflow ho vystaví agentovi pod jménem `apiKeyEnv`); `home` = **jen `codex`**: přihlášení ChatGPT v trvalém domově `agentHome` na self-hosted runneru (absolutní cesta mimo checkout, mód 700; dva běhy naráz smí být, uloží se jen novější přihlášení, ale obnovit ho smí vždy jen jeden, proto nejlíp jeden runner a pro každý runner vlastní uživatel). `opencode`, `gemini` a `aider` s `home` nezačnou: podstrčené zadání by přihlášení mohlo odnést (T24r); `endpoint` = vlastní adresa modelu; `google-cloud` = Gemini v Google Cloudu firmy, údaje v `googleCloud` (naživo nevyzkoušeno; obojí výš) |
| `apiKeyEnv` | `OPENAI_API_KEY` (codex), `GEMINI_API_KEY` (gemini) | jméno proměnné, ze které agent čte klíč; nesmí být `GH_*`, `GITHUB_*`, `ACTIONS_*`, `RUNNER_*`, `NODE_*`, `NPM_*`, `LD_*`, `PATH`, `HOME` |
| `agentEnvironment` | – (povinné) | GitHub environment jobu agenta (secret / schvalovatelé) |
| `runsOn` | `["self-hosted","Linux"]` pro `home`, `ubuntu-24.04` pro `api-key` | runner jobu agenta (`home` na hosted runneru se odmítne) |
| `models` | – | úroveň → jméno modelu **tak, jak ho agent čeká** (u OpenCode `provider/model`); v Teamwain žádná nejsou, workflow odmítne úroveň bez modelu |
| `roleTiers`, `workflowFile` (`agent-session.yml`), `dispatchTokenEnv` (`AGENT_DISPATCH_TOKEN`), `repo` | jako u `sessions-codex` | |

**Dvě AI vedle sebe (T258): Připravujeme, výchozí stav vypnuto, naživo to neběželo.** Hlavní AI je `adapters.sessions`, má-li účet v `accounts` (data Dispečera), jinak první účet; vedlejší staví, když na její účet ukazuje `roles.implementer`. `teamwain sync` nainstaluje workflow každé AI z `accounts` (nastavení v `adapterOptions.sessions-<adaptér>`) a po vyškrtnutí ho odebere; bez vyplněného nastavení ho vynechá a `teamwain doctor` řekne, u kterého účtu co chybí. Vedlejší AI, která staví, nikdy nekontroluje; když jiná AI kontrolu neumí, změnu zkontroluje člověk. Plný nebo nefunkční účet: práce čeká, s `"fallback": true` u role ji převezme hlavní AI.

**Muse Code od Mety (`muse`, T256): Připravujeme.** Staví, plánuje a kontroluje jiná AI. Průvodce ho nenabízí a `teamwain ai meta` jen vyzkouší klíč, nic nezapíše. Zkouškou nanečisto prošla předloha zapojení (28. 12. 2026, build 1.5.5-R11585.1), tahle podoba ani skutečný účet Mety zatím ne.
- **Co smí:** jen roli Implementátor a zadání s `risk: A` v hlavičce. Ostatní role odmítne adaptér i workflow (výtky k jeho změně opraví ta druhá AI), riziko B workflow a důvod napíše do zadání. Zapíná se ručně jako vedlejší AI (další odstavec), s `agent: muse`. Zadání s rizikem B (i s chybějícím nebo nečitelným rizikem) posílá Dispečer vždy hlavní AI.
- **Program:** přesný build a kontrolní součet pro x86-64 a ARM64 jsou jen ve workflow (`MUSE_VERSION`, `MUSE_SHA256_*`), `agentVersion` zůstává prázdné. Nesouhlasí součet = nic se nespustí. Vlastní server si program nechá v `RUNNER_TOOL_CACHE` a před každým během ho znovu ověří; musí se dostat na `lookaside.facebook.com`.
- **Soukromí:** Meta se u předplatného standardně učí na kódu. Při každém běhu to vypíná přepínač `--contributor-mode off` i proměnná `MUSE_CONTRIBUTOR_MODE=0`. Síť a klíč mají příkazům modelu brát přepínač `--sandbox-network restricted` a proměnná `MUSE_SHELL_DROP_META_API_KEY=1`. Je to nastavení programu, ne ověřená věc: před zapnutím to musí potvrdit `node scripts/ai-rehearsal/run.mjs --agent muse` (hlavně případ `steal`).
- **Přihlášení:** jen klíč. `auth: home` se odmítne: nemáme ověřené, že by uložené přihlášení před příkazy schoval jako Codex. Podmínky Mety o předplatném v automatizaci mlčí.
- Vyčerpaný limit se pozná až asi po 4 minutách.

**Nejrychleji (T59W):** `teamwain ai openai | gemini | claude` (AI placená klíčem) nebo `teamwain ai own --address http://server:11434/v1` (vlastní model): klíč napřed vyzkouší, podle veřejného ceníku models.dev vybere tři modely (levný, běžný, silný) a každého se na zkoušku na něco zeptá, doplní nastavení a vypíše, co zbývá na GitHubu; bez `--yes` nic nezapíše a klíč nikam neuloží. Ručně: `teamwain init --repo owner/name --sessions agent-cli --agent aider` (u `--sessions agent-cli` pojmenuje `--agent` agenta, který pracuje; hodnoty `claude|agents-md|both` pro soubory pravidel se nepřekrývají), pak doplnit `SET-*` a `agentVersion` v configu, založit environment a secret, `teamwain sync`, `teamwain doctor`.

**Bezpečnost (stejné hranice jako Codex):** job agenta má `contents: read`, žádný GitHub token, `persist-credentials: false`, `.git` je po dobu běhu mimo pracovní strom. Balíček se instaluje v **samostatném kroku bez secretu** (npm `--ignore-scripts`, pip jen wheel `--only-binary=:all:`, připnutá verze), agent se spouští v podshellu, který zahodí vše kromě `PATH`, `HOME` a jedné proměnné s klíčem (klíč nejde přes argv). Síť k poskytovateli modelu agent potřebuje, k GitHubu žádné přihlašovací údaje nemá (blokování sítě na hosted runneru workflow neumí; hranice je absence tokenu). Změny vrací jako patch (data); `publish` odmítne `.github/**`, `.claude/**`, `AGENTS.md`, `CLAUDE.md`, config a `files.*`, symlinky a submoduly, nikdy nespouští kód z patche a nikdy neslučuje. Připnutí verze nechrání před kompromitací samotného balíčku v registru (hash se nekontroluje); proto agent běží bez tokenu a s klíčem jen v clean env.
Zapnutí: `teamwain init --repo owner/name --sessions copilot` (zápis `github-copilot`; `github-copilot` se bere také). Token jen v prostředí Dispečera, v configu je jen jeho **jméno**.

**Pozor na CI:** workflowy na PR od Copilota může být nutné ručně schválit (Settings › Actions › General › „Approve and run workflows for pull requests from Copilot“) — jinak CI na draft PR neběží a review čeká. Doctor to připomíná vždy (nelze to z API ověřit).

**REPORT v těle PR** čte Dispečer, hlídka i recenze od T5a2: viz „Kdo smí napsat REPORT“ níž (`trust.sessionBots`).

## Build (`build: codemagic`) — mobilní buildy, volitelně (T5e, #169)

Nový, **volitelný** typ adaptéru. Umí na externím CI (dnes Codemagic) **spustit build a zjistit jeho stav**. Výchozí `build: none` = nic se nespustí, chování Teamwain se nemění. Nic v kapitánovi ani v okně adaptér **nevolá**: zapojení do vlaku je samostatné rozhodnutí Filipa, tady je jen připravené API a ruční příkaz.

> **Původní projekt dnes Codemagic spouští tagem mimo Teamwain, beze změny.** Tento adaptér se v něm nepoužívá.

Kontrakt (`core/adapters/contract.mjs`, `BUILD_*`): `start({ ref, workflow?, labels? }) → { started, id?, outcome, error? }` (`outcome` = `spusteno` | `vypnuto` | `chyba`), `status({ id }) → { state: queued|building|finished|failed|canceled|unknown, url? }`. Nikdy nevyhazuje; `probe: true` nevolá síť ani prostředí.

```json
{
  "adapters": { "build": "codemagic" },
  "adapterOptions": {
    "build-codemagic": {
      "tokenEnv": "CODEMAGIC_API_TOKEN",
      "appId": "<id aplikace z URL v Codemagicu>",
      "workflowId": "ios-release",
      "workflows": { "android": "android-release" }
    }
  }
}
```

- **Token** je jen v prostředí (proměnná pojmenovaná `tokenEnv`), v configu je jen její **jméno**. Nikdy se nevypíše (redakce výstupu i chyb). `appId` a `workflowId` jsou identifikátory, ne tajemství.
- `--workflow NAME` smí jen **jméno** z `workflows`; holé id z příkazové řádky adaptér odmítne. Bez `--workflow` se použije `workflowId`.
- `ref`: `main` nebo `refs/heads/<větev>` (pošle `branch`), `refs/tags/<tag>` (pošle `tag`). Vždy právě jedno z nich.
- Jen HTTPS na pevný host `codemagic.io`, bez přesměrování, timeout 15 s, **jeden pokus** (opakovaný POST by mohl spustit druhý build).

Zapnutí a ruční použití:

```bash
teamwain init --repo owner/name --build codemagic     # config s placeholdery SET-...
teamwain doctor                                       # chybí appId / workflowId / proměnná s tokenem
teamwain build start --ref main [--workflow android] [--label nightly] [--json]
teamwain build status --id <buildId> [--json]
```

Výstupní kódy: `start` 0 = spuštěno, 1 = nespuštěno (vypnuto / chyba), 2 = špatný vstup; `status` 0 = queued / building / finished, 1 = failed / canceled, 2 = špatný vstup, 3 = stav nezjištěn.

**Co je ověřeno a co ne** (oficiální docs Codemagic, 10. 12. 2026): cesty `POST /api/v3/apps/{app_id}/builds` a `GET /api/v3/builds/{build_id}`, hlavička `x-auth-token`, klíče `workflow_id` a právě jedno z `branch` / `tag`. **Neověřeno** (docs je neuvádějí): přesné pole s id buildu v odpovědi, hodnoty stavů a klíč `labels`. Adaptér je čte tolerantně a neznámý stav je `unknown`; podrobnosti `docs/rozhodnuti/T5e-build-codemagic.md`. Před ostrým použitím vyzkoušej na zkušebním projektu.

## Build (`build: eas`) — Expo / EAS Build přes EAS CLI (T14h3, #349)

Druhý adaptér druhu `build`: postaví instalovatelnou appku (APK / IPA) přes EAS. Kontrakt je stejný jako u `codemagic` (`start`, `status`, `redact`, `diagnose`), adaptér se **nezapojuje** do kapitána ani okna a ručně se spouští přes `teamwain build start|status`. Preview (`eas update`) není build a tímto adaptérem se neřeší.

```json
{
  "adapters": { "build": "eas" },
  "adapterOptions": {
    "build-eas": {
      "tokenEnv": "EXPO_TOKEN",
      "projectId": "SET-EAS-PROJECT-ID",
      "profile": "preview",
      "profiles": { "store": "production" },
      "platform": "android"
    }
  }
}
```

- `tokenEnv` je **jméno** proměnné s tokenem (`EXPO_TOKEN`), ne token. Token se čte jen z prostředí a předává se jen do prostředí procesu CLI, nikdy do argumentů ani do výstupu.
- `profile` / `profiles` = profily z `eas.json`; `--workflow NAME` vybírá jméno z `profiles`, bez něj platí `profile`. `platform` je `android` nebo `ios` (jeden build = jedna platforma, `all` se odmítá).
- `projectId` je identifikátor projektu (ne tajemství); zástupná hodnota `SET-…` je chyba v `teamwain doctor` i v adaptéru.
- EAS CLI se spouští přes `execFile` s polem argumentů, **bez shellu**, jen podpříkazy `build` a `build:view`, s minimálním prostředím (jen `PATH`, `HOME`, `LANG`, `TMPDIR`, `CI` a token), s timeoutem a **jedním pokusem** (opakované `eas build` by mohlo spustit druhý build). `ref` slouží jen jako popisek buildu (`--message`); CLI staví právě vyčtený strom, takže ref musí být před spuštěním vyčtený.
- CLI musí být nainstalované s **připnutou verzí**: `npm i -g eas-cli@<verze>`. Nepoužívej `npx eas` bez verze.

```bash
teamwain init --repo owner/name --build eas     # config s placeholdery SET-...
teamwain doctor                                 # projectId, profil, proměnná s tokenem
EXPO_TOKEN=… teamwain build start --ref main
teamwain build status --id <id-buildu>
```

**Co je ověřeno a co ne:** nic z výstupu CLI zatím není ověřeno (spike T14h2 čeká na Filipův účet). Parser čte JSON tolerantně (šum kolem, pole i objekt, neznámá pole ignoruje), stavy `NEW`, `IN_QUEUE`, `IN_PROGRESS`, `FINISHED`, `ERRORED`, `CANCELED`, `PENDING_CANCEL` mapuje na stavy kontraktu a cokoli jiného je `unknown`. **Neověřeno:** tvar výstupu `eas build --json` a `eas build:view --json`, názvy stavů, přepínač `--message`. `labels` se přijímají (kontrakt), ale do CLI se nepředávají. Před ostrým použitím vyzkoušej na zkušebním projektu.

## Kdo smí napsat REPORT — `trust.sessionBots` (T5a2, #162)

Dispečer, hlídka i recenze berou `## REPORT pro Chat` od autorů v `trust.actors`. Session poskytovatele ale REPORT nemusí psát pod účtem vlastníka. Proto nový klíč `trust.sessionBots` (výchozí `[]`, jen loginy ve tvaru `name[bot]` a přesný známý login `Copilot`, nikdy volný vzor). Bot v něm se počítá **výhradně jako REPORT** — nikdy jako `chat-ok`, schválení, klepnutí, veto, kód Recenzenta, START ani STOP.

| poskytovatel | kdo REPORT publikuje | co patří do `trust.sessionBots` | kde se REPORT hledá |
| --- | --- | --- | --- |
| `claude-routines` | session pod účtem vlastníka (`trust.actors`) | nic | komentář PR |
| `codex` | job `publish` přes `GITHUB_TOKEN` | `github-actions[bot]` | komentář PR |
| `agent-cli` | job `publish` přes `GITHUB_TOKEN` | `github-actions[bot]` | komentář PR |
| `github-copilot` | Copilot cloud agent (PR i tělo jsou od něj) | `copilot-swe-agent[bot]` **a** `Copilot` (T5a3, login autora PR není v docs doložen) | **tělo PR** |

- `teamwain init --sessions codex|agent-cli|copilot` boty doplní sám (u Copilota oba tvary loginu). `teamwain doctor`: adaptér, kterému v `sessionBots` chybí kterýkoli jeho login = chyba `sessions-bot-missing` (jedna za každý chybějící); login zároveň v `trust.actors` a `trust.sessionBots` = chyba `sessions-bot-actor`.
- **Tělo PR** se počítá jen když (1) autor PR je v `sessionBots`, (2) tělo má řádek začínající `## REPORT pro Chat` a (3) PR byl aktualizován **po** hlavě (`updated_at` > `headDate`; bez kteréhokoli údaje = nic). Tělo nemá vlastní čas vzniku, proto má REPORT z těla čas `headDate + 1 ms` a podnět klíče = otisk sekce REPORT (změna textu = nový podnět; štítek nebo komentář, které jen posunou `updated_at`, ne).
- Omezení: GitHub neříká, kdy se tělo upravilo. Po nové hlavě tak může platit starý REPORT z těla, dokud ho agent nepřepíše. Důsledek je jen předčasné spuštění recenze (recenze vždy posuzuje aktuální hlavu); schválení z toho nevzniká.
- `github-actions[bot]` smí psát každý workflow repa. Proto je jeho důvěra úzká a fail-closed: jen REPORT, a jen v config klíči, který je ve výchozím stavu prázdný. Test `core/dispatch/__tests__/session-bots.test.mjs` hlídá, že `sessionBots` zná jen hledače REPORTu.
- **Výběr PR pro Hlídku (T5a3, #168):** `chatCandidates` (Hlídka Chatu) a `isOwnDraft` (hromadný výpis hlídka-fakta) vybírají PR od aktérů **i od `sessionBots`** (`isWatchedAuthor`). Je to jen „PR je vidět v hlídce“: podnět (oprav / potřebuje Chat / REPORT), STOP, chat-ok, Opravář i schválení čtou komentáře dál jen přes `trust.actors`, takže komentář bota na takovém PR nikdy není podnět ani chat-ok. Zprávu člověku o zastavené změně (T236) píše zapnutá Hlídka na Opusu, bez ní Hlídka na Sonnetu; bez Hlídky (výchozí po založení), bez jejího tokenu nebo po vyčerpaných pokusech ji napíše skript bez AI (T238, `core/ops/stopped-message.mjs`). Detail: `docs/rozhodnuti/T5a3-hlidka-pr-od-botu.md`.

## Druhá AI na kontrolu — `review.second` (T240, #1534)

Připravuje se, zapnout zatím nejde a žádnou službu jsme naživo nevyzkoušeli. Druhá AI jen radí, nic neschvaluje. Platí jen její přesný účet a jen odpověď k aktuální verzi změny. Vlastní AI (`own`) potřebuje účet, který není v `trust.actors`:
```json
"addons": { "second-ai-review": true },
"review": { "second": { "provider": "own", "account": "nase-kontrola[bot]", "say": "@nase-kontrola review", "scope": "risk-b", "waitMinutes": 120 } }
```

## Firebase (`deploy: firebase`) — jen čtecí kontroly produkce, rotace tajemství, frozen (T4g, #171)

Teamwain **nikdy nezapisuje do IAM ani do produkce**. Níže jsou jen kontroly a texty příkazů, které spouští člověk. Rozhodnutí: `docs/rozhodnuti/T4g-hranicni.md`.

### Rotace tajemství — `files.secretRotation`

Soubor projektu (JSON) se jmény, lhůtami a datem poslední rotace. **Nikdy hodnota tajemství.** Text, který vypadá jako hodnota, je chyba a nevypíše se.

```json
{
  "schemaVersion": 1,
  "secrets": [
    { "name": "MAIL_API_KEY", "maxAgeDays": 90, "lastRotated": "2026-10-01" },
    { "name": "NEW_KEY", "maxAgeDays": 180, "lastRotated": null, "warnDays": 21 }
  ]
}
```

- `teamwain secrets status` (stav každého tajemství), `teamwain secrets plan <JMÉNO>|--all` (neutrální plán s `<PROJECT_ID>`, `<REGION>`, `<OLD_VERSION>`; příkazy spouští člověk), `teamwain secrets notify [--min overdue|due-soon|no-date] [--dry-run]` (zpráva přes notify adaptér).
- `teamwain doctor`: po lhůtě a datum v budoucnosti = chyba, bez data a blížící se lhůta = varování.

### Frozen kopie — `adapterOptions.deploy-firebase.frozen`

```json
{ "dir": "functions/src/frozen", "manifest": "deploy/frozen-snapshot.json", "entries": ["functions/src/legacy/index.ts"], "srcDir": "functions/src", "core": { "name": "@acme/core", "srcDir": "packages/core/src" } }
```

Bez klíče `frozen` je izolace vypnutá a `registry-check` to řekne. S ním hlídá, a se zamčenou funkcí v registru to samé zastaví i plán nasazení (T94q #1008): frozen funkce sahá jen do zamčené kopie, živá do ní nesahá, kopie odpovídá manifestu. Kopii vytvoří `node adapters/deploy-firebase/bin/frozen-snapshot.mjs --config teamwain.config.json --ref <commit>` (čte jen git, `--check` ověří shodu).

### Čtecí kontroly (`teamwain doctor --online`)

Token do proměnné pojmenované v `doctor.gcpTokenEnv` (výchozí `GCP_ACCESS_TOKEN`). Bez tokenu doctor vypíše jedno varování „NEBĚŽELO“. Povolené jsou jen GET a čtecí POST (`:getIamPolicy`, logging `entries:list`, Firestore `:runQuery`); cokoli jiného se odmítne před sítí.

| Id | Co hlídá |
|---|---|
| `online-gcp-rollback-iam` | nasazovací účet (`workflows.deployerSa`) má `roles/run.developer` na projektu a `roles/iam.serviceAccountUser` na runtime účtech; chybí-li, je to **chyba** s příkazem pro člověka |
| `online-gcp-invoker` | event / schedule funkce má invokera |
| `online-gcp-public-invoker` | event / schedule funkce nemá veřejného invokera (`allUsers`) |

Totéž samostatně: `adapters/deploy-firebase/bin/iam-rollback-check.mjs --config C [--deployer EMAIL] [--token-env NAME]`, `bin/invoker-audit.mjs [--only a,b] [--days N] [--dry-run]`, `bin/runtime-sa-inventory.mjs [--json] [--fn NAME] [--map]`.

### IAM pro rollback — příkazy pro člověka (Teamwain je nespouští)

Když `online-gcp-rollback-iam` hlásí chybu, spustí je vlastník projektu ručně. Zástupné hodnoty nahraď jmény z configu (`adapterOptions.deploy-firebase.projectId`, `workflows.deployerSa`, runtime účty z `files.runtimeSa`).

```bash
# 1) role pro rollback na projektu (jednou)
gcloud projects add-iam-policy-binding <PROJECT_ID> \
  --member=serviceAccount:<DEPLOYER_SA_EMAIL> \
  --role=roles/run.developer --condition=None

# 2) actAs na KAŽDÝ runtime účet funkcí (opakuj pro každý)
gcloud iam service-accounts add-iam-policy-binding <RUNTIME_SA_EMAIL> \
  --project=<PROJECT_ID> \
  --member=serviceAccount:<DEPLOYER_SA_EMAIL> \
  --role=roles/iam.serviceAccountUser
```

Nikdy `roles/owner` ani `roles/editor`. Po změně spusť `teamwain doctor --online` znovu.
