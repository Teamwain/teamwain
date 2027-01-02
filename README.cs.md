# Teamwain

**Popište nástroj, který vám v práci chybí. AI tým ho naplánuje, postaví, zkontroluje a opraví, a poslední slovo máte vy.**
Teamwain je AI harness: vrstva nad předplatným Claude, které už platíte. Nejlíp se hodí na vnitřní nástroje: dovolené, zakázky, sklad, přehledy. Kód zůstává ve vašem účtu na GitHubu. Teamwain je otevřená beta.

[English](README.md) · Čeština · [Deutsch](README.de.md)

## Začátek

Potřebujete účet na GitHubu a placené předplatné Claude. Do počítače se nic neinstaluje. **Teamwain je otevřená beta: začít může kdokoli, bez pozvánky.** Leccos se ještě může změnit nebo pokazit, proto začněte s vymyšlenými údaji. Kdo umí s GitHubem, může začít i šablonou (níže, „bez průvodce“).

1. Otevřete **[start.teamwain.app](https://start.teamwain.app)** a přihlaste se přes GitHub.
2. Napište vlastními slovy, co potřebujete, přidejte soubory, pokud je máte, a stiskněte **Vytvořit**. Průvodce založí ve vašem účtu projekt, který vidíte jen vy.
3. Pošlete Claude zprávu, kterou jsme za vás napsali.
4. Dostanete plán. Řeknete ano a AI začne stavět.

## Co dnes funguje

| | |
|---|---|
| Claude s placeným předplatným, váš vlastní účet na GitHubu | Funguje, provede vás průvodce |
| ChatGPT, GitHub Copilot, Gemini, model na vlastním serveru | Připravujeme |
| Projekt ve firemním účtu na GitHubu | Nainstaluje ho někdo technický |
| Data, která v jedné appce sdílejí kolegové | Připravujeme |
| Nezávislá bezpečnostní kontrola | Zatím ne ([co pro bezpečnost děláme](SECURITY.md)) |

## Co dostanete

- **Pulpit**: jedna stránka s průvodcem, živým checklistem a tím, co se právě děje, funguje i na mobilu. Chce veřejný projekt nebo placený GitHub ([`docs/pulpit.md`](docs/pulpit.md)).
- **Zkušební náhled** výsledku dřív, než se k čemukoli zavážete, za stejné podmínky. Průvodce zakládá projekt soukromý: na bezplatném GitHubu sledujete práci přímo v projektu.
- **Nejdřív plán**: napíšete obyčejnou řečí, co má appka umět. Dostanete jeden plán s navrženými odpověďmi a bez vašeho „ano“ se nic nestaví.
- **Pomoc a vrácení zpět**: zabudovaný formulář pomoci a každá změna přijde jako draft pull request, který můžete odmítnout.
- **Ochrana tajemství**: tokeny nepatří do repozitáře a instalace je hlídá.

## Kolik to stojí

Samotný Teamwain můžete používat zdarma (viz Licence). Provoz potřebuje předplatné AI s jeho limity a minuty GitHub Actions. Ceny tu neuvádíme, protože se mění; pulpit má kartu „Kolik to stojí“ s aktuálními odkazy, popsanou v [`docs/pulpit.md`](docs/pulpit.md).

## Pokročilá instalace

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/teamwain/teamwain)

- **V prohlížeči bez průvodce**: otevřete šablonu [teamwain/teamwain-start](https://github.com/teamwain/teamwain-start), klikněte na **Use this template**, v novém repozitáři otevřete **Issues**, vyberte **Install teamwain** a odpovězte na 3 krátké otázky. Zbytek nastaví GitHub Actions. Podrobně: [`docs/zacatecnik.md`](docs/zacatecnik.md).
- **Codespaces**: klikněte na odznak. Otevře se Codespace v prohlížeči (funguje i na tabletu), v terminálu se sám spustí průvodce a zeptá se, do kterého repozitáře instalovat. Kdyby se terminál zavřel, spusťte `node scripts/setup/codespace-start.mjs`. Krok za krokem: [`docs/instalace-codespace.md`](docs/instalace-codespace.md).
- **Z příkazové řádky** (Node 22+, `gh auth login`): spusťte `npx github:teamwain/teamwain setup` v kořeni cílového repozitáře (`--plan` jen vypíše kroky).
- **Přes AI agenta**: řekněte mu „nainstaluj Teamwain podle [INSTALL.md](INSTALL.md)“.

Co budete potřebovat (účty, tokeny, odhad času): [`docs/instalace.md`](docs/instalace.md). Přehled, co se stane a kdo co dělá: `teamwain overview`. Volitelná vrstva „Chat“ (zadání, review, hlídka): [`docs/chat/README.md`](docs/chat/README.md).

## Licence

Teamwain můžete zdarma používat, upravovat a sdílet pro vlastní potřebu, i ve firmě. Nesmíte ho ale prodávat jako konkurenční produkt nebo službu. Každá verze se po 2 letech od vydání stává MIT.

Text: [LICENSE](LICENSE) (Functional Source License, FSL-1.1-MIT). Hlášení zranitelností: [SECURITY.md](SECURITY.md), přispívání: [CONTRIBUTING.md](CONTRIBUTING.md). Pro IT správce: [co kam teče](docs/pro-it.md).

## Přispívání

Issues a nápady jsou vítané: hlášení chyb, otázky, nápady na funkce. Cizí pull requesty zatím nepřijímáme, aby licence mohla zůstat tak volná, jak je. Podrobnosti: [CONTRIBUTING.md](CONTRIBUTING.md).

## Pro / Firmy

Chystáme placenou úroveň **Pro / Firmy**, provozovanou Mood Al s.r.o. Nad rámec bezplatného jádra přidává doručení do vlastní organizace firmy, bezpečnost pro firmy, víc projektů, jiné git služby, vyšší kontrolu kvality a podporu. Váš kód a data zůstávají ve firmě: Teamwain běží ve vaší organizaci s vaším AI účtem a vaše data nevidíme. Zatím bez cen a termínů; přidejte se na [čekací listinu](https://teamwain.app/cs/#waitlist).

## Kontakt

Teamwain vytvořil **Filip Hemerka** ([LinkedIn](https://www.linkedin.com/in/hemerka/)) a jeho pražská firma Mood Al s.r.o., [víc o nás](https://teamwain.app/about) (anglicky). Otázky a nápady: založte issue nebo napište na hello@teamwain.app. Projekt můžete podpořit přes [GitHub Sponsors](https://github.com/sponsors/moodal-sro).
