# Vzhled Teamwainu

Jediný zdroj hodnot (barvy, písmo, mezery, zaoblení) je `brand/theme.css`; písma jsou v `brand/fonts/`, znak v `brand/mark.svg`, přepínač světlého a tmavého vzhledu v `brand/theme.js`.

Teamwain staví software pro lidi, kteří nejsou z IT. Přehled a průvodce jsou čisté a světlé: bílá plocha, barva jen tam, kde něco říká. Noční obloha je na webu teamwain.app a vlevo v průvodci (#1116), pracovní plocha vedle ní zůstává bílá.

## Pět pravidel, která platí všude

1. **Jedna obrazovka, jedna věc.** Člověk do tří vteřin ví, co má udělat. Všechno ostatní je menší nebo schované.
2. **Oranžová znamená „teď ty“.** `accent` má jedno hlavní tlačítko a bod u věci, která čeká na člověka. Nikdy nadpisy, ikony v menu ani ozdoby.
3. **Mluvíme jako člověk.** „Schválit a zveřejnit“, ne „Merge PR“. Žádné zkratky, čísla změn ani názvy souborů. Technický detail je pod „Pro IT“.
4. **Nic nepředstíráme.** Žádná vymyšlená čísla, falešné náhledy ani tlačítka, která jen pošlou jinam bez varování.
5. **Prázdno je součást návrhu.** Když váháš, uber. Další karta je poslední možnost.

## Barvy

- Všechno začíná světlé a zařízení nerozhoduje. Tmavý vzhled zapne jen člověk malým přepínačem dole a prohlížeč si ho pamatuje. Výjimka je administrace: přepínač nemá a řídí se zařízením. Plocha (`bg`) i karta (`card`) jsou bílé, kartu dělá okraj `line`, menu má `panel`. Bez stínů a přechodů, přechod má jen obloha (`sky-*`).
- Co čeká na člověka, leží na `wait-bg` s okrajem `wait-line`. Odkazy jsou `link`, postup je `bar` na `track`.
- `ok`, `warn` a `error` mají vedle sebe vždy slovo. Barva sama nic neznamená.
- Oranžový text je `accent-text`, ne `accent` (ten nemá na bílé dost kontrastu).

## Písmo

- Průvodce a přehled: jen Figtree 400, 500 a 600. Znak a velká věta na obloze průvodce: Grenze 600. Web teamwain.app (#916): nadpisy Grenze, text Alegreya Sans, hodnoty v `site/public/app.css`. Všechna jsou uložená u nás, ne načítaná od Googlu.
- Velikosti jsou jen ty z `theme.css`, nejmenší je 14 px.
- Velká písmena jen na začátku věty. Nikdy CELÉ SLOVO VELKÝMI ani strojopis jako ozdoba.

## Rozložení

- Přehled: menu vlevo na `panel`, obsah do 1080 px. Nahoře název a stav, pod ním „Čeká na tvoje ano“, pak vedle sebe „Na čem tým pracuje“ a „Co se stalo“. Ostatní obrazovky do 760 px. Průvodce: vlevo obloha (41 % šířky) se znakem, velkou větou a Velkým vozem, vpravo jazyk, „1 ze 3“ a jeden sloupec do 560 px. Pod 860 px je obloha nízký pruh nahoře a místo vozu má tři čárky. Hvězdy Nápad, Projekt a AI rozsvítí člověk. „Tvoje část je hotová“ smí obloha říct, až když je AI opravdu připojená.
- Postup je sedm dílků a slovo. Když místo na cestě neznáme nebo se změna ještě kontroluje, zůstane jen slovo.
- Na telefonu je menu řádek nahoře, vše je pod sebou a hlavní tlačítko přes celou šířku.
- Karta není nikdy v kartě. Tabulky a grafy patří na podstránku, ne na přehled.

## Pohyb

- Krátký a s důvodem: 120 až 200 ms, jen aby bylo vidět, že se něco stalo.
- Rozsvícení hvězdy po schválení je jediný slavnostní okamžik (do 600 ms). Úvodní stránka webu smí víc: jedna noční obloha s jedním Velkým vozem, kterou posouvá scrollování.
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

Dostanou stejné zásady rozložení, velikostí, zaoblení a přístupnosti, ale mají vlastní písmo Inter. Nedostanou naši oranžovou, znak ani souhvězdí. Hlavní barvu navrhne AI podle toho, co appka dělá, a člověk ji schválí s první verzí.
