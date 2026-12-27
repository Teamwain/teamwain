# Lidé ve firmě

Seznam lidí a appek, do kterých smějí. Běží celý v Cloudflare firmy, nikdo jiný ho nevidí. Dvě části nad jednou databází:

| Část | Kdo na ni smí | Co umí |
|---|---|---|
| `people-gate` (`wrangler.gate.toml`) | veřejná | jen odpoví bráně Cloudflare, zda člověka pustit. Dotaz bez podpisu Cloudflare odmítne. |
| `people-admin` (`wrangler.admin.toml`) | jen správci | přidat, odebrat, pustit do appky, historie změn |

## Nastavení (jednou)

Než začneš: v Zero Trust → **Integrations → Identity providers → Add new identity provider** zapni **One-time PIN**. Bez něj nikomu nepřijde kód.

1. V Cloudflare založ databázi D1 `people` a zvol **EU**. Není to předvolené a později to změnit nejde. Její číslo vyplň v obou souborech `wrangler.*.toml` (`database_id`).
2. V obou souborech vyplň `TEAM_DOMAIN` (`firma.cloudflareaccess.com`).
3. Vytvoř tabulky a nasaď bránu: `npx wrangler d1 migrations apply people --remote -c wrangler.gate.toml`, pak `npx wrangler deploy -c wrangler.gate.toml`.
4. Bránu `people-gate` nastav jako **veřejnou**. Je to jediná veřejná část. Podpisový klíč si vytvoří sama a uloží ho do databáze; nikdo ho nevkládá.
5. V Zero Trust založ pravidlo „Lidé“ typu **External Evaluation**: Evaluate URL = adresa brány + `/evaluate`, Keys URL = adresa brány + `/keys`. Nepřidávej do něj e-maily.
6. V `wrangler.admin.toml` vyplň `FIRST_ADMIN_EMAIL` (první správce) a nasaď: `npx wrangler deploy -c wrangler.admin.toml`. Appce `people-admin` nastav přístup **jen pro členy účtu Cloudflare**, rozsah **All traffic**. Pak vyplň její číslo do `ADMIN_AUD` a nasaď znovu.
7. Otevři `people-admin` a hned přidej druhého správce. I on musí být členem účtu Cloudflare, jinak se do správy nedostane. Sám se odeber, až když se mu přihlášení povede.
8. Nepovinné: v `wrangler.admin.toml` vyplň `GITHUB_MEMBERS_URL` (stránka členů vaší organizace na GitHubu) a `APPS_URL` (stránka s firemními appkami, přijde do pozvánky). Obě začínají `https://`. Prázdné = stránka ukáže jen text bez odkazu.

## Role

| Role | V appkách | Ve správě lidí |
|---|---|---|
| uživatel | jen appky, do kterých ho pustíš | nesmí |
| tvůrce | stejně jako uživatel | nesmí; musí být i ve firemním GitHubu, tam ho přidej zvlášť |
| správce | stejně jako uživatel | mění seznam lidí |

## Každý den

- **Přidat:** e-mail → „Přidat“ → „Pustit do“ appky. Kdo má jinou doménu e-mailu než správci, na toho se stránka před uložením zeptá.
- **Pozvat:** u člověka otevři „Pozvánka“ → „Zkopírovat“ nebo „Otevřít v mém e-mailu“. Posíláš ji ty ze svého e-mailu, správa lidí nic neodesílá. Je v ní přesný e-mail a věta „Nepřišel kód? Požádej správce o přidání.“ Kdo není na seznamu, kód nedostane, i když stránka tvrdí, že odešel.
- **Odebrat:** „Odebrat“. Appky ho při dalším načtení nepustí, i když je ještě přihlášený. U tvůrce a správce stránka připomene, odkud ho odebrat ještě: z firemního GitHubu, z Cloudflare (členové účtu) a z firemního účtu AI. Sama to neudělá. Člověka, který byl tvůrcem nebo správcem dřív, odeber odtud také.
- **Vrátit omylem odebraného:** „Nedávno odebraní“ → „Vrátit“, do 30 dní. Vrátí se i jeho přístupy do appek. Správce se vrátí jako uživatel, správcem ho musíš udělat znovu.
- Posledního správce odebrat nejde.

## Jak dlouho se co drží

Úklid běží sám jednou denně v `people-admin`, takže po uplynutí lhůty údaje smaže nejpozději následující den. Do historie zapíše „smazány staré záznamy“, bez jmen a e-mailů.

| Co | Jak dlouho | Potom |
|---|---|---|
| odebraný člověk: e-mail, role, appky a čas odebrání | 30 dní | smaže se a vrátit ho nejde |
| historie změn, i s e-maily odebraných lidí | 12 měsíců | smaže se |

- Lhůty jsou na jednom místě, v `src/retention.mjs`. **Než je začneš používat, ať je potvrdí právník firmy.**
- Smazané údaje zůstanou ještě v historii databáze, kterou vede Cloudflare: 30 dní, na bezplatném tarifu 7 dní.
- Cloudflare si vede vlastní záznam změn v účtu firmy 18 měsíců. Úklid na něj nesahá.
- **Firma, která seznam už má:** spusť tři příkazy z části „Zavřít všechny appky“ v uvedeném pořadí. Bez úpravy databáze odebrání funguje, ale vrátit člověka nejde, úklid neběží a nejde přidat tvůrce. Lidé, přístupy a historie úpravou projdou beze změny.

## Zavřít všechny appky

Ukradený notebook nebo podezření: v `people-admin` stiskni „Zavřít všechny appky pro lidi“ a potvrď. Od další otázky se nikdo nedostane do žádné appky, ani správce. Zkus pak kteroukoli appku otevřít a za minutu stránku obnov: má ukázat „Brána to potvrdila“. Potvrzení platí 10 minut. Data zůstanou, správa lidí funguje dál a v historii je, kdo a kdy zavřel. Odeber, komu nevěříš, a stiskni „Otevřít appky“.

- **Co to neudělá:** nezastaví automatické úlohy uvnitř appek, neodhlásí nikoho z Cloudflare a spojení, které už běží, může chvíli dožít.
- **Firma, která seznam už má:** v tomhle pořadí `npx wrangler d1 migrations apply people --remote -c wrangler.gate.toml`, `npx wrangler deploy -c wrangler.gate.toml`, `npx wrangler deploy -c wrangler.admin.toml`. Dokud první krok neuděláš, appky fungují jako dřív a tlačítko chybí. Se starou bránou by tlačítko nic nezavřelo. **Bránu nenasazuj postupně po procentech:** při dvou verzích najednou starší pouští lidi, zatímco stránka tvrdí zavřeno. Pak znovu nasaď všechny appky, ať lidem při zavření ukážou „Appky firmy jsou teď zavřené“. Kdo se teprve přihlašuje, uvidí jen odmítnutí od Cloudflare.
- **„Zavření nejde potvrdit, appky mohou být otevřené“:** brána se od zavření nebo posledních 10 minut neozvala, nebo běží starší verze, která tlačítko nezná. Zkus otevřít kteroukoli appku a za minutu stránku obnov. Hláška zůstala? 1. V Zero Trust → **Access controls → Applications** u každé appky odeber pravidlo „Lidé“ a stiskni **Revoke existing tokens**; `people-admin` nech být. 2. Spusť tři příkazy z předchozího bodu. 3. Vrať pravidlo „Lidé“ jedné appce a zkus ji otevřít. Až stránka zavření potvrdí, vrať ho i ostatním. Po návratu ke starší bráně může stránka ještě 10 minut ukazovat staré potvrzení.
- **„Nejde zjistit, jestli jsou appky zavřené“:** v databázi chybí tabulka `stop`, nebo má jiný tvar. Má-li jiný tvar, napřed ji smaž: `npx wrangler d1 execute people --remote -c wrangler.gate.toml --command "DROP TABLE stop"`. Novou vytvoří ji `npx wrangler d1 execute people --remote -c wrangler.gate.toml --file migrations/0002_stop.sql`; appky pak budou otevřené. **Trvá-li podezření, hned je znovu zavři.**
- **Po návratu databáze v čase (Time Travel):** vrátil se i starý stav appek a starý seznam lidí. Hned zkontroluj, co stránka ukazuje, appky znovu zavři a znovu odeber, koho jsi mezitím odebral. Vrátily se i smazané údaje, úklid je smaže při dalším běhu.
- **Ukradený notebook správce:** zloděj by appky zase otevřel. Proto **jiný správce** napřed v `people-admin` ukradenému účtu stiskne „Udělat uživatelem“ nebo „Odebrat“, pak ho odhlásí z Cloudflare (Zero Trust → **Team & Resources → Users** → člověk → **Action → Revoke**) a odebere z členů účtu Cloudflare. Teprve potom appky zavře.

## Když něco nejde

- **Po aktualizaci brány** hned znovu nasaď všechny appky, a naopak. Do té doby ukazují „Zamčeno“ (v záznamu `not-on-the-list`).
- **Seznam neodpovídá:** appky zůstanou zamčené. Správce se do `people-admin` dostane jako člen účtu Cloudflare, brána k tomu není potřeba.
- **Co zámek nezaručí:** správce účtu Cloudflare může zámky vypnout nebo změnit databázi přímo. Proto ať je jich málo a mají dvoufázové ověření.
- V databázi je i podpisový klíč. Její zálohu nikomu neposílej a nedávej ji do repozitáře.
- Firma má mít **placený tarif Workers**. Brána je veřejná: na bezplatném tarifu ji cizí člověk zahltí dotazy, vyčerpá denní limit a appky zůstanou zamčené.
