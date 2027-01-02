# __APP_NAME__

Malá mobilní appka v Expo (React Native + TypeScript). Běží na iPhonu, iPadu, Androidu i v prohlížeči a na vyzkoušení nepotřebujete Mac, Xcode, Android Studio ani žádný účet.

- `src/core/` — logika (bez React a React Native), má obyčejné testy: `npm test`
- `src/ui/` — co vidíte (obrazovka a texty v en + cs + de)
- `app.json` — jméno a nastavení appky (nejdřív změňte `name` a `slug`)
- `node scripts/check-starter.mjs` — zkontroluje projekt bez instalace (připnuté verze, logika bez UI, žádné tajemství v repu)

## Úroveň 1: náhled zdarma a bez účtu

**V prohlížeči telefonu (z GitHubu):**
1. Otevřete pull request, který mění `app.json` nebo `src/**` (nebo GitHub → **Actions** → **App · Preview** → **Run workflow**).
2. Otevřete dokončený běh → **Artifacts** → `web-preview` → stáhněte a rozbalte.
3. Složku zpřístupněte (`npx serve rozbalena-slozka`) a adresu otevřete v prohlížeči. Soubory se musí servírovat, otevření `index.html` z disku nefunguje. Odkaz, který se v pull requestu otevře sám, přijde později.

**Na počítači a pak v telefonu:**
1. `npm ci` a `npm run web` — appka se otevře v prohlížeči.
2. Do telefonu nainstalujte z obchodu **Expo Go**, spusťte `npm start` a naskenujte QR kód (Android: v Expo Go; iPhone: fotoaparátem). Telefon a počítač musí být na stejné Wi-Fi.

Expo Go je nástroj pro vývojáře, ne cesta k dalším lidem, a neukáže všechno, co umí skutečná appka (notifikace, přihlášení přes jinou službu, mapy).

## Úrovně 2 a 3 (tenhle starter je neobsahuje)

Appka, kterou pošlete kamarádovi, chce účet Expo; s GitHubem ho propojíte bez klíče a build se sám zatím nespustí. Přístupový token je jen pro pokročilé, kteří staví z příkazové řádky. Vydání do App Store nebo Google Play chce účty vývojáře, poplatky a člověka, který klikne „odeslat“. Teamwain za vás nikdy neplatí ani nezakládá účty. Co který krok potřebuje, kolik stojí a co zůstává na člověku: `docs/rozhodnuti/2026-12-13-mobilni-appky.md` v repu Teamwain.

Návod krok za krokem (účet, propojení s GitHubem, pro pokročilé token a `teamwain setup`): `docs/expo.md` v repu Teamwain.

## Dobré vědět

- Seznam žije jen v paměti: po restartu je prázdný. Ukládání chce knihovnu (třeba AsyncStorage) — přidejte ji přes `npx expo install <jméno>` a verzi nechte připnutou.
- Verze v `package.json` jsou schválně přesné (bez `^`): dvě instalace dají stejnou appku. Po změně verze Expo je srovnejte příkazem `npx expo install --fix`.
- Chyby: neošetřená chyba ukáže hlášku s tlačítkem **Nahlásit chybu** (předvyplněné issue na GitHubu, appka sama nic neposílá). Nastavte `REPORT_REPO` v `src/ui/config.ts`
- Platby: nastavte `PAYMENT_LINK` v `src/ui/config.ts` na Payment Link ze Stripe a zobrazí se tlačítko **Zaplatit** (bez serveru a bez tajného klíče; viz [docs/platby.md](https://github.com/teamwain/teamwain/blob/main/docs/platby.md#česky)).
