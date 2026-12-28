# Teamwain

**Popiš nástroj, který vám v práci chybí. AI tým ho naplánuje, postaví, zkontroluje a opraví, a poslední slovo máš ty.**
Teamwain je AI harness: vrstva nad předplatným Claude, které už platíš. Nejlíp se hodí na vnitřní nástroje: dovolené, zakázky, sklad, přehledy. Kód zůstává ve tvém účtu na GitHubu. Teamwain je v předběžném přístupu.

[English](README.md) · Čeština · [Deutsch](README.de.md)

## Začátek

Potřebuješ účet na GitHubu a placené předplatné Claude. Do počítače se nic neinstaluje.

1. Otevři **[start.teamwain.app](https://start.teamwain.app)** a napiš vlastními slovy, co potřebuješ.
2. Stiskni **Založit projekt**. GitHub se jednou zeptá a průvodce založí ve tvém účtu projekt, který vidíš jen ty.
3. Pošli Claude zprávu, kterou jsme za tebe napsali.
4. Dostaneš plán. Řekneš ano a AI začne stavět.

## Co dnes funguje

| | |
|---|---|
| Claude s placeným předplatným, tvůj vlastní účet na GitHubu | Funguje, provede tě průvodce |
| ChatGPT, GitHub Copilot, model na vlastním serveru | Zapojí je někdo technický |
| Gemini | Plánujeme |
| Projekt ve firemním účtu na GitHubu | Nainstaluje ho někdo technický |
| Data, která v jedné appce sdílejí kolegové | Chtějí přihlášení a databázi, zapne je někdo technický |
| Nezávislá bezpečnostní kontrola | Zatím ne ([co pro bezpečnost děláme](SECURITY.md)) |

## Co dostaneš

- **Pulpit**: jedna stránka s průvodcem, živým checklistem a tím, co se právě děje, funguje i na mobilu. Chce veřejný projekt nebo placený GitHub ([`docs/pulpit.md`](docs/pulpit.md)).
- **Zkušební náhled** výsledku dřív, než se k čemukoli zavážeš, za stejné podmínky. Průvodce zakládá projekt soukromý: na bezplatném GitHubu sleduješ práci přímo v projektu.
- **Nejdřív plán**: napíšeš obyčejnou řečí, co má appka umět. Dostaneš jeden plán s navrženými odpověďmi a bez tvého „ano“ se nic nestaví.
- **Pomoc a vrácení zpět**: zabudovaný formulář pomoci a každá změna přijde jako draft pull request, který můžeš odmítnout.
- **Ochrana tajemství**: tokeny nepatří do repozitáře a instalace je hlídá.

## Kolik to stojí

Teamwain samotnou můžeš používat zdarma (viz Licence). Provoz potřebuje předplatné AI s jeho limity a minuty GitHub Actions. Ceny tu neuvádíme, protože se mění; pulpit má kartu „Kolik to stojí“ s aktuálními odkazy, popsanou v [`docs/pulpit.md`](docs/pulpit.md).

## Pokročilá instalace

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/teamwain/teamwain)

- **V prohlížeči bez průvodce**: otevři šablonu [teamwain/teamwain-start](https://github.com/teamwain/teamwain-start), klikni na **Use this template**, v novém repozitáři otevři **Issues**, vyber **Install teamwain** a odpověz na 3 krátké otázky. Zbytek nastaví GitHub Actions. Podrobně: [`docs/zacatecnik.md`](docs/zacatecnik.md).
- **Codespaces**: klikni na odznak. Otevře se Codespace v prohlížeči (funguje i na tabletu), v terminálu se sám spustí průvodce a zeptá se, do kterého repozitáře instalovat. Kdyby se terminál zavřel, spusť `node scripts/setup/codespace-start.mjs`. Krok za krokem: [`docs/instalace-codespace.md`](docs/instalace-codespace.md).
- **Z příkazové řádky** (Node 22+, `gh auth login`): spusť `npx github:teamwain/teamwain setup` v kořeni cílového repozitáře (`--plan` jen vypíše kroky).
- **Přes AI agenta**: řekni mu „nainstaluj Teamwain podle [INSTALL.md](INSTALL.md)“.

Co budeš potřebovat (účty, tokeny, odhad času): [`docs/instalace.md`](docs/instalace.md). Přehled, co se stane a kdo co dělá: `teamwain overview`. Volitelná vrstva „Chat“ (zadání, review, hlídka): [`docs/chat/README.md`](docs/chat/README.md).

## Licence

Teamwain můžeš zdarma používat, upravovat a sdílet pro vlastní potřebu, i ve firmě. Nesmíš ji ale prodávat jako konkurenční produkt nebo službu. Každá verze se po 2 letech od vydání stává MIT.

Text: [LICENSE](LICENSE) (Functional Source License, FSL-1.1-MIT). Hlášení zranitelností: [SECURITY.md](SECURITY.md), přispívání: [CONTRIBUTING.md](CONTRIBUTING.md). Pro IT správce: [co kam teče](docs/pro-it.md).

## Přispívání

Issues a nápady jsou vítané: hlášení chyb, otázky, nápady na funkce. Cizí pull requesty zatím nepřijímáme, aby licence mohla zůstat tak volná, jak je. Podrobnosti: [CONTRIBUTING.md](CONTRIBUTING.md).

## Pro / Firmy

Chystáme placenou úroveň **Pro / Firmy**, provozovanou Mood Al s.r.o. Nad rámec bezplatného jádra přidává doručení do vlastní organizace firmy, bezpečnost pro firmy, víc projektů, jiné git služby, vyšší kontrolu kvality a podporu. Váš kód a data zůstávají ve firmě: Teamwain běží ve vaší organizaci s vaším AI účtem a vaše data nevidíme. Zatím bez cen a termínů; přidej se na [čekací listinu](https://github.com/teamwain/teamwain/issues/new?template=waitlist.yml).

## Kontakt

Teamwain vytvořil **Filip Hemerka** ([LinkedIn](https://www.linkedin.com/in/hemerka/)) a jeho pražská firma Mood Al s.r.o., [víc o nás](https://teamwain.app/about) (anglicky). Otázky a nápady: založ issue nebo napiš na hello@teamwain.app. Projekt můžeš podpořit přes [GitHub Sponsors](https://github.com/sponsors/moodal-sro).
