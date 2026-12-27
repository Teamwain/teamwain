# Teamwain v0.7.0

Verze 0.6.0 samostatně nevyšla, všechno z ní je tady.

## Pro uživatele
- **Průvodce má tři kroky:** nápad, projekt, Claude. K nápadu přidáte i celou složku souborů; čtou se u vás v prohlížeči a AI dostane jen popis, který potvrdíte.
- **AI nejdřív napíše celý plán a staví až po vašem „ano“.** Plán si přečtete a schválíte přímo v průvodci, na GitHub nemusíte. Když se čeká na vás, přijde vám zpráva z GitHubu a odkaz v ní vede rovnou na plán.
- **Nástěnka firmy:** všechny appky na jednom místě pod vaším přihlášením. Správce určuje, kdo kam smí a co si appky předají, vidí výpadky a má zálohy.
- **Data z Microsoft 365 a z Googlu a knihovna šablon:** appka čte jen to, co správce připojil a potvrdil, a vyplní vaši nabídku nebo výkres podle vaší šablony.
- **Průvodce je teď pro firmy** a mluví přirozeněji ve všech 16 jazycích. Kdo si zakládá projekt pro sebe, přepne to jedním klepnutím.
- **Pojistka proti zavirovaným doplňkům pro AI** a příkaz `teamwain addon check`, který cizí doplněk projde dřív, než ho použijete. Není to antivirus a nic nezaručí.
- **ChatGPT, Gemini, Claude na klíč i vlastní model** nastavíte jedním příkazem `teamwain ai`. Google Jules 31. 12. 2026 končí, doctor vás upozorní.
- **Co udělat:** nic, dokud nechcete. Starší projekt dostane novinky po `teamwain sync` na 0.7.0. Na skutečné firmě, Microsoft 365 ani Googlu jsme je zatím nezkoušeli.

## Podrobně
- **Průvodce má tři kroky místo čtyř:** nápad, projekt, Claude. Claude se ozve hned v chatu, kde ho připojíte. Na další práci se pak dívá jednou za hodinu.
- **K nápadu přidáte víc souborů najednou** nebo celou složku: tabulky, PDF, Word i texty, nejvýš 60 souborů a 60 MB. Čtou se u vás v prohlížeči. AI dostane jen popis, který uvidíte a potvrdíte. Jména, telefony, účty a další osobní údaje se v něm schovají; než ho potvrdíte, projděte ho, program nemusí poznat všechno.
- **V novém projektu AI nejdřív napíše celý plán a teprve pak staví.** Co se postaví, kdo to uvidí, co s daty a jak k sobě patří vaše soubory, na jednom místě a běžnými slovy. Zeptá se na to, co jí není jasné, a začne po jednom vašem „ano“. Starší projekt se chová jako dřív; zapne se mu to v nastavení (`plan.first`).
- **Plán schválíte přímo v průvodci.** Na poslední stránce uvidíte, co se postaví, kdo to uvidí a co bude s daty, a potvrdíte to jedním tlačítkem. Na GitHub nemusíte. Plán čte a vaši odpověď posílá váš prohlížeč, my ji nevidíme. Starší projekt to umí po `teamwain sync` na 0.7.0.
- **Když AI čeká na vaši odpověď nebo na „ano“ k plánu, přijde vám zpráva z GitHubu.** Dosud jste se to dozvěděli, jen když jste se do projektu podívali: AI píše pod vaším jménem a na vlastní komentáře GitHub neupozorňuje. Platí pro projekty, kde pracuje Claude z hodinové úlohy; starší projekt to dostane po `teamwain sync` na 0.7.0.
- **Nástěnka firmy.** Všechny appky na jednom místě pod přihlášením vaší firmy. Správce určuje, kdo kam smí, co si appky mezi sebou předají a jestli v nich smí pracovat AI. Vidí, která appka neběží, a nástěnka sama zálohuje jejich data. Na váš účet Cloudflare ji nastaví jeden příkaz, `teamwain office setup`. Zatím jsme ji nezkoušeli u skutečné firmy.
- **Knihovna firmy.** Do nástěnky nahrajete vzhled a šablony výstupů, třeba nabídku ve Wordu nebo výkres. Appky podle nich dokumenty vyplní. Pro stavbu další appky si stáhnete jeden soubor s pravidly firmy a přiložíte ho v průvodci k nápadu.
- **Data z Microsoft 365 a z Googlu:** soubor (Word, Excel, PowerPoint, PDF, Tabulky, Dokumenty, Prezentace), celá složka i s podsložkami, sdílený disk nebo seznam ze SharePointu, patří sem i soubory z Teams. Appka vidí jen to, co správce připojil a potvrdil, a obsah nemění. U Microsoftu to povolí správce a připojená věc tam tím dostane vlastní práva, u Googlu ji nasdílíte s adresou vaší firmy. Na skutečném Microsoft 365 ani Googlu zatím neověřeno.
- **Průvodce počítá s tím, že jste tu za firmu;** kdo si zakládá projekt pro sebe, přepne to jedním klepnutím. Firemní projekt na účet jednoho člověka nezaloží a ukáže, co dnes firmám funguje.
- **Průvodce mluví přirozeněji ve všech 16 jazycích** a oslovuje vás tak, jak je v dané zemi zvykem. Texty zatím neprošel rodilý mluvčí.
- **Úkol, který vznikl z vašeho nápadu a sahá na citlivé soubory, začne jen po vás.** V projektu z průvodce ho pustíte štítkem `prompt:pripraveno` v GitHubu. Kde běží Dispečer, zeptá se vás v zadání a stačí odpovědět „ano“. Dosud ho mohla pustit i AI, která zadání kontroluje.
- **Pojistka proti zavirovaným doplňkům pro AI.** Když by si Claude během práce chtěl stáhnout cizí doplněk nebo spustit skript z doplňku, který jste neschválili, v cloudu ho zastaví a na vašem počítači se vás nejdřív zeptá. Je to odpověď na útok z 21. 12. 2026, kdy falešné doplňky pro AI kradly hesla z Windows. `teamwain doctor` navíc projde doplňky, které už na počítači máte, a upozorní na známé stopy útoku. Není to zeď: příkaz jde zapsat i tak, že ho pojistka nepozná, a ostatní AI ji nemají. Starší projekt ji dostane po `teamwain sync`.
- **„Prověř mi doplněk“:** `teamwain addon check` projde cizí doplněk pro AI (skill) dřív, než ho použijete, a řekne, co by dělal. Podezřelý zastaví a nejasný předá vám. Není to antivirus a nic nezaručí.
- **Změně od ChatGPT (Codex), Gemini nebo vlastního modelu se testy spustí samy.** Když se to nepovede, v zadání najdete jednu větu, co udělat. Gemini s klíčem navíc končil hned na začátku, to je opravené. Starší projekt to dostane až po `teamwain sync` na 0.7.0. Na skutečném projektu zatím neověřeno.
- **AI, kterou platíte klíčem, nebo vlastní model nastavíte jedním příkazem:** `teamwain ai openai`, `gemini`, `claude` nebo `own`. Klíč napřed vyzkouší, sám vybere modely, které vám opravdu odpovídají, a vypíše, co zbývá udělat na GitHubu. Klíč nikam neuloží. ChatGPT, Gemini i vlastní model teď také fungují v projektech, které nejsou v češtině: dosud v nich žádný úkol nezačal. Když se zápis přeruší, stejný příkaz ho dokončí; soubor, který jste si upravili, nahradí, jen když to výslovně dovolíte.
- **Google Jules 31. 12. 2026 končí.** Teamwain mu už žádnou práci nepředá a `teamwain doctor` vás upozorní, ať ji dáte jiné AI. Vaše nastavení zůstane.

## Vypnuté nebo zatím nevyzkoušené
- **ChatGPT a GitHub Copilot jednodušeji, bez pomoci IT:** základ je hotový a vypnutý. Průvodce zatím nabízí dosavadní cestu.
- **Gemini přes Google Cloud vaší firmy**, bez uloženého klíče: jde nastavit i spustit. Se skutečným Google Cloudem to ještě nikdo nevyzkoušel, začněte jedním malým zadáním.
- **Kontrola odpovědí AI:** `teamwain evals check` ověří váš seznam otázek. Porovnání odpovědí spustí `teamwain evals run` zatím jen ručně.
- **Stav „Čeká na řadu“ a čekárna úkolů na serveru** pro firmy s víc projekty: hotové a vypnuté.
