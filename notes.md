# Teamwain v0.12.0

Česky níž. · [Deutsch](https://github.com/teamwain/teamwain/blob/v0.12.0/docs/vydani/de/v0.12.0.md)

## What to do
- **A project started before 0.12.0** gets the changes with `npx github:teamwain/teamwain#v0.12.0 sync`, or without a terminal by the steps below. A project that works keeps working without the update.

### The update without a terminal
For a project made in 0.7 to 0.11.0. Everything happens on GitHub in the browser.
1. **A pull request named "chore(teamwain)" is only half of the update.** It moves the numbers of the version and nothing else. If it still waits, merge it first. The steps below bring the rest.
2. **Make a key for this one project.** In the settings of your GitHub account open Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Choose a short expiration, **Only select repositories** and your project. Under the permissions of the repository set Contents, Pull requests and Workflows to **Read and write**.
3. **Save the key in the project:** Settings → Secrets and variables → Actions → New repository secret, with the name `TEAMWAIN_UPDATE_TOKEN`. Put it nowhere else, not into a task or a chat. This is the simple way for one update: a key saved here could be used by a workflow on any branch of the project, so do not leave out step 6. For a permanent key use an [environment limited to the default branch](https://github.com/teamwain/teamwain/blob/v0.12.0/templates/workflows/README.md).
4. **Start the update:** Actions → Teamwain update → Run workflow.
5. **Merge the result.** In a few minutes there is a pull request from the branch `teamwain/update-v0.12.0`. Wait for green checks and merge it. When a task about the new version comes instead, it says what did not work out.
6. **When the result is merged, delete the key** in your account and the secret in the project.

## For users
- **You can open the finished app from the wizard.** In a private project whose app has no address of its own, the last page then has one big button that opens it. It is for trying out: what you enter may not be there next time.
- **"Only me" is understood.** Whoever chose it is no longer told that the project is for a company.
- **A better name of the project.** Words like "I have a small" no longer get into it.
- **Honest times.** The wizard says that a plan usually takes a few minutes, and that after your "yes" Claude often goes on right away.
- **A suggested answer is not cut off** in the middle of a sentence so soon.
- **Claude answers briefly after it is connected,** without remarks about your other apps.
- **Pictures of a change are taken in the language of the project,** with dates and times as you write them.
- **The wizard names every right that is new:** to create projects, to read proposed changes and to write under them.
- **The website says what holds now:** the first version is built in one go, and the number of the current version comes from one place. We corrected sentences in several languages that promised something else than the original.

## In preparation
The board of a company with all its apps · shared data for colleagues · a company account on GitHub right in the wizard · a message when your app stops answering · a second AI that reads the change of the first one · asking a company app from your own AI · ChatGPT, Copilot and Gemini as another AI that can build for you · documentation and the history of outages on the web.

**About shared data:** a company app can have data that several people share, but so far we try it with one company only. For everybody else it is still in preparation.

---

# Česky

## Co udělat
- **Projekt založený před 0.12.0** dostane změny příkazem `npx github:teamwain/teamwain#v0.12.0 sync`, nebo bez terminálu podle kroků níže. Projekt, který běží, poběží dál i bez aktualizace.

### Aktualizace bez terminálu
Pro projekt založený ve verzi 0.7 až 0.11.0. Všechno jde udělat na GitHubu v prohlížeči.
1. **Pull request se jménem „chore(teamwain)“ je jen půlka aktualizace.** Posune čísla verze a nic víc. Čeká-li ještě, nejdřív ho slučte. Zbytek přinesou kroky níže.
2. **Vytvořte klíč jen pro tenhle projekt.** V nastavení svého účtu na GitHubu otevřete Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Zvolte krátkou platnost, **Only select repositories** a svůj projekt. V oprávněních repozitáře nastavte Contents, Pull requests a Workflows na **Read and write**.
3. **Uložte klíč do projektu:** Settings → Secrets and variables → Actions → New repository secret, jméno `TEAMWAIN_UPDATE_TOKEN`. Nikam jinam ho nedávejte, ani do úkolu nebo do chatu. Je to jednoduchá cesta pro jednu aktualizaci: takhle uložený klíč by mohl použít workflow z kterékoli větve projektu, proto nevynechte krok 6. Pro trvalý klíč použijte [prostředí omezené na výchozí větev](https://github.com/teamwain/teamwain/blob/v0.12.0/templates/workflows/README.md).
4. **Spusťte aktualizaci:** Actions → Teamwain update → Run workflow.
5. **Slučte výsledek.** Za pár minut přibude pull request z větve `teamwain/update-v0.12.0`. Počkejte na zelené kontroly a slučte ho. Když místo něj přijde úkol o nové verzi, stojí v něm, co se nepovedlo.
6. **Až bude výsledek sloučený, smažte klíč** ve svém účtu i tajemství v projektu.

## Pro uživatele
- **Hotovou appku otevřete rovnou z průvodce.** U soukromého projektu, jehož appka nemá vlastní adresu, je po dokončení na poslední stránce jedno velké tlačítko, které ji otevře. Slouží k vyzkoušení: co zapíšete, tam příště nemusí být.
- **„Jen já“ průvodce pochopí.** Kdo to zvolil, už se nedočte, že je projekt pro firmu.
- **Lepší jméno projektu.** Slova jako „mám malé“ se do něj už nedostanou.
- **Pravdivé časy.** Průvodce říká, že plán bývá hotový za pár minut a že po vašem „ano“ Claude často pokračuje hned.
- **Navržená odpověď se tak brzy neuřízne** uprostřed věty.
- **Claude po připojení odpoví krátce,** bez poznámek o vašich jiných aplikacích.
- **Snímky změny se fotí v jazyce projektu,** i s datem a časem, jak je píšete.
- **Průvodce jmenuje všechna nová práva:** zakládat projekty, číst navržené změny a psát pod ně.
- **Web říká, co platí teď:** první verze se staví najednou a číslo aktuální verze se bere z jednoho místa. V několika jazycích jsme opravili věty, které slibovaly něco jiného než originál.

## Připravujeme
Firemní nástěnka se všemi appkami · společná data pro kolegy · firemní účet na GitHubu přímo v průvodci · zpráva, když vaše appka přestane odpovídat · druhá AI, která čte změnu po té první · dotaz na firemní appku z vlastní AI · ChatGPT, Copilot a Gemini jako další AI, která umí stavět · dokumentace a historie výpadků na webu.

**Ke společným datům:** firemní appka umí data, která sdílí víc lidí, zatím to ale zkoušíme jen s jednou firmou. Pro všechny ostatní je to pořád v přípravě.

## Živý test
- Přeskočen (--skip-live-test): Celá cesta nové appky (připojení, plán, stavba, oprava, schválení) vyzkoušená živě 31. 12. 2026 na projektu z 0.11.0; změny v 0.12.0 kryjí automatické testy a nezávislá recenze.
