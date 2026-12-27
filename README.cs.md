# Teamwain

**Teamwain je AI harness pro vývoj softwaru:** popíšeš nápad, AI session ho postaví jako pull request, ty ho zkontroluješ, sloučíš a nasadí se. Na začátek žádný žargon není potřeba.

[English](README.md) · Čeština · [Deutsch](README.de.md)

## Start za 5 minut

Nejsnazší cesta nepotřebuje terminál ani nic instalovat do počítače:

1. Otevři šablonu [teamwain/teamwain-start](https://github.com/teamwain/teamwain-start) a klikni na **Use this template**, tím vznikne tvůj vlastní repozitář.
2. V novém repozitáři otevři **Issues**, vyber **Install teamwain** (anglicky) a odpověz na 3 krátké otázky.
3. GitHub Actions všechno nastaví a do toho issue napíše checklist.
4. Projdi checklist (říká, co je hotovo, co zbývá a kdo to udělá).
5. Otevři pulpit, napiš, co má appka umět, a Teamwain se postará o zbytek.

Podrobně pro začátečníky: [`docs/zacatecnik.md`](docs/zacatecnik.md).

## Co dostaneš

- **Pulpit**: jedna stránka s průvodcem, živým checklistem a tím, co se právě děje, funguje i na mobilu ([`docs/pulpit.md`](docs/pulpit.md)).
- **Checklist instalace**, který ukazuje, co je hotovo, co zbývá a kdo to udělá: průvodce, AI, nebo ty.
- **Zkušební náhled** výsledku dřív, než se k čemukoli zavážeš.
- **Z nápadu úkoly**: napíšeš obyčejnou řečí, co má appka umět, a Teamwain z toho udělá malá zadání ke kontrole.
- **Pomoc a vrácení zpět**: zabudovaný formulář pomoci a každá změna přijde jako draft pull request, který můžeš odmítnout.
- **Ochrana tajemství**: tokeny nepatří do repozitáře a instalace je hlídá.
- **Aktualizace**: nové verze Teamwain si do projektu stáhneš příkazem `teamwain sync`.

## Kolik to stojí

Teamwain samotnou můžeš používat zdarma (viz Licence). Provoz potřebuje předplatné AI s jeho limity a minuty GitHub Actions. Ceny tu neuvádíme, protože se mění; pulpit má kartu „Kolik to stojí“ s aktuálními odkazy, popsanou v [`docs/pulpit.md`](docs/pulpit.md).

## Pokročilá instalace

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/teamwain/teamwain)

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

## Autor

Vytvořil **Filip Hemerka** ([LinkedIn](https://www.linkedin.com/in/hemerka/)), provozovatel Mood Al s.r.o. Postaveno s AI v Praze.

## Kontakt

Mood Al s.r.o. ([LinkedIn autora](https://www.linkedin.com/in/hemerka/)). Otázky a nápady: založ issue. Projekt můžeš podpořit přes [GitHub Sponsors](https://github.com/sponsors/moodal-sro).

## Čekací listina

Ověřujeme zájem (bez cen a termínů) o dvě větve: [Pomoc s nasazením](https://github.com/teamwain/teamwain/issues/new?template=waitlist.yml), kde ti pomůžeme Teamwain nasadit ve tvé organizaci s tvým AI účtem; tvoje data nevidíme, a [Už mám appku](https://github.com/teamwain/teamwain/issues/new?template=waitlist.yml) z Lovable, Bolt, Replit nebo v0, kterou chceš v App Store a Google Play a udržovanou. Vývoj můžeš podpořit přes [GitHub Sponsors](https://github.com/sponsors/moodal-sro). Děkuju!
