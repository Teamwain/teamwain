# Teamwain v0.7.2

## Pro uživatele
- **Projekt na GitHubu založí průvodce sám.** Dřív jste na GitHubu procházeli tři zastávky a po poslední jste se museli sami vrátit. Teď jednou potvrdíte přístup a projekt je hotový, vždy soukromý. Kdo má naši aplikaci na GitHubu z dřívějška, jednou potvrdí nové právo zakládat projekty, nebo si projekt založí ručně. Naše aplikace projekt umí založit, ne smazat ani předat jinému.
- **Pošta a jiné aplikace připojené v Claude už práci nezastaví.** Dosud hodinová úloha skončila, jakmile nějakou viděla, a chtěla po vás úlohu založit znovu ručně. Teď si nejdřív ověří, že ji zámek v projektu k nim nepustí, a pracuje dál. Když zámek nedrží, skončí jako dřív. Starší projekt to dostane po `teamwain sync` na 0.7.2.
- **I první nápad dostane jeden plán s navrženými odpověďmi,** ne několik otázek zvlášť. Staví se až po vašem „ano“, i když je úkol malý.
- **Nevíte, co postavit?** Napište adresu webu své firmy a vaše AI podle něj navrhne tři appky na míru.
- **Zastavená appka řekne, že je zastavená.** Kdo do ní má přístup, už neuvidí jen „Zamčeno“ a nemyslí si, že o něj přišel.
- **Správa nabízí jen modely AI, které umí odpovědět,** první je malý a levný. Když model neodpoví, řekne to do půl minuty a napíše proč.
- **Kalendář potvrdíte ve svém jazyce:** od, do, co, kde a jestli je volno, v čase vaší firmy. Když se ztracený zdroj dat vrátí, správce dostane zprávu.
- **Kdo na GitHubu projekt otevře, najde tam cestu zpátky do průvodce.** Úvodní stránka Teamwainu říká, co dnes funguje a co ne.

## Vypnuté nebo zatím nevyzkoušené
- **Založení projektu jedním potvrzením** jsme vyzkoušeli jen nanečisto. Když ho GitHub odmítne, průvodce nabídne dosavadní cestu.
- **Přehled a náhled appky** chtějí u soukromého projektu placený GitHub. Bez něj sledujete práci přímo v projektu.
- **ChatGPT a GitHub Copilot jednodušeji, bez pomoci IT**, **Gemini přes Google Cloud vaší firmy** a **projekt ve firemním účtu přes průvodce:** beze změny proti 0.7.1.

## Živý test
- Přeskočen (--skip-live-test): živá zkouška všech druhů appek proběhla naposledy u verze 0.7.1. U 0.7.2 jsme ji kvůli minutám na GitHubu nepouštěli; změny prošly našimi testy a průvodce projdeme naživo hned po vydání.
