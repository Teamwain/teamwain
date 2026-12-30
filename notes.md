# Teamwain v0.10.1

Česky níž. · [Deutsch](https://github.com/teamwain/teamwain/blob/v0.10.1/docs/vydani/de/v0.10.1.md)

## What to do
- **A project started before 0.10.1** gets the changes with `npx github:teamwain/teamwain#v0.10.1 sync`, or without a terminal by the steps below. A project that works keeps working without the update.
- **Did your project from 0.7 stop after you approved the plan?** It needs this update too: without it the building never starts.

### The update without a terminal
For a project made in 0.7 to 0.10.0. Everything happens on GitHub in the browser.
1. **A pull request named "chore(teamwain)" is only half of the update.** It moves the numbers of the version and nothing else. If it still waits, merge it first. The steps below bring the rest.
2. **Make a key for this one project.** In the settings of your GitHub account open Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Choose a short expiration, **Only select repositories** and your project. Under the permissions of the repository set Contents, Pull requests and Workflows to **Read and write**.
3. **Save the key in the project:** Settings → Secrets and variables → Actions → New repository secret, with the name `TEAMWAIN_UPDATE_TOKEN`. Put it nowhere else, not into a task or a chat. This is the simple way for one update: a key saved here could be used by a workflow on any branch of the project, so do not leave out step 6. For a permanent key use an [environment limited to the default branch](https://github.com/teamwain/teamwain/blob/v0.10.1/templates/workflows/README.md).
4. **Start the update:** Actions → Teamwain update → Run workflow.
5. **Merge the result.** In a few minutes there is a pull request from the branch `teamwain/update-v0.10.1`. Wait for green checks and merge it. When a task about the new version comes instead, it says what did not work out.
6. **When the result is merged, delete the key** in your account and the secret in the project.

## For users
- **The company desk starts from the wizard.** You press "Switch on" and the project prepares the plan by itself. Before, the AI was not allowed to do it and the desk never came. The desk is offered only to companies in the trial.
- **A correct second key is accepted.** The key that puts out company apps was refused as "too wide" even when it was right. A wrong one is now named already in the plan of the desk.
- **Getting an app ready for colleagues no longer gets stuck.** The step names exact files, so it can start, and the wizard shows its plan and your button by itself.
- **What the review finds is repaired first.** A sensitive change with mistakes goes back to the AI by itself; you are asked for your "yes" only when nothing is left to repair.
- **Write what should be different and it is read.** Under the change on GitHub write "Fix:" and what should be different. When we are not sure what you mean, we ask, at most twice.
- **A finished step of a private project is approved in the wizard.** Our App on GitHub needs one new right for it, "Pull requests: Read and write". It can read a change and write under it, never merge it. If you had the App before, accept the right once on GitHub; the last page of the wizard has the link.
- **A private project on free GitHub** gets its files at once. When GitHub still wants your confirmation, the wizard says so and shows where.
- **Connecting Claude is shorter:** one line to answer and clear states while you wait.
- **One "yes" to the plan is enough** also when the plan says that the sample pay button stays hidden. A step that we recognise as work on real payments still asks for your "yes".
- **A plan of a company app** no longer asks for an account at an outside database. The first version works on one device with made-up data; shared data come with the desk.

## In preparation
The board of a company with all its apps · shared data for colleagues · a company account on GitHub right in the wizard · a message when your app stops answering · a second AI that reads the change of the first one · asking a company app from your own AI · ChatGPT, Copilot and Gemini as another AI that can build for you · documentation and the history of outages on the web.

---

# Česky

## Co udělat
- **Projekt založený před 0.10.1** dostane změny příkazem `npx github:teamwain/teamwain#v0.10.1 sync`, nebo bez terminálu podle kroků níže. Projekt, který běží, poběží dál i bez aktualizace.
- **Zastavil se váš projekt z verze 0.7 po schválení plánu?** Potřebuje tuhle aktualizaci také: bez ní stavět nezačne.

### Aktualizace bez terminálu
Pro projekt založený ve verzi 0.7 až 0.10.0. Všechno jde udělat na GitHubu v prohlížeči.
1. **Pull request se jménem „chore(teamwain)“ je jen půlka aktualizace.** Posune čísla verze a nic víc. Čeká-li ještě, nejdřív ho slučte. Zbytek přinesou kroky níže.
2. **Vytvořte klíč jen pro tenhle projekt.** V nastavení svého účtu na GitHubu otevřete Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Zvolte krátkou platnost, **Only select repositories** a svůj projekt. V oprávněních repozitáře nastavte Contents, Pull requests a Workflows na **Read and write**.
3. **Uložte klíč do projektu:** Settings → Secrets and variables → Actions → New repository secret, jméno `TEAMWAIN_UPDATE_TOKEN`. Nikam jinam ho nedávejte, ani do úkolu nebo do chatu. Je to jednoduchá cesta pro jednu aktualizaci: takhle uložený klíč by mohl použít workflow z kterékoli větve projektu, proto nevynechte krok 6. Pro trvalý klíč použijte [prostředí omezené na výchozí větev](https://github.com/teamwain/teamwain/blob/v0.10.1/templates/workflows/README.md).
4. **Spusťte aktualizaci:** Actions → Teamwain update → Run workflow.
5. **Slučte výsledek.** Za pár minut přibude pull request z větve `teamwain/update-v0.10.1`. Počkejte na zelené kontroly a slučte ho. Když místo něj přijde úkol o nové verzi, stojí v něm, co se nepovedlo.
6. **Až bude výsledek sloučený, smažte klíč** ve svém účtu i tajemství v projektu.

## Pro uživatele
- **Firemní nástěnka se zapne z průvodce.** Stisknete „Zapnout“ a projekt připraví plán sám. Dřív to AI udělat nesměla a nástěnka nikdy nepřišla. Nabízí se jen firmám ve zkušebním provozu.
- **Správný druhý klíč projde.** Klíč, kterým se zveřejňují firemní appky, byl odmítnut jako „příliš silný“, i když byl v pořádku. Špatný se teď pozná už v plánu nástěnky.
- **Příprava appky pro kolegy se nezasekne.** Krok jmenuje přesné soubory, takže může začít, a průvodce sám ukáže jeho plán i vaše tlačítko.
- **Co najde kontrola, to se nejdřív opraví.** Citlivá změna s chybami se vrátí AI sama a o „ano“ vás požádáme, až když není co opravovat.
- **Napište, co má být jinak, a někdo to přečte.** Pod změnu na GitHubu napište „Oprav:“ a co má být jinak. Když si nejsme jistí, zeptáme se, nejvýš dvakrát.
- **Hotový krok soukromého projektu schválíte v průvodci.** Naše aplikace na GitHubu k tomu potřebuje jedno nové právo, „Pull requests: Read and write“. Umí změnu přečíst a napsat pod ni, nikdy ji nesloučí. Měli jste aplikaci už dřív? Potvrďte právo jednou na GitHubu, odkaz je na poslední stránce průvodce.
- **Soukromý projekt na bezplatném GitHubu** dostane soubory hned. Když GitHub přece jen chce vaše potvrzení, průvodce to řekne a ukáže kde.
- **Připojení Claude je kratší:** odpovíte na jednu větu a vidíte, na co se čeká.
- **K plánu stačí jedno „ano“** i tehdy, když v něm stojí, že ukázkové tlačítko platby zůstane skryté. Na krok, u kterého poznáme práci na skutečných platbách, se dál zeptáme.
- **Plán firemní appky** už nechce účet u cizí databáze. První verze běží na jednom zařízení se smyšlenými údaji, společná data přijdou s nástěnkou.

## Připravujeme
Firemní nástěnka se všemi appkami · společná data pro kolegy · firemní účet na GitHubu přímo v průvodci · zpráva, když vaše appka přestane odpovídat · druhá AI, která čte změnu po té první · dotaz na firemní appku z vlastní AI · ChatGPT, Copilot a Gemini jako další AI, která umí stavět · dokumentace a historie výpadků na webu.

## Živý test
- Přeskočen (--skip-live-test): Živá zkouška průvodce, firmy a appek proběhla ručně na 0.10.0 dne 30. 12. 2026; změny v 0.10.1 kryjí automatické testy a čtyři recenze.
