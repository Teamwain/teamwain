# __APP_NAME__

Interní appka firmy. Dostane se do ní jen ten, koho správce přidal na stránce „Lidé ve firmě“ (složka `web-internal-people`, nastav ji jako první).

- Zámek `src/index.mjs` běží před každým souborem i daty. Ověří přihlášení od Cloudflare a při **každém** načtení se zeptá seznamu lidí.
- Chybí nastavení, přihlášení nebo odpověď seznamu? Appka ukáže jen „Zamčeno“.
- Vlastní appku piš do `src/app.mjs` a `public/`. Vše v `public/` je za zámkem.
- Zámek každé odpovědi přepíše hlavičky `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` a `X-Frame-Options: DENY`. Soubory appky tak nejde načíst z jiné appky firmy, uložit do mezipaměti ani vložit do rámu.
- Zápisy (vše kromě GET a HEAD) musí přijít z adresy appky (hlavička `Origin`), jinak je zámek odmítne. Jeden zápis smí mít nejvýš 1 MB (`MAX_BODY` v `src/index.mjs`).

## Citlivá data = vlastní účet

Appky firmy sdílejí jeden účet Cloudflare. Appka, kde jsou **mzdy, zdraví nebo hodnocení lidí**, patří do **samostatného účtu Cloudflare**. Jen samostatný účet appky opravdu oddělí; kontrola níže chrání ostatní appky. Špatný kód ale pořád může poslat ven data **své** appky a vypnout její vlastní zámek.

## Co si appka může vzít od firmy

Když má firma správu nastavenou, je v `env.COMPANY` spojení, které samo ví, která appka se ptá. Každá odpověď může být `{ error }`: appka musí fungovat i bez ní a říct člověku lidsky, co se děje. `const { rows, error } = await env.COMPANY.call('read', 'Sklad: Zásoby')`

| Volání | Co vrátí |
|---|---|
| `look` | název, barvu, logo, písmo a řádky do zápatí. Použij je místo vlastních. |
| `template`, jméno nebo druh (`document`, `slides`, `table`, `drawing`, `email`) | šablonu firmy jako soubor |
| `fill`, šablona, `{ pole: hodnota }` | hotový soubor s vyplněnými `{{poli}}`; chybějící pole vyjmenuje |
| `knowledge`, jméno (bez jména = seznam) | podklad z knihovny firmy |
| `publish`, jméno, `{ columns, rows }` | nabídne tabulku ostatním appkám; `wanted: false` = zatím ji nikdo nečte |
| `offers`, `ask`, tabulka, `{ columns, why }` | co je k mání a žádost o propojení; rozhodne správce |
| `read`, tabulka | `{ columns, rows, at }`, jen povolené sloupce; `at` vždy ukaž, data mohou být starší |
| `open` nebo `text`, připojená složka, hodnota jejího sloupce `Content` | ten soubor: `{ name, bytes }`, nebo slova z něj `{ name, text, whole }` (Word, PowerPoint, prostý text; `whole: false` = není to všechno, řekni to); PDF a obrázek dá `no-text` |
| `think`, `{ task, data, max }` | odpověď AI; `task` je pevný text appky, to, co napsali lidé, patří do `data` |

Vzhled a šablony nikdy nekopíruj do projektu natrvalo: správce je mění na jednom místě. AI v appce jen navrhuje, výsledek vždy potvrdí člověk.

## Nastavení

**Nejrychleji:** `npx --yes github:teamwain/teamwain#v0.7.1 office app …` (návod ve složce `web-internal-people`) udělá kroky 2 až 5 za tebe. Ruční postup:

Nejdřív nastav seznam lidí (`web-internal-people`). Žádný z údajů není tajný. Zapisuješ je do Cloudflare, ne do repozitáře, aby je změna kódu nemohla přepsat. Dělá to správce, ne běžný uživatel.

1. **GitHub:** zamkni hlavní větev, ať se změna dostane dovnitř jen po schválení. U soukromého repozitáře je k tomu potřeba placený GitHub Team.
2. **Cloudflare:** Workers & Pages → Create application → GitHub → vyber repozitář. Jméno musí mít každá appka jiné; stejné jméno by přepsalo jinou appku. Nastav:
   **V kartě „Set up your application“ se nejdřív posuň dolů.** Pole Deploy command, Preview command a proměnné jsou vidět až potom. Bez nich by nasazení proběhlo výchozím `npx wrangler deploy` bez kontroly.
   - **Build command:** nech prázdné.
   - **Proměnné sestavení (Build variables):** `SKIP_DEPENDENCY_INSTALL` s hodnotou `1` a `TEAMWAIN_CARD` s druhým řádkem níže. Je to karta appky: co v ní není schválené, to se nenasadí.
   - **Enable Preview Builds:** vypni. Do příkazu pro náhledy (Preview command) navíc napiš `exit 1`. Jinak by neschválený kód běžel s klíčem ke všem tvým appkám.
   - **Build cache:** vypni.
   - **Deploy command:** zkopíruj celý první řádek. V obou řádcích nahraď slova `SET_…` (tabulka níže). `SET_ACCESS_AUD` zatím nech.

```sh
V=SET_TEAMWAIN_COMMIT && APP=$PWD && cd "$(mktemp -d)" && git init -q tw && git -C tw fetch -q --depth 1 https://github.com/teamwain/teamwain "$V" && git -C tw checkout -q "$V" && node tw/core/security/bin/internal-guard.mjs --app "$APP" --out ready && cd ready && npx --cache "$(mktemp -d)" --yes wrangler@4.177.0 deploy
```

Do proměnné `TEAMWAIN_CARD`:

```text
--name SET_APP_SLUG --team SET_TEAM_DOMAIN --aud SET_ACCESS_AUD
```

| Slovo | Co tam patří |
|---|---|
| `SET_TEAMWAIN_COMMIT` | dlouhý kód (40 znaků) verze Teamwainu, ze stránky vydání na GitHubu; jméno verze (`v1.2.3`) neprojde |
| `SET_APP_SLUG` | jméno appky z kroku 2 |
| `SET_TEAM_DOMAIN` | jméno firmy v Cloudflare, tedy `firma.cloudflareaccess.com` |
| `SET_ACCESS_AUD` | číslo appky, viz krok 4 |

3. Nasaď. V Zero Trust musí být zapnutý způsob přihlášení **One-time PIN** (Integrations → Identity providers → Add new identity provider). Přiřaď appce pravidlo „Lidé“ v rozsahu **All traffic**. Předvolené „Previews only“ nestačí. **Každá appka má v Access vlastní aplikaci jen se svou adresou**, a tedy vlastní číslo. Sdílená aplikace ani `*.firma.workers.dev` nepatří k appce: se stejným číslem seznam lidí appky nerozliší.
4. **Teprve teď** opiš číslo appky (64 znaků), s pravidlem se mění. Dej ho do proměnné `TEAMWAIN_CARD` místo `SET_ACCESS_AUD` a spusť nasazení znovu.
5. Stejné číslo přidej na stránce „Lidé ve firmě“ mezi appky a pusť do ní lidi.

**Appka potřebuje databázi nebo úložiště souborů?** Založí je správce (databázi v EU) a připíše na konec proměnné `TEAMWAIN_CARD`: `--d1 číslo-databáze`, u úložiště `--r2 jméno` (v EU `--r2 eu/jméno`). Nikdy nepřidávej databázi `people` ani databázi jiné appky. Appka má tu stejnou uvedenou ve `wrangler.toml`.

**Nasazení se zastavilo?** Důvod je v záznamu v Cloudflare na řádku `internal-guard`. Nic se nenasadilo, běží dál předchozí verze. Kontrolu neobcházej: nenasazuj z počítače a příkaz nezkracuj. Appka nesmí mít vlastní sestavení ani balíčky npm. V hlavní složce nesmí mít ani soubory, které určují verze nástrojů: `.tool-versions`, `.nvmrc`, `.node-version`, `.python-version`, `runtime.txt`, `.ruby-version`, `.go-version`, `.bun-version`, `.yarnrc.yml`, `.yarnrc`, `.npmrc`, `bunfig.toml`. Cloudflare je čte ještě před kontrolou a ta tomu nezabrání, jen appku nenasadí. Skutečná data proto vlož až po dokončení živé zkoušky, která to prověřuje.

Než vložíš skutečná data, otevři appku v anonymním okně. Nesmí ukázat nic z obsahu.

Důvod zamčení je v záznamech Workeru: `no-valid-sign-in` (přihlášení nebo nastavení), `not-on-the-list` (člověk není přidaný, nebo brána a appka mají různou verzi), `apps-closed` (správce zavřel všechny appky), `list-unavailable` (seznam neodpovídá).

Po aktualizaci brány (`web-internal-people`) hned znovu nasaď všechny appky, a naopak. Do té doby ukazují „Zamčeno“.
