# Teamwain v0.7.1

## Pro uživatele
- **Nová appka firmy se opravdu připojí a sama nasadí.** U 0.7.0 to neprošlo. Příkaz si teď vyžádá ještě jeden úzký klíč, počká na první nasazení a řekne, jak dopadlo.
- **Prověřené weby:** správce určí weby, ze kterých si AI smí brát informace bez ptaní.
- **Data z Notionu, Slacku a Dropboxu a kalendáře z Googlu a Microsoft 365.** Appka vidí jen to, co správce připojil a potvrdil, a nic tam nemění.
- **Když přístup ke službě skončí, stačí ho obnovit;** co jste povolili, zůstane.
- **Hlídání appek opravdu hlídá** a nová verze nástěnky obnoví všechny appky, i když se jedna nepovede.
- **Co udělat:** kdo už nástěnku má, spustí z nové verze `office setup` a potom `office refresh`, obojí s `--yes`. Projektu bez nástěnky stačí `teamwain sync` na 0.7.1, až budete chtít.
- **Vyzkoušeno naživo:** tabulka a složka z Googlu, první appka na nástěnce a klíč Gemini. Microsoft 365, Notion, Slack, Dropbox a kalendáře na skutečném účtu zatím nikdo nezkoušel.

## Podrobně
- **Nová appka firmy se opravdu připojí a sama nasadí.** Ve verzi 0.7.0 to neprošlo ze dvou důvodů: údaje appky byly moc dlouhé na jedno políčko a Cloudflare k nasazování nebere klíč, který jsme si vyráběli sami. Příkaz si teď u první appky vyžádá ještě jeden úzký klíč, počká na první nasazení a řekne, jak dopadlo. Přišli jsme na to při první skutečné instalaci. Appky, které jste připojili ručně, jedou dál beze změny.
- **Když odejde člověk, jehož klíčem se appky nasazují,** appky běží dál a nový klíč dostanou všechny jedním příkazem (`office refresh --new-key`).
- **Prověřené weby.** Správce na nástěnce určí weby, ze kterých si AI smí brát informace bez ptaní, třeba stránky vašich dodavatelů nebo úřadů. AI si web sama nepřidá a na ostatní se dál ptá. Starší projekt to dostane po `teamwain sync` na 0.7.1. U Claude v cloudu a u Copilotu seznam vložíte ručně, hotový ho vypíše `teamwain sites`.
- **Data z Notionu, Slacku a Dropboxu.** Vedle Microsoftu a Googlu připojí správce i stránku nebo tabulku z Notionu, jeden kanál Slacku a jednu složku Dropboxu. Appka v nich nic nemění a vidí jen to, co správce potvrdil. Soukromé zprávy ze Slacku nečte nikdy. Na skutečném Notionu, Slacku ani Dropboxu zatím neověřeno.
- **Kalendáře z Googlu a Microsoft 365.** Appka uvidí, kdy, co, kde a jestli je obsazeno, 30 dní zpět a 180 dopředu. Vidíme jen kalendáře, které s firmou někdo nasdílel (Google), nebo schránky, které správce přidal do jedné skupiny (Microsoft). Ze soukromé události zůstane jen čas, popis ani pozvané lidi nečteme a z odkazu do schůzky zbyde jen jméno serveru. Na skutečném kalendáři zatím neověřeno.
- **Google a Gemini jsme vyzkoušeli naživo:** tabulka i složka se k nástěnce připojí a po zrušení sdílení z appky zmizí. AI s klíčem Gemini odpovídá; model zatím vyberte ručně, třeba `gemini-3.5-flash-lite`, protože první v nabídce umí jen mluvit. Opravíme to v další verzi. Microsoft 365 na skutečnou firmu pořád čeká.
- **Když přístup ke službě skončí, stačí ho obnovit.** Vložíte nový klíč nebo se znovu přihlásíte; co jste potvrdili a kterým appkám jste data povolili, zůstane.
- **Nastavení nástěnky víc poradí:** když v účtu Cloudflare něco se stejným jménem už je, když Google nedovolí založit další projekt nebo když na GitHubu chybí povolení. Po chybě si formulář nechá, co jste napsali; klíč nikdy.
- **Nová verze nástěnky obnoví všechny appky, i když se jedna nepovede.** Dřív se u první chyby zastavila; teď dokončí ostatní a řekne, která potřebuje pomoc a proč.
- **Hlídání appek opravdu hlídá.** Ve verzi 0.7.0 Cloudflare nepustil hlídku k žádné appce, takže správa u všech ukazovala „Nevíme“ a vadná verze se sama nevrátila. Kdo už nástěnku má, spustí z nové verze `office setup` a potom `office refresh`, obojí s `--yes`; tím to začne fungovat.
- **Přihlášení do appky.** Při první zkoušce Cloudflare odmítl člověka, který přístup měl, a na druhý pokus ho pustil. Nejspíš to způsobovala časová značka v odpovědi naší brány; teď je o půl minuty zpátky.
- **Značka citlivých údajů se neztratí,** když appku nebo soubor odeberete a připojíte znovu.
- **Projekt, na kterém zrovna nikdo nepracuje, spotřebuje na GitHubu asi polovinu minut.** Úkol „Something went wrong“ teď zavře až noční souhrn, ne hned po opravě.

## Vypnuté nebo zatím nevyzkoušené
- **ChatGPT a GitHub Copilot jednodušeji, bez pomoci IT** a **Gemini přes Google Cloud vaší firmy:** beze změny proti 0.7.0.
- **Projekt ve firemním účtu na GitHubu přes průvodce:** základ je hotový a vypnutý.
