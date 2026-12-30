# Teamwain v0.10.0

Česky níž. · [Deutsch](https://github.com/teamwain/teamwain/blob/v0.10.0/docs/vydani/de/v0.10.0.md)

## What to do
- **A project started before 0.10.0** gets the changes with `npx github:teamwain/teamwain#v0.10.0 sync`, or without a terminal by the steps below. A project that works keeps working without the update.
- **Did your project from 0.7 stop after you approved the plan?** It needs this update too: without it the building never starts.

### The update without a terminal
For a project made in 0.7, 0.8 or 0.9. Everything happens on GitHub in the browser.
1. **A pull request named "chore(teamwain)" is only half of the update.** It moves the numbers of the version and nothing else. If it still waits, merge it first. The steps below bring the rest.
2. **Make a key for this one project.** In the settings of your GitHub account open Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Choose a short expiration, **Only select repositories** and your project. Under the permissions of the repository set Contents, Pull requests and Workflows to **Read and write**.
3. **Save the key in the project:** Settings → Secrets and variables → Actions → New repository secret, with the name `TEAMWAIN_UPDATE_TOKEN`. Put it nowhere else, not into a task or a chat. This is the simple way for one update: a key saved here could be used by a workflow on any branch of the project, so do not leave out step 6. For a permanent key use an [environment limited to the default branch](https://github.com/teamwain/teamwain/blob/v0.10.0/templates/workflows/README.md).
4. **Start the update:** Actions → Teamwain update → Run workflow.
5. **Merge the result.** In a few minutes there is a pull request from the branch `teamwain/update-v0.10.0`. Wait for green checks and merge it. When a task about the new version comes instead, it says what did not work out.
6. **When the result is merged, delete the key** in your account and the secret in the project.

## For users
- **A private project starts fewer machines at GitHub.** One part of an app, from your "yes" to the merge, takes 9 jobs instead of 21 in a project without GitHub Pages. GitHub bills every started job as at least a whole minute. With GitHub Pages it is 14. An older project needs the update above.
- **What you change in the meantime stays yours.** When a file changes between the plan of an installation and its writing, Teamwain writes nothing, says which file it was and makes a new plan.
- **An edited workflow does not lose its work.** When you have changed "Deploy pages" yourself, labels, the checklist and the map go on as before, and the update says so.
- **"Connections" in the wizard** no longer shows an outage that is over.
- **You can describe your idea in up to 600 characters** instead of 300, and the wizard stops saying "too long" the moment the text fits.
- **When the free minutes of GitHub run out,** the warning says that the checks wait for the first day of the month, instead of asking for a paid plan.
- **An app that asks your own AI:** a computer known only by a name (for example `gpu-server`) no longer counts as inside the company until the administrator confirms it, and it needs an encrypted address. An app made earlier gets it only when you ask the AI to renew that part.

## In preparation
The board of a company with all its apps · shared data for colleagues · a company account on GitHub right in the wizard · a message when your app stops answering · a second AI that reads the change of the first one · asking a company app from your own AI · ChatGPT, Copilot and Gemini as another AI that can build for you · documentation and the history of outages on the web.

---

# Česky

## Co udělat
- **Projekt založený před 0.10.0** dostane změny příkazem `npx github:teamwain/teamwain#v0.10.0 sync`, nebo bez terminálu podle kroků níže. Projekt, který běží, poběží dál i bez aktualizace.
- **Zastavil se váš projekt z verze 0.7 po schválení plánu?** Potřebuje tuhle aktualizaci také: bez ní stavět nezačne.

### Aktualizace bez terminálu
Pro projekt založený ve verzi 0.7, 0.8 nebo 0.9. Všechno jde udělat na GitHubu v prohlížeči.
1. **Pull request se jménem „chore(teamwain)“ je jen půlka aktualizace.** Posune čísla verze a nic víc. Čeká-li ještě, nejdřív ho slučte. Zbytek přinesou kroky níže.
2. **Vytvořte klíč jen pro tenhle projekt.** V nastavení svého účtu na GitHubu otevřete Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Zvolte krátkou platnost, **Only select repositories** a svůj projekt. V oprávněních repozitáře nastavte Contents, Pull requests a Workflows na **Read and write**.
3. **Uložte klíč do projektu:** Settings → Secrets and variables → Actions → New repository secret, jméno `TEAMWAIN_UPDATE_TOKEN`. Nikam jinam ho nedávejte, ani do úkolu nebo do chatu. Je to jednoduchá cesta pro jednu aktualizaci: takhle uložený klíč by mohl použít workflow z kterékoli větve projektu, proto nevynechte krok 6. Pro trvalý klíč použijte [prostředí omezené na výchozí větev](https://github.com/teamwain/teamwain/blob/v0.10.0/templates/workflows/README.md).
4. **Spusťte aktualizaci:** Actions → Teamwain update → Run workflow.
5. **Slučte výsledek.** Za pár minut přibude pull request z větve `teamwain/update-v0.10.0`. Počkejte na zelené kontroly a slučte ho. Když místo něj přijde úkol o nové verzi, stojí v něm, co se nepovedlo.
6. **Až bude výsledek sloučený, smažte klíč** ve svém účtu i tajemství v projektu.

## Pro uživatele
- **Soukromý projekt spouští na GitHubu méně strojů.** Jedna část appky, od vašeho „ano“ po sloučení, vyjde v projektu bez GitHub Pages na 9 úloh místo 21. GitHub účtuje každou spuštěnou úlohu nejméně jako celou minutu. S GitHub Pages jich je 14. Starší projekt potřebuje aktualizaci podle kroků výše.
- **Co mezitím změníte, zůstane vaše.** Když se soubor změní mezi plánem instalace a zápisem, Teamwain nezapíše nic, řekne, který to byl, a připraví nový plán.
- **Upravený workflow nepřijde o svou práci.** Když jste si „Deploy pages“ změnili sami, štítky, checklist i mapa běží dál jako dřív a aktualizace to napíše.
- **„Propojení“ v průvodci** už neukazuje výpadek, který skončil.
- **Nápad můžete popsat až 600 znaky** místo 300 a průvodce přestane hlásit „moc dlouhé“ hned, jak se text vejde.
- **Když dojdou bezplatné minuty na GitHubu,** varování řekne, že kontroly počkají do prvního dne v měsíci, místo aby chtělo placený tarif.
- **Appka, která se ptá vaší vlastní AI:** počítač známý jen jménem (třeba `gpu-server`) se nebere jako uvnitř firmy, dokud ho správce nepotvrdí, a potřebuje šifrovanou adresu. Dřív vytvořená appka to dostane, až když řeknete AI, ať tu část obnoví.

## Připravujeme
Firemní nástěnka se všemi appkami · společná data pro kolegy · firemní účet na GitHubu přímo v průvodci · zpráva, když vaše appka přestane odpovídat · druhá AI, která čte změnu po té první · dotaz na firemní appku z vlastní AI · ChatGPT, Copilot a Gemini jako další AI, která umí stavět · dokumentace a historie výpadků na webu.

## Živý test
- Přeskočen (--skip-live-test): živý test na skutečném GitHubu a Claude začíná hned po vydání 30. 12. 2026; před vydáním prošly automatické testy a celá cesta nanečisto s napodobeným GitHubem
