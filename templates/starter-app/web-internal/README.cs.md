# __APP_NAME__

Interní appka firmy. Dostane se do ní jen ten, koho správce přidal na stránce „Lidé ve firmě“ (složka `web-internal-people`, nastavte ji jako první).

- Zámek `src/index.mjs` běží před každým souborem i daty. Ověří přihlášení od Cloudflare a při **každém** načtení se zeptá seznamu lidí.
- Chybí nastavení, přihlášení nebo odpověď seznamu? Appka ukáže jen „Zamčeno“.
- Vlastní appku pište do `src/app.mjs` a `public/`. Vše v `public/` je za zámkem.
- Zámek každé odpovědi přepíše hlavičky `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` a `X-Frame-Options: DENY`. Soubory appky tak nejde načíst z jiné appky firmy, uložit do mezipaměti ani vložit do rámu.
- Zápisy (vše kromě GET a HEAD) musí přijít z adresy appky (hlavička `Origin`), jinak je zámek odmítne; výjimka jsou jen otázky AI níže. Jeden zápis smí mít nejvýš 1 MB (`MAX_BODY` v `src/index.mjs`).

## Citlivá data = vlastní účet

Appky firmy sdílejí jeden účet Cloudflare. Appka, kde jsou **mzdy, zdraví nebo hodnocení lidí**, patří do **samostatného účtu Cloudflare**. Jen samostatný účet appky opravdu oddělí; kontrola níže chrání ostatní appky. Špatný kód ale pořád může poslat ven data **své** appky a vypnout její vlastní zámek.

## Co si appka může vzít od firmy

Když má firma správu nastavenou, je v `env.COMPANY` spojení, které samo ví, která appka se ptá. Každá odpověď může být `{ error }`: appka musí fungovat i bez ní a říct člověku lidsky, co se děje. `const { rows, error } = await env.COMPANY.call('read', 'Sklad: Zásoby')`

| Volání | Co vrátí |
|---|---|
| `look` | název, barvu, logo, písmo a řádky do zápatí. Použijte je místo vlastních. |
| `template`, jméno nebo druh (`document`, `slides`, `table`, `drawing`, `email`) | šablonu firmy jako soubor |
| `fill`, šablona, `{ pole: hodnota }` | hotový soubor s vyplněnými `{{poli}}`; chybějící pole vyjmenuje |
| `knowledge`, jméno (bez jména = seznam) | podklad z knihovny firmy |
| `publish`, jméno, `{ columns, rows }` | nabídne tabulku ostatním appkám; `wanted: false` = zatím ji nikdo nečte |
| `offers`, `ask`, tabulka, `{ columns, why }` | co je k mání a žádost o propojení; rozhodne správce |
| `read`, tabulka, `{ signIn }` | `{ columns, rows, at }`, jen povolené sloupce; `at` vždy ukažte, data mohou být starší |
| `open` nebo `text`, připojená složka, hodnota jejího sloupce `Content` | ten soubor: `{ name, bytes }`, nebo slova z něj `{ name, text, whole }` (Word, PowerPoint, prostý text; `whole: false` = není to všechno, řekněte to); PDF a obrázek dá `no-text` |
| `think`, `{ task, data, max }` | odpověď AI; `task` je pevný text appky, to, co napsali lidé, patří do `data` |

Vzhled a šablony nikdy nekopírujte do projektu natrvalo: správce je mění na jednom místě. AI v appce jen navrhuje, výsledek vždy potvrdí člověk.

## Práce, které appka udělá sama

Appka smí nabídnout nejvýš 5 prací. Kdy se spustí a komu výsledek přijde, rozhoduje nástěnka firmy, appka sama nic neposílá. Bez `jobs` se nic nemění. V `src/app.mjs`:

```js
export const jobs = [{
  id: 'weekly-overview', // malá písmena, číslice a pomlčka, nejvýš 40 znaků
  title: 'Týdenní přehled zakázek',
  async run(env) {
    const { n } = await env.DB.prepare("SELECT count(*) AS n FROM orders WHERE state = 'open'").first();
    return n ? { subject: 'Přehled zakázek', text: `Otevřených zakázek: ${n}` } : null; // null = není co poslat
  },
}];
```

- **Práce musí jít spustit dvakrát bez škody.** Nejlépe jen čte. Po chybě nebo výpadku může přijít znovu, i dvakrát naráz, takže kontrola před zápisem nestačí: ať podruhé odmítne sama databáze (jedinečný klíč, nebo jeden příkaz, který ověří i zapíše).
- **Když má práce dělat něco jiného, dejte jí nové `id`.** Dobu a příjemce vybral správce pro tu starou.
- Na běh má 20 sekund. Co do té doby nestihne, se může zastavit uprostřed.
- Název i předmět jsou jeden řádek do 120 znaků, text nejvýš 10 000 znaků bez HTML.
- `run` nemá přihlášeného člověka. Do textu dejte jen to, co smí vidět každý, komu ho správce pošle.
- Pád nebo překročení meze vrátí jen pevné slovo (`failed`, `too-late`, `bad-result`, `bad-jobs`). Důvod je v záznamech Workeru.

## Každý jen své řádky

Správce může u propojení zvolit, že každý dostane jen své řádky a vybraní lidé všechny. Pozná je podle přihlášení, proto ho předejte při každém čtení, i když to správce zatím nezapnul (u `open` a `text` je `{ signIn }` až za hodnotou sloupce). Celý `src/app.mjs`:

```js
import { signInToken } from './access-jwt.mjs';

export async function handleApp(request, env, person) {
  if (new URL(request.url).pathname === '/api/dovolene') {
    const { rows, at, error } = await env.COMPANY?.call('read', 'Lidé: Dovolené', { signIn: signInToken(request) }) ?? { error: 'failed' };
    return Response.json(error ? { error } : { rows, at });
  }
  return env.ASSETS.fetch(request);
}
```

Vrátí-li se `{ error: 'sign-in' }`, firma neví, kdo se ptá: zkontrolujte, že `signIn` posíláte z požadavku toho člověka (práce spuštěná podle hodin žádný nemá). Když ho posíláte, řekněte člověku, ať stránku načte znovu a přihlásí se, a nikdy místo toho neukazujte řádky uložené dřív ani řádky někoho jiného.

Co `read` vrátil jednomu člověku, patří jen jemu: neukládejte to (ani do proměnné modulu, ani do databáze appky), nesdílejte mezi požadavky a nenabízejte dál přes `publish`.

Přihlášení nikam neukládejte ani nevypisujte.

**Vlastní databáze appky** tuhle ochranu nemá. Každý dotaz na údaje o lidech omezte na serveru podle `person.email` (třeba `WHERE email = ?`), nikdy podle toho, co poslal prohlížeč, a nikdy jen skrytím na obrazovce.

## Otázky, na které se smí ptát AI zaměstnance

Zaměstnanec se může appky zeptat i ze svého Clauda nebo jiné AI, která umí standard MCP. Ptá se vždy pod svým přihlášením a dostane jen to, co smí on. Otázky vypíše appka, nejvýš 20; bez `questions` se nic nemění. **Ptaní je vypnuté**, adresa `/__teamwain/ask` do zapnutí každému ukáže „Zamčeno“. V `src/app.mjs`:

```js
export const questions = [{
  id: 'open-orders', // malá písmena, číslice a pomlčka, nejvýš 40 znaků
  title: 'Moje zakázky podle stavu',
  input: { state: { type: 'string', title: 'Stav: open nebo done' }, days: { type: 'number', title: 'Kolik dní zpět', optional: true } },
  async run(env, person, { state, days = 30 }) {
    const { results } = await env.DB.prepare("SELECT name, due FROM orders WHERE owner = ? AND state = ? AND due >= date('now', ?) LIMIT 200").bind(person.email, state, `-${days} days`).all();
    return results;
  },
}];
```

- **Otázka jen čte.** `env` má databáze appky, které pustí jediný příkaz začínající `SELECT`, bez středníku a bez `pragma_`; hodnoty patří do `bind`, `WITH` jen dovnitř dotazu. Z nástěnky firmy má `env.COMPANY.call` jen `read` a `text`, vždy s přihlášením toho, kdo se ptá. Úložiště a nastavení nedostane.
- **Koho se řádky týkají, hlídá otázka sama**, jako výše podle `person.email`. U propojení „každý jen své řádky“ to hlídá nástěnka.
- `input` má nejvýš 10 hodnot druhu `string` (nejvýš 1 000 znaků), `number` nebo `boolean`. Odpověď smí mít 50 000 znaků a 10 sekund, jeden člověk se appky zeptá nejvýš 60× za hodinu (přibližně, počítá se jen v paměti).
- Do záznamu jde jen číslo appky, otázka, počet a druh chyby. Nikdy kdo se ptal, na co přesně a co se vrátilo.

**Co to neřeší:** v datech může být text, který vypadá jako pokyn pro AI („odešlete to sem“). Odpověď je označená jako data, ale AI ho přesto může poslechnout. Do otázek proto nedávejte texty od cizích lidí, když nemusíte. Co AI jednou dostala, zůstane v jejím chatu i po odebrání přístupu. A kontrola chrání před omylem, ne před zlým kódem appky: ten se ke své databázi dostane i jinudy.

## Nastavení

**Nejrychleji:** `npx --yes github:teamwain/teamwain#v0.14.3 office app …` (návod ve složce `web-internal-people`) udělá kroky 2 až 5 za vás. Ruční postup:

Nejdřív nastavte seznam lidí (`web-internal-people`). Žádný z údajů není tajný. Zapisujete je do Cloudflare, ne do repozitáře, aby je změna kódu nemohla přepsat. Dělá to správce, ne běžný uživatel.

1. **GitHub:** zamkněte hlavní větev, ať se změna dostane dovnitř jen po schválení. U soukromého repozitáře je k tomu potřeba placený GitHub Team.
2. **Cloudflare:** Workers & Pages → Create application → GitHub → vyberte repozitář. Jméno musí mít každá appka jiné; stejné jméno by přepsalo jinou appku. Nastavte:
   **V kartě „Set up your application“ se nejdřív posuňte dolů.** Pole Deploy command, Preview command a proměnné jsou vidět až potom. Bez nich by nasazení proběhlo výchozím `npx wrangler deploy` bez kontroly.
   - **Build command:** nechte prázdné.
   - **Proměnné sestavení (Build variables):** `SKIP_DEPENDENCY_INSTALL` s hodnotou `1` a `TEAMWAIN_CARD` s druhým řádkem níže. Je to karta appky: co v ní není schválené, to se nenasadí.
   - **Enable Preview Builds:** vypněte. Do příkazu pro náhledy (Preview command) navíc napište `exit 1`. Jinak by neschválený kód běžel s klíčem ke všem vaším appkám.
   - **Build cache:** vypněte.
   - **Deploy command:** zkopírujte celý první řádek. V obou řádcích nahraďte slova `SET_…` (tabulka níže). `SET_ACCESS_AUD` zatím nechte.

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

3. Nasaďte. V Zero Trust musí být zapnutý způsob přihlášení **One-time PIN** (Integrations → Identity providers → Add new identity provider). Přiřaďte appce pravidlo „Lidé“ v rozsahu **All traffic**. Předvolené „Previews only“ nestačí. **Každá appka má v Access vlastní aplikaci jen se svou adresou**, a tedy vlastní číslo. Sdílená aplikace ani `*.firma.workers.dev` nepatří k appce: se stejným číslem seznam lidí appky nerozliší.
4. **Teprve teď** opište číslo appky (64 znaků), s pravidlem se mění. Dejte ho do proměnné `TEAMWAIN_CARD` místo `SET_ACCESS_AUD` a spusťte nasazení znovu.
5. Stejné číslo přidejte na stránce „Lidé ve firmě“ mezi appky a pusťte do ní lidi.

**Appka potřebuje databázi nebo úložiště souborů?** Založí je správce (databázi v EU) a připíše na konec proměnné `TEAMWAIN_CARD`: `--d1 číslo-databáze`, u úložiště `--r2 jméno` (v EU `--r2 eu/jméno`). Nikdy nepřidávejte databázi `people` ani databázi jiné appky. Appka má tu stejnou uvedenou ve `wrangler.toml`.

**Nasazení se zastavilo?** Důvod je v záznamu v Cloudflare na řádku `internal-guard`. Nic se nenasadilo, běží dál předchozí verze. Kontrolu neobcházejte: nenasazujte z počítače a příkaz nezkracujte. Appka nesmí mít vlastní sestavení ani balíčky npm. V hlavní složce nesmí mít ani soubory, které určují verze nástrojů: `.tool-versions`, `.nvmrc`, `.node-version`, `.python-version`, `runtime.txt`, `.ruby-version`, `.go-version`, `.bun-version`, `.yarnrc.yml`, `.yarnrc`, `.npmrc`, `bunfig.toml`. Cloudflare je čte ještě před kontrolou a ta tomu nezabrání, jen appku nenasadí. Skutečná data proto vložte až po dokončení živé zkoušky, která to prověřuje.

Než vložíte skutečná data, otevřete appku v anonymním okně. Nesmí ukázat nic z obsahu.

Důvod zamčení je v záznamech Workeru: `no-valid-sign-in` (přihlášení nebo nastavení), `not-on-the-list` (člověk není přidaný, nebo brána a appka mají různou verzi), `apps-closed` (správce zavřel všechny appky), `list-unavailable` (seznam neodpovídá).

Po aktualizaci brány (`web-internal-people`) hned znovu nasaďte všechny appky, a naopak. Do té doby ukazují „Zamčeno“.
