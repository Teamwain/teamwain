# Správa firmy

Seznam lidí a appek, nástěnka, hlídání, knihovna firmy a zálohy. Běží celé v Cloudflare firmy, nikdo jiný to nevidí. Čtyři části nad jednou databází:

| Část | Kdo na ni smí | Co umí |
|---|---|---|
| `people-gate` (`wrangler.gate.toml`) | veřejná | jen odpoví bráně Cloudflare, zda člověka pustit. Dotaz bez podpisu Cloudflare odmítne. |
| `people-admin` (`wrangler.admin.toml`) | jen správci | lidé a přístupy, přehled appek, knihovna, propojení, AI, návrat dat, historie změn |
| `company-desk` (`wrangler.desk.toml`) | každý na seznamu | nástěnka: appky, do kterých člověk smí, „něco nefunguje“ a žádost o přístup. Kdo za appku odpovídá, tu odpovídá kolegům |
| `company-core` (`wrangler.core.toml`) | nikdo, nemá adresu | hlídá appky, dělá zálohy, vrací nepovedené verze, předává appkám data, která správce povolil |

## Nastavení (jednou)

Potřebuješ účet Cloudflare firmy a Node.js 22 (nebo GitHub Codespace, tam už je). V Cloudflare napřed zapni přihlašování: https://one.dash.cloudflare.com, zvol název firmy a tarif Free. Pak spusť (`v0.8.0` nahraď poslední verzí):

```sh
npx --yes github:teamwain/teamwain#v0.8.0 office setup --admin tvuj@email.cz
```

1. Příkaz ukáže odkaz, na kterém vznikne jednorázový klíč se vším, co je potřeba. Klíč vlož do okna, není vidět a nikam se neuloží.
2. Napřed vypíše plán. Provede ho stejný příkaz s `--yes`: databázi v EU, čtyři části, zámky, hlídače i klíče, každý jen na jednu věc. Nakonec zvenku zkusí, že jsou zámky zavřené.
3. Otevři Správu a hned přidej druhého správce. I on musí být členem účtu Cloudflare. Sám se odeber, až když se mu přihlášení povede.
4. Klíč z prvního kroku smaž, odkaz příkaz vypíše.
5. Lidem pošli pozvánku, až je pustíš aspoň do jedné appky. Kdo je jen v Lidech, kód na e-mail nedostane.

Do Správy se správci přihlašují účtem Cloudflare, vlastní OAuth aplikaci na GitHubu nezakládej. **Chceš po nich i druhý krok (třeba telefon)?** V Zero Trust dej stejné pravidlo, jaké má Správa (`Teamwain: administrators`), i App Launcheru (Access controls → Access settings). Telefon se přidává v něm, bez pravidla se tam nikdo nedostane.

Příkaz můžeš pustit znovu kdykoli, co už je, nechá být. Přidat jde i později: `--mail-from upozorneni@firma.cz` (zprávy správcům e-mailem, doména musí být zapnutá v Cloudflare Email), `--server` (zálohy na firemní server), `--renew` (nové klíče, třeba po odchodu správce), `--github firma` (připomínka při odebrání tvůrce pak vede rovnou na členy vaší organizace, `GITHUB_MEMBERS_URL`). Do pozvánky přijde adresa nástěnky (`APPS_URL`).

**Nová appka:** `office app --name sklad --title "Sklad" --project firma/sklad --data --admin tvuj@email.cz --yes`. Založí zámek, databázi, řádek v seznamu a připojí projekt, takže se schválená změna nasadí sama. Dokud v ní nikoho nepovolíš, nedostane se tam nikdo. U první appky chce příkaz ještě druhý klíč, kterým Cloudflare appky nasazuje (odkaz ukáže). **Ten nemaž.** Smí měnit programy firmy, proto ho nikomu nedávej. Nakonec příkaz počká, jak první nasazení dopadlo.

**Odešel člověk, který druhý klíč vytvořil?** Appky běží dál, jen se přestanou nasazovat změny. Pusť `office refresh --new-key --yes`: vytvoříš nový klíč a dostanou ho všechny appky.

Příkaz si nikdy nevezme program ani databázi, které sám nezaložil. Pravidlo, které někdo ze zámku odebral, sám nevrátí, jen to řekne.

**Nová verze Teamwainu:** `office setup` a potom `office refresh`, obojí s `--yes`. Druhý příkaz znovu nasadí všechny připojené appky, stará a nová brána si nerozumí.

## Co správce najde na přehledu

- **Appky:** jak je která důležitá. Kritickou hlídáme pořád, běžnou v pracovní době, pomocníka jen po změně. Hlídá obyčejný program, ne AI, takže to nestojí žádné tokeny.
- **Nepovedená změna** se do několika minut vrátí k předchozí verzi sama. O tom, a o každé opravě vydané appky, dostanou správci zprávu. Data se tím nevracejí.
- **Knihovna:** barvy, logo a písmo firmy, šablony (Word, PowerPoint, Excel, výkres DXF) a vědomosti. Appky si je berou odtud, nová verze platí hned všude a předchozí jde vrátit. Soubory s makry nepřijme. Než začneš stavět další appku, stáhni si tam „Pro stavbu další appky“ a soubor přilož v průvodci k nápadu, AI pak zná od začátku pravidla napsaná jako text nebo Word. Co se do souboru nevejde, na konci vyjmenuje (u hodně položek řekne jen kolik jich ještě je) a přiložíš to zvlášť. **Prověřené weby:** stránka „Weby“ drží seznam webů, ze kterých AI při stavbě čte bez ptaní. U webu, kam může psát kdokoli, se zeptá podruhé. Seznam je v souboru „Pro stavbu další appky“; Claudeovi v cloudu a Copilotu ho musíš vložit do jejich nastavení a po každé změně znovu, stránka řekne kam.
- **Propojení:** co si appky smějí předat. Nic neteče samo, povoluješ jednotlivé sloupce, jen ke čtení a kdykoli to zastavíš. Appka, která smí číst citlivé údaje, se tím označí jako citlivá a zůstane tak i po zrušení propojení, kopie jí už zůstala. Označení sundáš jen ty na její stránce.
- **Microsoft 365:** připojí vybraný soubor (Word, Excel, PowerPoint, PDF…), celou složku i s podsložkami nebo seznam ze SharePointu, jen ke čtení a bez uloženého hesla. **Pozor na práva:** připojením dostane soubor, složka nebo seznam v Microsoftu vlastní práva a přestane je přebírat z webu; komu dáte přístup k celému webu později, musí ho k téhle věci dostat zvlášť. Patří sem i soubory z Teams. Uvidíš začátek a potvrdíš, co smíme appkám nabídnout; do té doby z toho nikam nic nejde. Obsah souborů je sloupec `Content`: bez něj appka vidí jen názvy, a zaškrtnout ho musíš ty. Soubor vydáme, jen když v připojené složce právě teď stojí. Poznámkový blok, zástupce a podsložka, kam nesmíme, jsou jen vyjmenované; soubor s vlastními právy se nemusí ukázat vůbec. Text přes 2 000 znaků v jedné buňce končí značkou `[…]`. Přečteme nejvýš 2 000 souborů nebo asi 30 složek a u seznamu 12 sloupců s lidmi nebo z jiného seznamu, víc nepřipojíme a řekneme to. Když nám přístup skončí, appky data přestanou dostávat. Stránka vypíše krátký skript, který pustí správce Microsoftu v https://shell.azure.com, a druhý jen pro firmy, které chtějí i seznamy. Poštu a chaty z Teams zatím nečte. **Google** má stejná pravidla: Tabulky, Dokumenty, Prezentace, jiné soubory, celé složky i sdílené disky. Správce Googlu jednou spustí krátký skript v https://shell.cloud.google.com a firma dostane adresu; appka uvidí jen to, co s touhle adresou někdo nasdílí jako čtenáři. Firma, která má sdílení ven zakázané, ho musí pro tuhle adresu povolit. Připojit nasdílenou věc může každý správce nástěnky, i když ji sám v Googlu nevidí. Změnu poznáme podle času poslední úpravy, takže tabulka se vzorci `IMPORTRANGE` nebo `NOW` může být starší, než vypadá. Dokumenty Googlu čteme jako Word, Excel a PowerPoint, každý nejvýš 10 MB.
- **Notion, Slack a Dropbox:** stejná stránka a stejná pravidla (jen čtení, nic bez potvrzení). **Notion** a **Slack** klíčem, který si firma vyrobí a my ho uložíme zamčený; stránka vypíše, kde a s jakými právy. Z Notionu přečteme stránku jako text, nebo databázi jako tabulku (asi 2 900 řádků, sloupce známe podle čísla, ne podle názvu; propojené záznamy a tlačítka vynecháme), jen to, co s propojením někdo sdílí. Ze Slacku zprávy jednoho kanálu, kam někdo robota pozval, za posledních 90 dní; odpovědi ve vláknech jen jako počet, soukromé zprávy nikdy, jména kolegů jen ve sloupci `Who`, který se sám nezaškrtne. **Dropbox** přihlášením: jedna složka jen pro nástěnku, zbytek nevidíme. „Odpojit“ smaže klíč i přečtená data; u Dropboxu ukončí přístup i u něj, klíče Notionu a Slacku zrušíte tam. Souhrn (`rollup`) přes víc než 25 záznamů počítá Notion v téhle odpovědi nepřesně; buňka s 25 a víc lidmi končí značkou `[…]`. Vyzkoušené jen na smyšlených službách.
- **Kalendáře z Googlu a Microsoft 365:** kdy, co, kde a stav, 30 dní zpět a 180 dopředu. U Googlu se kalendář nasdílí s adresou firmy, u Microsoftu správce přidá schránku do skupiny „Company desk calendars“ (text pro něj je na stránce); jiné schránky nevidíme. Popis, pozvané ani odkaz do schůzky nečteme, soukromá událost je jen čas. Na skutečném účtu zatím neověřeno.
- **AI:** klíč Claude, ChatGPT, Gemini nebo adresa vlastního modelu. Je vypnutá, dokud ji nezapneš, a zapíná se každé appce zvlášť i s měsíčním stropem dotazů a tokenů (peníze omez u poskytovatele). Co appka pošle, odejde tak, jak je, proto appka s citlivými údaji potřebuje od tebe ještě jedno povolení. Umí i projít popisy appek a navrhnout propojení; data appek při tom nevidí a rozhoduješ ty.
- **Data zpátky v čase:** databázi appky vrátíš o hodinu, na ráno nebo na zvolený čas (30 dní zpět, na bezplatném tarifu 7). Jde to vzít zpět.
- **Používání:** které appky lidé opravdu otevírají a které 30 dní nikdo neotevřel. Je vypnuté, zapneš ho na stránce „Používání“; lidem to napřed řekni. Ukládá se, kolikrát se appka který den otevřela; kam smí méně než 5 lidí, tam jen měsíc posledního otevření. Kdo to byl, neukládáme, ale kam smí jediný člověk, tam je to jasné i tak. Nic se samo nezastaví. Souhrn „po 30 dnech“ jde stáhnout.
- **Kdo za appku odpovídá:** na stránce appky vybereš vlastníka a zástupce ze seznamu lidí. Pouštějí do ní kolegy, kteří o to na nástěnce požádají; nic jiného nemění a sami tím přístup nezískají. O appce s citlivými údaji rozhoduje vždy správce. Vlastní žádost si nikdo neschválí. Kolegům se appka ukáže, jen když to u ní zaškrtneš, a to názvem a větou, k čemu je. Odejde-li vlastník, rozhoduje zástupce, jinak správce, a appka hlásí „Potřebuje vlastníka“.
- **Záznam:** kdo, kdy, co a u které appky, za 12 měsíců. Jde stáhnout jako tabulka.
- **Podklady pro IT a právníka:** jeden soubor podle toho, co je opravdu nastavené. Je to vlastní hodnocení, ne certifikát.

## Zálohy

Každou noc vznikne kopie každé databáze a uloží se do úložiště R2 v účtu firmy v EU; drží se 90 dní, pak je Cloudflare smaže. Zámek proti smazání nemají: kdo spravuje účet Cloudflare, může je smazat dřív, třeba když o výmaz někdo požádá. Pravidlo nastaví `office setup` jen v úložišti, které samo založilo, nebo v prázdném bez pravidla mazání; u jiného to řekne a lhůtu nastavíš ty. R2 musíš v Cloudflare jednou zapnout (chce platební kartu, prvních 10 GB je zdarma). **Na firemní server:** pusť `office setup --server --yes`, na server zkopíruj `server/pull-backups.mjs` a soubor `company-server.env` a každou hodinu spouštěj `node --env-file=company-server.env pull-backups.mjs /zalohy`. Server se ptá sám, do firmy se nic neotevírá. Skript po 90 dnech smaže soubory, které sám vytvořil, ale poslední kopii každé appky nechá vždycky; po nové verzi Teamwainu ho zkopíruj znovu. Kopie seznamu lidí zůstává v cloudu, je v ní podpisový klíč. Obnovu si jednou za čtvrt roku vyzkoušej na zkušební databázi.

## Role

| Role | V appkách | Ve správě lidí |
|---|---|---|
| uživatel | jen appky, do kterých ho pustíš | nesmí |
| tvůrce | stejně jako uživatel | nesmí; musí být i ve firemním GitHubu, tam ho přidej zvlášť |
| správce | stejně jako uživatel | mění seznam lidí |

## Každý den

- **Přidat:** e-mail → „Přidat“ → „Pustit do“ appky. Kdo má jinou doménu e-mailu než správci, na toho se stránka před uložením zeptá. Kód na e-mail člověku přijde, až když smí aspoň do jedné appky.
- **Pozvat:** u člověka otevři „Pozvánka“ → „Zkopírovat“ nebo „Otevřít v mém e-mailu“. Posíláš ji ty ze svého e-mailu, správa lidí nic neodesílá. Je v ní přesný e-mail a věta „Nepřišel kód? Požádejte správce o přidání.“ Kdo není na seznamu, kód nedostane, i když stránka tvrdí, že odešel.
- **Odebrat:** „Odebrat“. Appky ho při dalším načtení nepustí, i když je ještě přihlášený. U tvůrce a správce stránka připomene, odkud ho odebrat ještě: z firemního GitHubu, z Cloudflare (členové účtu) a z firemního účtu AI. Sama to neudělá. Člověka, který byl tvůrcem nebo správcem dřív, odeber odtud také.
- **Vrátit omylem odebraného:** „Nedávno odebraní“ → „Vrátit“, do 30 dní. Vrátí se i jeho přístupy do appek. Správce se vrátí jako uživatel, správcem ho musíte udělat znovu.
- Posledního správce odebrat nejde.

## Jak dlouho se co drží

Úklid běží sám jednou denně v `people-admin`, takže po uplynutí lhůty údaje smaže nejpozději následující den. Do historie zapíše „smazány staré záznamy“, bez jmen a e-mailů.

| Co | Jak dlouho | Potom |
|---|---|---|
| odebraný člověk: e-mail, role, appky a čas odebrání | 30 dní | smaže se a vrátit ho nejde |
| historie změn, i s e-maily odebraných lidí | 12 měsíců | smaže se |
| e-mail správce u toho, co nastavil (soubory, propojení, weby, nastavení), když už není na seznamu lidí | 12 měsíců | nahradí se slovy „odebraný správce“ |
| zálohy v cloudu | 90 dní | smažou se, zpravidla do dne |
| zprávy od kolegů správci | 12 měsíců, od odebraného člověka 30 dní | smažou se |
| žádost o přístup do appky | do odpovědi, nejdéle 12 měsíců; zamítnutá 30 dní | smaže se, potom jde požádat znovu |
| kolikrát se která appka který den otevřela, pod 5 povolených lidí jen měsíc (jen když počítání zapneš) | 400 dní | smaže se |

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
