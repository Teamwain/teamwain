# Teamwain v0.11.0

Česky níž. · [Deutsch](https://github.com/teamwain/teamwain/blob/v0.11.0/docs/vydani/de/v0.11.0.md)

## What to do
- **A project started before 0.11.0** gets the changes with `npx github:teamwain/teamwain#v0.11.0 sync`, or without a terminal by the steps below. A project that works keeps working without the update.

### The update without a terminal
For a project made in 0.7 to 0.10.1. Everything happens on GitHub in the browser.
1. **A pull request named "chore(teamwain)" is only half of the update.** It moves the numbers of the version and nothing else. If it still waits, merge it first. The steps below bring the rest.
2. **Make a key for this one project.** In the settings of your GitHub account open Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Choose a short expiration, **Only select repositories** and your project. Under the permissions of the repository set Contents, Pull requests and Workflows to **Read and write**.
3. **Save the key in the project:** Settings → Secrets and variables → Actions → New repository secret, with the name `TEAMWAIN_UPDATE_TOKEN`. Put it nowhere else, not into a task or a chat. This is the simple way for one update: a key saved here could be used by a workflow on any branch of the project, so do not leave out step 6. For a permanent key use an [environment limited to the default branch](https://github.com/teamwain/teamwain/blob/v0.11.0/templates/workflows/README.md).
4. **Start the update:** Actions → Teamwain update → Run workflow.
5. **Merge the result.** In a few minutes there is a pull request from the branch `teamwain/update-v0.11.0`. Wait for green checks and merge it. When a task about the new version comes instead, it says what did not work out.
6. **When the result is merged, delete the key** in your account and the secret in the project.

## For users
- **The first version of a new app is built at once.** You say "yes" to the plan and the next thing you approve is the finished app. Until now every part waited for its own approval. The parts are still built and tested one after another and the whole is reviewed before you see it.
- **The plan shows how the app will look.** When you have no design of your own, the AI looks at good apps of the same trade, when it can search the web, and proposes colours, font and layout. You see the main screen as a picture and one "yes" approves the plan and the look. It takes ideas, never names, texts or pictures.
- **In a new web app the colour is really seen:** on the header, the main button and the menu.
- **The first message of Claude says where you are,** what happens now, what comes next and what is needed from you.
- **A company app gets its shared data by itself.** After your "yes" to its plan the project writes the entry of the database down itself; you no longer approve it on GitHub. Only when the rules of your project guard the main branch, a change to approve comes.
- **One question, one e-mail.** There used to be two, the second one sometimes after you had answered.
- **The wizard no longer shows an old state** while it is loading, and your approval is not thrown away when a link to the app arrives meanwhile.
- **What the AI could not try itself** is written as a plain question for you.

## In preparation
The board of a company with all its apps · shared data for colleagues · a company account on GitHub right in the wizard · a message when your app stops answering · a second AI that reads the change of the first one · asking a company app from your own AI · ChatGPT, Copilot and Gemini as another AI that can build for you · documentation and the history of outages on the web.

---

# Česky

## Co udělat
- **Projekt založený před 0.11.0** dostane změny příkazem `npx github:teamwain/teamwain#v0.11.0 sync`, nebo bez terminálu podle kroků níže. Projekt, který běží, poběží dál i bez aktualizace.

### Aktualizace bez terminálu
Pro projekt založený ve verzi 0.7 až 0.10.1. Všechno jde udělat na GitHubu v prohlížeči.
1. **Pull request se jménem „chore(teamwain)“ je jen půlka aktualizace.** Posune čísla verze a nic víc. Čeká-li ještě, nejdřív ho slučte. Zbytek přinesou kroky níže.
2. **Vytvořte klíč jen pro tenhle projekt.** V nastavení svého účtu na GitHubu otevřete Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Zvolte krátkou platnost, **Only select repositories** a svůj projekt. V oprávněních repozitáře nastavte Contents, Pull requests a Workflows na **Read and write**.
3. **Uložte klíč do projektu:** Settings → Secrets and variables → Actions → New repository secret, jméno `TEAMWAIN_UPDATE_TOKEN`. Nikam jinam ho nedávejte, ani do úkolu nebo do chatu. Je to jednoduchá cesta pro jednu aktualizaci: takhle uložený klíč by mohl použít workflow z kterékoli větve projektu, proto nevynechte krok 6. Pro trvalý klíč použijte [prostředí omezené na výchozí větev](https://github.com/teamwain/teamwain/blob/v0.11.0/templates/workflows/README.md).
4. **Spusťte aktualizaci:** Actions → Teamwain update → Run workflow.
5. **Slučte výsledek.** Za pár minut přibude pull request z větve `teamwain/update-v0.11.0`. Počkejte na zelené kontroly a slučte ho. Když místo něj přijde úkol o nové verzi, stojí v něm, co se nepovedlo.
6. **Až bude výsledek sloučený, smažte klíč** ve svém účtu i tajemství v projektu.

## Pro uživatele
- **První verze nové appky se postaví najednou.** Řeknete „ano“ k plánu a další, co schvalujete, je hotová appka. Dosud čekala na schválení každá část zvlášť. Části se dál staví a testují jedna po druhé a celek projde kontrolou, než ho uvidíte.
- **Plán ukáže, jak bude appka vypadat.** Nemáte-li vlastní předlohu, AI si projde dobré appky z oboru (když smí hledat na webu) a navrhne barvy, písmo a rozložení. Hlavní obrazovku uvidíte jako obrázek a jedno „ano“ platí pro plán i vzhled. Bere si nápady, nikdy jména, texty ani obrázky.
- **V nové webové appce je barva opravdu vidět:** v záhlaví, na hlavním tlačítku a v nabídce.
- **První zpráva od Claude řekne, kde jste,** co se děje teď, co přijde potom a co je potřeba od vás.
- **Firemní appka dostane společná data sama.** Po vašem „ano“ k plánu si projekt údaj o databázi zapíše sám, na GitHubu ho už neschvalujete. Jen když pravidla projektu chrání hlavní větev, přijde změna ke schválení.
- **Jedna otázka, jeden e-mail.** Dřív chodily dva, druhý někdy až po vaší odpovědi.
- **Průvodce při načítání neukazuje starý stav** a vaše schválení se nezahodí, když mezitím přijde odkaz na appku.
- **Co AI sama vyzkoušet nemohla,** napíše jako obyčejnou otázku pro vás.

## Připravujeme
Firemní nástěnka se všemi appkami · společná data pro kolegy · firemní účet na GitHubu přímo v průvodci · zpráva, když vaše appka přestane odpovídat · druhá AI, která čte změnu po té první · dotaz na firemní appku z vlastní AI · ChatGPT, Copilot a Gemini jako další AI, která umí stavět · dokumentace a historie výpadků na webu.

## Živý test
- Přeskočen (--skip-live-test): Změny v 0.11.0 kryjí automatické testy a dvě nezávislé recenze; živá zkouška nové appky začíná hned po vydání 30. 12. 2026.
