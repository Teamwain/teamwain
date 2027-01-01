# Teamwain v0.14.0

Česky níž. · [Deutsch](https://github.com/teamwain/teamwain/blob/v0.14.0/docs/vydani/de/v0.14.0.md)

## What to do
- **A project started before 0.14.0** is updated from the wizard: open it at [start.teamwain.app](https://start.teamwain.app/), press **Update** and send the message that is ready there. The project notices a new version within a week; on GitHub, Actions → Teamwain update → Run workflow brings it in a few minutes.
- **Without Claude, or in a project of a company:** `npx github:teamwain/teamwain#v0.14.0 sync`.

## For users
- **A new wizard.** Sign in, write what you want to create, add files and press one button. What can be filled in beforehand is in Settings.
- **My apps** is a gallery of cards. What waits for you comes first and has an orange edge.
- **Settings** in one place: account, AI, server, data, security. Each thing says whether it works, needs somebody from IT, or is coming later.
- **Teamwain is an open beta.** Anybody can start, without an invitation.
- **When Claude cannot see your new project,** the wizard says why and opens the page where you allow it.
- **The wizard, the website and the template say the same** about where to use an app: a file on your computer, an address on your own Cloudflare account, or GitHub Pages.
- **An update with one button is tried in a live project,** from a phone, in four minutes.
- **You see an update sooner.** The card with a new version stands right under the main thing on the page, above the side buttons.
- **The way into your project says what holds.** Before you sign in, the page no longer claims that only your answer is missing.
- **Claude ends an update with one line,** without a story about checks and late notifications.
- **Pictures of a change are more certain on a slow machine:** the first start of Chrome no longer takes time away from the first picture.
- **We repaired what made the check of our public code end red** after several releases. We had not noticed it. It was three tests that depended on the speed of the machine, a missing folder and two files the security scan could not read. Two places the scan asked about were read by hand and are fine.

## In preparation
The board of a company with all its apps · shared data for colleagues · a company account on GitHub right in the wizard · a message when your app stops answering · a second AI that reads the change of the first one · ChatGPT, Copilot and Gemini as another AI that can build for you.

---

# Česky

## Co udělat
- **Projekt založený před 0.14.0** aktualizujete z průvodce: otevřete ho na [start.teamwain.app](https://start.teamwain.app/), stiskněte **Aktualizovat** a odešlete připravenou zprávu. Nové verze si projekt všimne do týdne; na GitHubu ji Actions → Teamwain update → Run workflow přinese za pár minut.
- **Bez Claude nebo ve firemním projektu:** `npx github:teamwain/teamwain#v0.14.0 sync`.

## Pro uživatele
- **Nový průvodce.** Přihlásíte se, napíšete, co chcete vytvořit, přidáte soubory a stisknete jedno tlačítko. Co jde vyplnit předem, je v Nastavení.
- **Moje appky** jsou galerie karet. Co čeká na vás, je první a má oranžový okraj.
- **Nastavení** na jednom místě: účet, AI, server, data, bezpečnost. U každé věci je napsané, jestli funguje, potřebuje technika, nebo ji připravujeme.
- **Teamwain je otevřená beta.** Začít může každý, bez pozvánky.
- **Když Claude nevidí váš nový projekt,** průvodce řekne proč a otevře stránku, kde mu ho povolíte.
- **Průvodce, web i šablona říkají totéž** o tom, kde appku používat: soubor v počítači, adresa na vlastním účtu u Cloudflare, nebo GitHub Pages.
- **Aktualizace jedním tlačítkem je vyzkoušená v živém projektu,** z mobilu, za čtyři minuty.
- **Aktualizaci uvidíte dřív.** Karta s novou verzí je hned pod hlavní věcí na stránce, nad vedlejšími tlačítky.
- **Cesta do projektu říká, co platí.** Před přihlášením už stránka netvrdí, že chybí jen vaše odpověď.
- **Claude skončí aktualizaci jedním řádkem,** bez vyprávění o kontrolách a opožděných upozorněních.
- **Fotky změny jsou jistější na pomalém stroji:** první spuštění Chromu už neubírá čas první fotce.
- **Opravili jsme, proč kontrola našeho veřejného kódu končila červeně** po několika vydáních. Nevšimli jsme si toho. Šlo o tři zkoušky závislé na rychlosti stroje, chybějící složku a dva soubory, které kontrola bezpečnosti neuměla přečíst. Dvě místa, na která se ptala, jsme přečetli ručně a jsou v pořádku.

## Připravujeme
Firemní nástěnka se všemi appkami · společná data pro kolegy · firemní účet na GitHubu přímo v průvodci · zpráva, když vaše appka přestane odpovídat · druhá AI, která čte změnu po té první · ChatGPT, Copilot a Gemini jako další AI, která umí stavět.

## Živý test
- Přeskočen (--skip-live-test): automatická zkouška neběžela. Ručně prošla 1. 1. 2027 v prohlížeči Edge jedna zkušební appka od nápadu po první verzi, ještě v průvodci 0.13.0. Nový průvodce zkoušíme živě hned po nasazení
