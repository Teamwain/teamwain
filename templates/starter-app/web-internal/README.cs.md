# __APP_NAME__

Interní appka firmy. Dostane se do ní jen ten, koho správce přidal na stránce „Lidé ve firmě“ (složka `web-internal-people`, nastav ji jako první).

- Zámek `src/index.mjs` běží před každým souborem i daty. Ověří přihlášení od Cloudflare a při **každém** načtení se zeptá seznamu lidí.
- Chybí nastavení, přihlášení nebo odpověď seznamu? Appka ukáže jen „Zamčeno“.
- Vlastní appku piš do `src/app.mjs` a `public/`. Vše v `public/` je za zámkem.
- Zápisy (vše kromě GET a HEAD) musí přijít z adresy appky (hlavička `Origin`), jinak je zámek odmítne. Jeden zápis smí mít nejvýš 1 MB (`MAX_BODY` v `src/index.mjs`).

## Nastavení

Nic z toho není tajné. V `wrangler.toml` vyplň:

1. `name`: jméno appky, každá appka jiné. Stejné jméno by přepsalo jinou appku.
2. `TEAM_DOMAIN`: jméno firmy v Cloudflare, tedy `firma.cloudflareaccess.com`.
3. Nasaď appku: `npx wrangler deploy` (brána `people-gate` už musí běžet). V Zero Trust musí být zapnutý způsob přihlášení **One-time PIN** (Integrations → Identity providers → Add new identity provider).
4. V Cloudflare přiřaď appce pravidlo „Lidé“ v rozsahu **All traffic**. Předvolené „Previews only“ nestačí.
5. `ACCESS_AUD`: číslo appky (64 znaků). Opiš ho **až po** přiřazení pravidla, změní se s ním.
6. Stejné číslo přidej na stránce „Lidé ve firmě“ mezi appky a pusť do ní lidi.
7. Po vyplnění `ACCESS_AUD` nasaď znovu: `npx wrangler deploy`.

Než vložíš skutečná data, otevři appku v anonymním okně. Nesmí ukázat nic z obsahu.

Důvod zamčení je v záznamech Workeru: `no-valid-sign-in` (přihlášení nebo nastavení), `not-on-the-list` (člověk není přidaný), `list-unavailable` (seznam neodpovídá).
