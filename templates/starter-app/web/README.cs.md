# __APP_NAME__

Malá webová appka (PWA): otevřete ji z odkazu, přidáte na plochu a po první návštěvě funguje i bez internetu.

- `src/core/` — logika (bez prohlížeče a frameworku), má vlastní testy: `npm test`
- `src/ui/` — to, co vidíte (Preact); jediné místo, které sahá na prohlížeč
- `public/manifest.webmanifest` a `public/sw.js` — instalace na plochu a režim bez internetu
- `npm run check:manifest` — zkontroluje, že jde appku nainstalovat (ikony, barvy, service worker)
- `npm run dev` pro vyzkoušení, `npm run build` pro sestavení
- **Kde jsou data:** v prohlížeči každého člověka. Na adrese `<majitel>.github.io` toto úložiště sdílejí všechny vaše appky a každý náhled změny (`/preview/pr-7/`, kód, který ještě nikdo neschválil): můžou ho číst, měnit i odeslat pryč. `APP` v `src/core/storage.ts` jen drží seznamy od sebe. Skutečná citlivá data dávejte jen do appky na [vlastní doméně](https://github.com/teamwain/teamwain/blob/main/docs/domena.md#česky) s vypnutými náhledy (`"app": { "previews": false }` v `teamwain.config.json`). Volá-li appka jinou službu, pracuje náhled se skutečnými daty.
- Chyby: neošetřená chyba ukáže hlášku s tlačítkem **Nahlásit chybu** (předvyplněné issue na GitHubu, appka sama nic neposílá). Nastavte `REPORT_REPO` v `src/ui/config.ts`
- Platby: nastavte `PAYMENT_LINK` v `src/ui/config.ts` na Payment Link ze Stripe a zobrazí se tlačítko **Zaplatit** (bez serveru a bez tajného klíče; viz [docs/platby.md](https://github.com/teamwain/teamwain/blob/main/docs/platby.md#česky)).
- Tlačítko „Chci změnu“: malý plovoucí odkaz v rohu otevře předvyplněný formulář issue na GitHubu (nápad, štítek `teamwain:idea`) s adresou stránky a velikostí okna; Teamwain ho pak postaví. Appka nic neposílá, žádný token. Návštěvníci bez přístupu do repa formulář neodešlou, proto jde tlačítko skrýt: `FEEDBACK_BUTTON = false` v `src/ui/config.ts` (nastavení Teamwain `app.feedbackButton: false`). Potřebuje `REPORT_REPO` nebo GitHub Pages, stejně jako hlášení chyb.
