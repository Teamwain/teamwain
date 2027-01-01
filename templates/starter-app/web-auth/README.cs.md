# __APP_NAME__

Malá webová appka (PWA) s **přihlášením odkazem z e-mailu** a **seznamy sdílenými mezi lidmi**, nad databází Supabase. Otevřete ji z odkazu a přidáte na plochu.

- Bez připojení k databázi appka běží v **ukázkovém režimu** (hláška a seznam jen v zařízení); build kvůli tomu nikdy nespadne.
- `src/core/` — logika (bez prohlížeče, frameworku a sítě); má vlastní testy: `npm test`
- `src/ui/` — co vidíte (Preact); `src/ui/backend.ts` je jediné místo, kde vzniká připojení
- `backend/` — databáze: tabulky, pravidla, kdo co vidí (row level security), ukázková data, testy pravidel. Viz `backend/README.cs.md`
- `npm run dev` ji vyzkouší, `npm run build` ji postaví, `npm run check:manifest` zkontroluje instalaci appky

## Připojení k vaší databázi (jednou)

1. Vytvořte databázi. Tabulky do ní přidá **jen** GitHub (SQL editor v Supabase nepoužívejte: nezapíše, co proběhlo, a další běh pak spadne).
   1. Na supabase.com založte zdarma projekt. Zvolte heslo k databázi a uložte si ho.
   2. Na GitHubu v repozitáři otevřete **Settings → Environments → New environment** a pojmenujte ho `supabase-production`.
   3. V něm zapněte **Required reviewers**, přidejte sebe a uložte.
   4. Tamtéž přes **Add environment secret** přidejte `SUPABASE_ACCESS_TOKEN`: token vytvoříte v Supabase na stránce **Access Tokens** ve svém účtu (supabase.com/dashboard/account/tokens).
   5. Stejně přidejte `SUPABASE_DB_PASSWORD`: to je heslo z bodu 1.
   6. V **Settings → Secrets and variables → Actions → Variables** přidejte `SUPABASE_PROJECT_REF`: 20 znaků z adresy projektu (`https://<těch 20 znaků>.supabase.co`).
   7. Otevřete **Actions → Backend · Migrate → Run workflow**.
   8. Běh počká na schválení: otevřete ho, klikněte na **Review deployments**, zaškrtněte `supabase-production` a potvrďte **Approve and deploy**.
   - **Soukromý repozitář:** schvalování běhu tu GitHub nabízí jen v tarifu Enterprise, takže na Pro a Team běh nepočká a tabulky změní hned. Na tarifu zdarma nejde uložit ani tajemství do prostředí; tam požádejte někoho z IT o `npx supabase@3.6.0 db push --workdir backend --remote="<adresa Session pooler>"`.
2. V Supabase otevřete **Authentication → URL configuration** a přidejte adresu své appky mezi povolené adresy pro přesměrování (odkaz v e-mailu vede zpátky tam).
3. Zkopírujte `.env.example` do `.env` a vyplňte `VITE_SUPABASE_URL` a `VITE_SUPABASE_PUBLISHABLE_KEY` (**publishable** klíč; Project settings → API keys).
4. `npm run dev`.

## Zálohy: na tarifu zdarma se data nezálohují

Supabase na tarifu zdarma databázi nezálohuje a Teamwain zatím také ne (placené tarify Supabase zálohují denně). Co smažete nebo co se ztratí, nejde vrátit.

Po každé důležité změně si udělejte kopii ručně: v Supabase otevřete **Table Editor**, u tabulek `lists`, `list_members`, `list_invites` a `items` zvolte export do CSV (název tlačítka se může lišit) a soubory uložte **mimo tento repozitář** (jsou v nich údaje lidí). Kopie neobsahuje uživatelské účty ani pravidla a obnovu z ní nemáme vyzkoušenou.

## Klíče

Do appky patří jen adresa projektu a **veřejný** klíč. Tajný klíč (`sb_secret_…`, starší název `service_role`) a přístupové tokeny (`sbp_…`) obcházejí všechna pravidla: nikdy je nedávejte do appky, `.env`, tohoto repa ani do chatu. Appka tajný klíč odmítne a sken tajemství Teamwain při jeho nálezu selže.

- Chyby: nezachycená chyba ukáže hlášku s tlačítkem **Nahlásit chybu** (předvyplněné issue na GitHubu, appka sama nic neposílá). Nastavte `REPORT_REPO` v `src/ui/config.ts`.
- Platby: nastavte `PAYMENT_LINK` v `src/ui/config.ts` na Stripe Payment Link a objeví se tlačítko **Zaplatit** (bez serveru, bez tajného klíče).
- **Náhled změny a databáze:** náhled nikdy nedostane `SUPABASE_URL` ani `SUPABASE_PUBLISHABLE_KEY` ostré appky. Běží v ukázkovém režimu a přihlášení v něm nejde. Chcete ho v náhledu zkoušet? Založte druhý, zkušební projekt Supabase a na GitHubu v **Settings → Secrets and variables → Actions → Variables** nastavte `PREVIEW_SUPABASE_URL` a `PREVIEW_SUPABASE_PUBLISHABLE_KEY`. Volá-li appka jinou službu, pracuje náhled se skutečnými daty.
- **Přihlášení na sdílené adrese:** prohlížeč si pamatuje přihlášení každého člověka. Na adrese `<majitel>.github.io` ho můžou přečíst všechny vaše appky a každý náhled změny (`/preview/pr-7/`, kód, který ještě nikdo neschválil) a jednat za toho člověka. Než se přihlásí skuteční lidé, dejte appku na [vlastní doménu](https://github.com/teamwain/teamwain/blob/main/docs/domena.md#česky) a vypněte náhledy (`"app": { "previews": false }` v `teamwain.config.json`).
