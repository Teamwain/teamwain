# Teamwain v0.13.0

Česky níž. · [Deutsch](https://github.com/teamwain/teamwain/blob/v0.13.0/docs/vydani/de/v0.13.0.md)

## What to do
- **A project started before 0.13.0** is updated from the wizard. Within a week the project notices the new version by itself. Then open it at [start.teamwain.app](https://start.teamwain.app/), press **Update** and send the message that is ready there. Claude does the rest and tells you when it is done. A project that works keeps working without the update.
- **You do not want to wait?** On GitHub open Actions → Teamwain update → Run workflow. In a few minutes the button is there.
- **Without Claude, or in a project of a company:** `npx github:teamwain/teamwain#v0.13.0 sync`, or the steps with a key from the [notes to 0.12.0](https://github.com/teamwain/teamwain/blob/v0.12.0/docs/vydani/en/v0.12.0.md).

## For users
- **An update is one button and one message.** No key and no clicks on GitHub. Claude changes only the files of Teamwain, merges them only when all checks are green, and otherwise merges nothing and tells you why.
- **You can really use your app, not only try it out.** In your own private project you choose where on the last page. **On this computer:** you save the app as one file and open it with a double click. What you enter stays in that browser. **On your phone:** the app gets a permanent address on your own free Cloudflare account and every change you approve goes there by itself. This works for a new app without a sign-in and without shared data.
- **On an iPhone add the app to the home screen first,** then start entering. The icon keeps entries of its own.
- **An app built by Claude is also checked by a helper that did not build it.** It looks for what fails at the edges, such as an empty field or the end of a month.
- **The wizard knows that your project is private** and no longer says it could not find out.
- **A better name of the project** in more languages.
- **The website on a phone** has links in the header again, bigger ones at the bottom, and it says that the first version of an app is built in one go.

## What we have not tried
The update from the button in a live project before this release · the saved file in Chrome on Windows, in Firefox and in Safari on a computer (Edge on Windows works) · the permanent address on Android and with a brand new Cloudflare account.

## In preparation
The board of a company with all its apps · shared data for colleagues · a company account on GitHub right in the wizard · a message when your app stops answering · a second AI that reads the change of the first one · asking a company app from your own AI · ChatGPT, Copilot and Gemini as another AI that can build for you · documentation and the history of outages on the web.

---

# Česky

## Co udělat
- **Projekt založený před 0.13.0** aktualizujete z průvodce. Projekt si nové verze do týdne všimne sám. Pak ho otevřete na [start.teamwain.app](https://start.teamwain.app/), stiskněte **Aktualizovat** a odešlete připravenou zprávu. Zbytek udělá Claude a řekne, až bude hotovo. Projekt, který běží, poběží dál i bez aktualizace.
- **Nechcete čekat?** Na GitHubu otevřete Actions → Teamwain update → Run workflow. Za pár minut tam tlačítko bude.
- **Bez Claude nebo ve firemním projektu:** `npx github:teamwain/teamwain#v0.13.0 sync`, nebo kroky s klíčem z [poznámek k 0.12.0](https://github.com/teamwain/teamwain/blob/v0.12.0/docs/vydani/v0.12.0.md).

## Pro uživatele
- **Aktualizace je jedno tlačítko a jedna zpráva.** Žádný klíč a žádné klikání na GitHubu. Claude mění jen soubory Teamwainu a sloučí je, jen když jsou všechny kontroly zelené. Jinak nesloučí nic a řekne proč.
- **Appku můžete doopravdy používat, nejen zkoušet.** Ve vlastním soukromém projektu si na poslední stránce vyberete kde. **Na tomhle počítači:** appku uložíte jako jeden soubor a otevřete dvojklikem. Co zapíšete, zůstane v tom prohlížeči. **V mobilu:** appka dostane stálou adresu na vašem vlastním bezplatném účtu u Cloudflare a každá schválená změna se tam nahraje sama. Platí pro novou appku bez přihlašování a bez společných dat.
- **Na iPhonu si appku nejdřív přidejte na plochu,** teprve pak do ní zapisujte. Ikona má vlastní zápisy.
- **Appku od Claude zkontroluje i pomocník, který ji nestavěl.** Hledá, co selže na hranicích, třeba prázdné políčko nebo konec měsíce.
- **Průvodce ví, že je váš projekt soukromý,** a už netvrdí, že se to nepodařilo zjistit.
- **Lepší jméno projektu** ve více jazycích.
- **Web na mobilu** má v hlavičce zase odkazy, dole větší, a říká, že se první verze appky staví najednou.

## Co jsme nevyzkoušeli
Aktualizaci tlačítkem v živém projektu před tímto vydáním · uložený soubor v Chromu na Windows, ve Firefoxu a v Safari na počítači (v Edge na Windows funguje) · stálou adresu na Androidu a s úplně novým účtem Cloudflare.

## Připravujeme
Firemní nástěnka se všemi appkami · společná data pro kolegy · firemní účet na GitHubu přímo v průvodci · zpráva, když vaše appka přestane odpovídat · druhá AI, která čte změnu po té první · dotaz na firemní appku z vlastní AI · ChatGPT, Copilot a Gemini jako další AI, která umí stavět · dokumentace a historie výpadků na webu.

## Živý test
- Přeskočen (--skip-live-test): Vyzkoušeno 31. 12. 2026: aktualizace staré cvičné appky na 0.12.0 s Claude, appka uložená v počítači v Edge na Windows, stálá adresa na iPhonu. Aktualizace tlačítkem z průvodce se zkouší hned po vydání.
