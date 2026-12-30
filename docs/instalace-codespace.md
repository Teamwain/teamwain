# Instalace v Codespace (klik a běží)

Nic neinstaluješ u sebe: průvodce poběží v prohlížeči v GitHub Codespace. Funguje na počítači i na tabletu.

## Krok za krokem

1. Přihlas se na GitHub a otevři README Teamwain. Klikni na „Open in GitHub Codespaces“ (adresa `https://codespaces.new/teamwain/teamwain`), na stránce potvrď „Create new codespace“.
2. Počkej, až se editor načte (první start trvá několik minut: instaluje se Node 22, `gh` a závislosti).
3. V terminálu dole se sám spustí návod: zeptá se na repozitář (`owner/name`). Pokud nejsi přihlášený k `gh`, nabídne přihlášení v prohlížeči (zkopíruješ kód, který ukáže, na GitHubu ho potvrdíš).
4. Skript repozitář naklonuje vedle sebe a spustí průvodce `teamwain setup` s otázkami a výchozími hodnotami. Na konci vypíše, co zbývá udělat ručně (účty, tajemství).
5. Soubory jsou v naklonovaném repu. Zkontroluj změny, commitni je na novou větev a otevři PR. Do výchozí větve nepushuj.
6. Tajemství (tokeny, klíče) nikdy nevkládej do souborů ani do chatu; ukládej je přes `gh secret set <JMÉNO>` (hodnota se zadá do skrytého vstupu).

Když terminál zavřeš nebo se průvodce nespustí: `node scripts/setup/codespace-start.mjs`.

## Na tabletu

- Otevři odkaz v prohlížeči (Safari, Chrome) a použij stejný postup; editor běží ve webové stránce.
- Terminál je dole; na klávesnici tabletu se píše do něj normálně. S externí klávesnicí je to pohodlnější.
- Dlouhý kód z přihlášení `gh` zkopíruj dlouhým stisknutím; přihlášení potvrď v druhém panelu prohlížeče a vrať se.
- Codespace se po nečinnosti sám uspí; po návratu ho obnovíš z <https://github.com/codespaces>.

## Náklad

Codespaces mají u osobních účtů měsíční zahrnutou kvótu (podle dokumentace GitHubu k datu vzniku návodu: GitHub Free 120 hodin výpočtu a 15 GB-měsíc úložiště, GitHub Pro 180 hodin a 20 GB-měsíc; po vyčerpání se účtuje, bez platební metody se použití zablokuje). Dokumentace výslovně neuvádí, zda se kvóta vztahuje i na soukromé repozitáře ani jak se počítají jádra stroje, proto aktuální stav ověř na <https://docs.github.com/en/billing/concepts/product-billing/github-codespaces>. Instalace trvá desítky minut; po skončení Codespace zastav nebo smaž na <https://github.com/codespaces>, ať neběží zbytečně.
