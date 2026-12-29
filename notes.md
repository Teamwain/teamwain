# Teamwain v0.9.0

Česky níž.

## What to do
- **A project started before 0.9.0** gets the changes with `npx github:teamwain/teamwain#v0.9.0 sync`, or without a terminal by the steps below. The command also moves the version number in workflows of your own. A project that works keeps working without the update.
- **A project from the wizard made in 0.7** that stopped after you approved the plan needs this update too: it never started building. Version 0.8.0 fixed it.

### The update without a terminal
For a project made in 0.7 or 0.8. Everything happens on GitHub in the browser.
1. **A pull request named "chore(teamwain)" is only half of the update.** It moves the numbers of the version and nothing else. If it still waits, merge it first. The steps below bring the rest.
2. **Make a key for this one project.** In the settings of your GitHub account open Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Choose a short expiration, **Only select repositories** and your project. Under the permissions of the repository set Contents, Pull requests and Workflows to **Read and write**.
3. **Save the key in the project:** Settings → Secrets and variables → Actions → New repository secret, with the name `TEAMWAIN_UPDATE_TOKEN`. Put it nowhere else, not into a task or a chat.
4. **Start the update:** Actions → Teamwain update → Run workflow.
5. **Merge the result.** In a few minutes there is a pull request from the branch `teamwain/update-v0.9.0`. Wait for green checks and merge it. When a task about the new version comes instead, it says what did not work out.
6. **When the result is merged, delete the key** in your account and the secret in the project.

## For users
- **Did your project from 0.7 stop after you approved the plan?** Do not put this update off: without it the building never starts.
- **The change "chore(teamwain)" moves only the version numbers,** even if the task in your project says that it updates everything. Merge it first; the rest needs the steps under [What to do](https://github.com/teamwain/teamwain/releases/tag/v0.9.0).
- **You approve a finished part with one tap in the wizard,** not three on GitHub. This holds for projects the wizard starts from this version on; older ones approve as before.
- **Before you approve, you see how the app looked before the change and after it.** A machine takes the pictures, not whoever built the change.
- **A change that could not be checked does not go through without you.** The review gets its own proof, the word of the builder is not enough. When nothing can be verified, the change stops and you get one message with how to answer.
- **At a sensitive change you also read what may go wrong,** not only what went well.
- **The plan says more before the building starts:** where the app reads from, where it sends things, and when it pays to buy something ready, it says so. You can send it to the colleague who does that work today.
- **"How long does it take you today?"** Teamwain asks at the start and again after a month, so you see how much time the app really saved.
- **The same mistake for the third time is not another try.** Teamwain stops and changes its way. And when it finds a mistake in one place, it checks the others.
- **The preview of an app with sign-in no longer works with your real data.** An older project gets it only with the whole update above.
- **An empty build no longer takes a finished app off its address.** The run stops and says what to check.
- **A link to a screen inside the app opens directly** when you save it or send it. For a web app with one page.
- **A private project costs about a third at GitHub,** and you hear in time when the free minutes run out. An older project needs `sync`.
- **"Connections" in the wizard:** what your app stands on.
- **A password put by mistake into a text of the project** is found also in a change of documentation only.
- **Licences:** a new library with terms that could be a problem for your app is shown before it gets in.
- **The app can go through itself once a week.** It finds dead links and errors on the screen and suggests a repair. It sends nothing and you switch it on. For a web app without a sign-in that is published with GitHub Pages, in a project with the hourly task on.
- **What you write in the wizard is not lost,** even when you close the page.
- **The story of the app also says how much care it wants after the start.**
- **Two new building blocks:** watching for a number rewritten by hand, and "next to the old table", which shows what does not match it.

## In preparation
The board of a company with all its apps · a second AI that reads the change of the first one · asking a company app from your own AI · ChatGPT, Copilot and Gemini as another AI that can build for you · documentation and the history of outages on the web · shared data for colleagues · a company account on GitHub right in the wizard.

---

# Česky

## Co udělat
- **Projekt založený před 0.9.0** dostane změny příkazem `npx github:teamwain/teamwain#v0.9.0 sync`, nebo bez terminálu podle kroků níže. Příkaz posune číslo verze i ve vašich vlastních workflow. Projekt, který běží, poběží dál i bez aktualizace.
- **Projekt z průvodce založený ve verzi 0.7,** který se po schválení plánu zastavil, potřebuje tuhle aktualizaci také: stavět nikdy nezačal. Opravila to verze 0.8.0.

### Aktualizace bez terminálu
Pro projekt založený ve verzi 0.7 nebo 0.8. Všechno jde udělat na GitHubu v prohlížeči.
1. **Pull request se jménem „chore(teamwain)“ je jen půlka aktualizace.** Posune čísla verze a nic víc. Čeká-li ještě, nejdřív ho slučte. Zbytek přinesou kroky níže.
2. **Vytvořte klíč jen pro tenhle projekt.** V nastavení svého účtu na GitHubu otevřete Developer settings → Personal access tokens → Fine-grained tokens → Generate new token. Zvolte krátkou platnost, **Only select repositories** a svůj projekt. V oprávněních repozitáře nastavte Contents, Pull requests a Workflows na **Read and write**.
3. **Uložte klíč do projektu:** Settings → Secrets and variables → Actions → New repository secret, jméno `TEAMWAIN_UPDATE_TOKEN`. Nikam jinam ho nedávejte, ani do úkolu nebo do chatu.
4. **Spusťte aktualizaci:** Actions → Teamwain update → Run workflow.
5. **Slučte výsledek.** Za pár minut přibude pull request z větve `teamwain/update-v0.9.0`. Počkejte na zelené kontroly a slučte ho. Když místo něj přijde úkol o nové verzi, stojí v něm, co se nepovedlo.
6. **Až bude výsledek sloučený, smažte klíč** ve svém účtu i tajemství v projektu.

## Pro uživatele
- **Zastavil se váš projekt z verze 0.7 po schválení plánu?** Neodkládejte tuhle aktualizaci: bez ní stavět nezačne.
- **Změna „chore(teamwain)“ posune jen čísla verze,** i když úkol ve vašem projektu píše, že aktualizuje všechno. Nejdřív ji slučte; zbytek chce kroky z části [Co udělat](https://github.com/teamwain/teamwain/releases/tag/v0.9.0).
- **Hotovou část schválíte jedním klepnutím v průvodci,** ne třemi na GitHubu. Platí pro projekty, které průvodce založí od téhle verze; starší schvalují jako dosud.
- **U schválení je vidět, jak appka vypadala před změnou a po ní.** Fotí ji stroj, ne ten, kdo ji stavěl.
- **Co nikdo neověřil, neprojde bez vás.** Kontrola si důkaz obstará sama, hlášení stavitele jí nestačí. Když nic ověřit nejde, změna se zastaví, dostanete jednu zprávu a v ní návod, jak odpovědět. Zpráva přijde i v projektu, kde vedle stavby žádná další AI neběží.
- **U citlivé změny stojí i to, co se může pokazit,** ne jen co se povedlo.
- **Plán řekne víc, než se začne stavět:** odkud appka čte, kam co posílá, a když se vyplatí spíš něco hotového koupit, napíše to rovnou. Můžete ho poslat kolegovi, který tu práci dnes dělá.
- **„Jak dlouho to děláte dnes?“** Teamwain se zeptá na začátku a po měsíci znovu, takže uvidíte, kolik času appka opravdu ušetřila.
- **Stejná chyba potřetí už není další pokus.** Teamwain se zastaví a změní postup. A když chybu najde na jednom místě, projde i ostatní.
- **Náhled appky s přihlášením už nepracuje se skutečnými daty.** Starší projekt to dostane až s celou aktualizací podle kroků výše.
- **Prázdné sestavení už nesmaže hotovou appku z její adresy.** Běh se zastaví a řekne, co zkontrolovat.
- **Odkaz na obrazovku uvnitř appky se otevře i přímo,** když si ho uložíte nebo pošlete. U webové appky s jednou stránkou; appka si o to řekne sama.
- **Soukromý projekt stojí u GitHubu asi třetinu:** při naší zkoušce 5 centů za jednu novou část appky místo 15, a když se na něm nepracuje, podle výpočtu 1 až 2 minuty denně místo 44. Když docházejí bezplatné minuty, dozvíte se včas, co udělat; appka běží dál. Starší projekt potřebuje `sync`, ten i poradí, co změnit.
- **„Propojení“ v průvodci:** na čem vaše appka stojí, k čemu která služba je, co se stane, když vypadne, a co dělat, když minuty nestačí.
- **Heslo omylem vložené do textu projektu** najde kontrola i u změny, která mění jen dokumentaci.
- **Kontrola licencí:** nová knihovna s podmínkami, které by appce mohly vadit, se ukáže dřív, než se dostane dovnitř.
- **Appka se může jednou týdně sama projít.** Najde mrtvé odkazy a chyby na obrazovce a navrhne opravu. Nic neodesílá a zapínáte ji vy. Platí pro webovou appku bez přihlášení, zveřejněnou přes GitHub Pages, v projektu se zapnutou hodinovou úlohou.
- **Co v průvodci napíšete, se neztratí,** ani když stránku zavřete.
- **Příběh appky řekne i to, kolik péče chce po spuštění.**
- **Dva nové stavební kameny:** hlídání ručně přepsaného čísla a „vedle staré tabulky“, který ukáže, co se s ní neshoduje.
- **Přehled, zprávy i návody mluví jedním hlasem** a vykají.

## Připravujeme
- **Firemní nástěnka:** appky firmy na jednom místě i s těmi, které vznikly jinde, každý vidí jen své řádky, upozornění, když data najednou vypadají špatně, a přehledy, které chodí samy. Citlivou appku nepůjde pustit lidem bez vlastníka a zálohy.
- **Druhá AI na kontrolu:** jedna AI staví, druhá od jiného výrobce změnu přečte a poradí.
- **Zeptat se firemní appky ze své AI.** Zapíná to správce, u appky s citlivými údaji to nepůjde.
- **ChatGPT, Copilot a Gemini** jako další AI, která u vás může stavět.
- **Dokumentace na webu** a veřejná historie výpadků.
- **Společná data pro kolegy** a **firemní účet na GitHubu přímo v průvodci.**

## Živý test
- Přeskočen (--skip-live-test): živá zkouška proběhla na cvičné appce: povýšení z 0.8.0, stavba, sloučení a zveřejnění 29. 12. 2026
