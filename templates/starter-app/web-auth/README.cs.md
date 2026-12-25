# __APP_NAME__

Malá webová appka (PWA) s **přihlášením odkazem z e-mailu** a **seznamy sdílenými mezi lidmi**, nad databází Supabase. Otevřeš ji z odkazu a přidáš na plochu.

- Bez připojení k databázi appka běží v **ukázkovém režimu** (hláška a seznam jen v zařízení); build kvůli tomu nikdy nespadne.
- `src/core/` — logika (bez prohlížeče, frameworku a sítě); má vlastní testy: `npm test`
- `src/ui/` — co vidíš (Preact); `src/ui/backend.ts` je jediné místo, kde vzniká připojení
- `backend/` — databáze: tabulky, pravidla, kdo co vidí (row level security), ukázková data, testy pravidel. Viz `backend/README.cs.md`
- `npm run dev` ji vyzkouší, `npm run build` ji postaví, `npm run check:manifest` zkontroluje instalaci appky

## Připojení k tvé databázi (jednou)

1. Vytvoř databázi. Tabulky do ní přidá **jen** GitHub (SQL editor v Supabase nepoužívej: nezapíše, co proběhlo, a další běh pak spadne).
   1. Na supabase.com založ zdarma projekt. Zvol heslo k databázi a ulož si ho.
   2. Na GitHubu v repozitáři otevři **Settings → Environments → New environment** a pojmenuj ho `supabase-production`.
   3. V něm zapni **Required reviewers**, přidej sebe a ulož.
   4. Tamtéž přes **Add environment secret** přidej `SUPABASE_ACCESS_TOKEN`: token vytvoříš v Supabase na stránce **Access Tokens** ve svém účtu (supabase.com/dashboard/account/tokens).
   5. Stejně přidej `SUPABASE_DB_PASSWORD`: to je heslo z bodu 1.
   6. V **Settings → Secrets and variables → Actions → Variables** přidej `SUPABASE_PROJECT_REF`: 20 znaků z adresy projektu (`https://<těch 20 znaků>.supabase.co`).
   7. Otevři **Actions → Backend · Migrate → Run workflow**.
   8. Běh počká na schválení: otevři ho, klikni na **Review deployments**, zaškrtni `supabase-production` a potvrď **Approve and deploy**.
   - **Soukromý repozitář:** schvalování běhu tu GitHub nabízí jen v tarifu Enterprise, takže na Pro a Team běh nepočká a tabulky změní hned. Na tarifu zdarma nejde uložit ani tajemství do prostředí; tam požádej někoho z IT o `npx supabase@3.6.0 db push --workdir backend --remote="<adresa Session pooler>"`.
2. V Supabase otevři **Authentication → URL configuration** a přidej adresu své appky mezi povolené adresy pro přesměrování (odkaz v e-mailu vede zpátky tam).
3. Zkopíruj `.env.example` do `.env` a vyplň `VITE_SUPABASE_URL` a `VITE_SUPABASE_PUBLISHABLE_KEY` (**publishable** klíč; Project settings → API keys).
4. `npm run dev`.

## Zálohy: na tarifu zdarma se data nezálohují

Supabase na tarifu zdarma databázi nezálohuje a Teamwain zatím také ne (placené tarify Supabase zálohují denně). Co smažeš nebo co se ztratí, nejde vrátit.

Po každé důležité změně si udělej kopii ručně: v Supabase otevři **Table Editor**, u tabulek `lists`, `list_members`, `list_invites` a `items` zvol export do CSV (název tlačítka se může lišit) a soubory ulož **mimo tento repozitář** (jsou v nich údaje lidí). Kopie neobsahuje uživatelské účty ani pravidla a obnovu z ní nemáme vyzkoušenou.

## Klíče

Do appky patří jen adresa projektu a **veřejný** klíč. Tajný klíč (`sb_secret_…`, starší název `service_role`) a přístupové tokeny (`sbp_…`) obcházejí všechna pravidla: nikdy je nedávej do appky, `.env`, tohoto repa ani do chatu. Appka tajný klíč odmítne a sken tajemství Teamwain při jeho nálezu selže.

- Chyby: nezachycená chyba ukáže hlášku s tlačítkem **Nahlásit chybu** (předvyplněné issue na GitHubu, appka sama nic neposílá). Nastav `REPORT_REPO` v `src/ui/config.ts`.
- Platby: nastav `PAYMENT_LINK` v `src/ui/config.ts` na Stripe Payment Link a objeví se tlačítko **Zaplatit** (bez serveru, bez tajného klíče).
- **Přihlášení na sdílené adrese:** prohlížeč si pamatuje přihlášení každého člověka. Na adrese `<majitel>.github.io` ho můžou přečíst všechny tvoje appky a každý náhled změny (`/preview/pr-7/`, kód, který ještě nikdo neschválil) a jednat za toho člověka. Než se přihlásí skuteční lidé, dej appku na [vlastní doménu](https://github.com/teamwain/teamwain/blob/main/docs/domena.md#česky) a vypni náhledy (`"app": { "previews": false }` v `teamwain.config.json`).
