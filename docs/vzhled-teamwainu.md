# Vzhled Teamwainu

Jediný zdroj hodnot (barvy, písmo, mezery, zaoblení) je `brand/theme.css`; písma jsou v `brand/fonts/`, znak v `brand/mark.svg`.

Teamwain staví software pro lidi, kteří nejsou z IT. Vypadá jako noční obloha: klid, tma, pár věcí svítí. Svítí jen to, co je důležité.

## Pět pravidel, která platí všude

1. **Jedna obrazovka, jedna věc.** Člověk do tří vteřin ví, co má udělat. Všechno ostatní je menší nebo schované.
2. **Oranžová znamená „teď ty“.** `accent` má jedno hlavní tlačítko a bod u věci, která čeká na člověka. Jediná výjimka je souhvězdí, kde svítí hotové části. Nikdy nadpisy, ikony v menu ani ozdoby.
3. **Mluvíme jako člověk.** „Schválit a zveřejnit“, ne „Merge PR“. Žádné zkratky, čísla změn ani názvy souborů. Technický detail je pod „Pro IT“.
4. **Nic nepředstíráme.** Žádná vymyšlená čísla, falešné náhledy ani tlačítka, která jen pošlou jinam bez varování.
5. **Prázdno je součást návrhu.** Když váháš, uber. Další karta je poslední možnost.

## Barvy

- Výchozí je režim podle zařízení, tmavý i světlý jsou rovnocenné.
- Plochy se liší jemně: `bg`, na něm `card`, na ní `raised`. Bez stínů a přechodů.
- `ok`, `warn` a `error` mají vedle sebe vždy slovo. Barva sama nic neznamená.
- Oranžový text na světlém pozadí je `accent-text`, ne `accent` (ten nemá dost kontrastu).
- Stará zelená ani fialová se nepoužívají.

## Písmo

- `hero` a `title` jsou Space Grotesk, všechno ostatní Inter. Obě s českou diakritikou, uložené u nás, ne načítané od Googlu.
- Nejvýš tři velikosti na obrazovce. Nejmenší je 14 px.
- Velká písmena jen na začátku věty. Nikdy CELÉ SLOVO VELKÝMI ani strojopis jako ozdoba.

## Rozložení

- Přehled: menu vlevo, obsah v jednom sloupci do 760 px. Průvodce: jen obsah, na střed, do 680 px.
- Na telefonu je pole pro nápad dole u palce a hlavní tlačítko přes celou šířku.
- Mezi částmi `space-6`, v kartě `space-5`. Karta není nikdy v kartě.
- Tabulky a grafy patří na podstránku, ne na přehled.

## Pohyb

- Krátký a s důvodem: 120 až 200 ms, jen aby bylo vidět, že se něco stalo.
- Rozsvícení hvězdy po schválení je jediný slavnostní okamžik (do 600 ms).
- Kdo má v zařízení vypnuté animace, nevidí žádné.

## Ikony a obrázky

- Jednoduché čárové ikony, tloušťka 2, zaoblené konce. Jen tam, kde pomáhají najít věc. Žádná emoji v rozhraní.
- Žádné ilustrace z fotobank ani obrázky robotů.

## Přístupnost (vždy)

- Text má kontrast aspoň 4,5:1, okraj pole aspoň 3:1.
- Na co se kliká, je vysoké aspoň `tap` (44 px). Všechno jde ovládat klávesnicí a obrys je vidět.

## Psaní

| Místo | Pište |
|---|---|
| Merge PR #13 | Schválit a zveřejnit |
| Deployment failed | Nepovedlo se zveřejnit. Nic se neztratilo, zkoušíme to znovu. |
| Issue created | Zapsáno. AI začne za chvíli. |
| No data | Zatím nic nečeká. Napiš, co má appka umět dál. |

## Appky, které si lidé postaví

Dostanou stejný základ: rozložení, písmo Inter, velikosti, zaoblení a přístupnost. Nedostanou naši oranžovou, znak ani souhvězdí. Hlavní barvu navrhne AI podle toho, co appka dělá, a člověk ji schválí s první verzí.
