# Šablona backendu: Supabase (sdílený seznam)

Tahle složka dává tvé appce databázi a přihlášení. Je to příklad **sdíleného seznamu**: víc lidí a každý vidí jen seznamy, ke kterým patří.

## Co v ní je

- `supabase/migrations/` – tabulky databáze (`lists`, `list_members`, `items`) a pravidla, kdo co smí vidět.
- `supabase/seed.sql` – vymyšlená ukázková data (Anna, Ben, Cara) na vyzkoušení u tebe v počítači.

## Proč jsou pravidla v databázi

Pravidla se jmenují **row level security** (RLS), česky „zabezpečení po řádcích“. Kontroluje je sama databáze při každém dotazu, takže chyba v kódu appky nemůže otevřít cizí data. Každá tabulka tady má RLS zapnuté a aspoň jedno pravidlo. Test v tomto repu selže, když přidáš tabulku bez nich. Kdo není přihlášený, nevidí nic.

## Spuštění u tebe v počítači

1. Nainstaluj Docker a [Supabase CLI](https://supabase.com/docs/guides/local-development).
2. Ve složce, která obsahuje `supabase/`, spusť `supabase start`. Vytvoří se lokální databáze s tabulkami a ukázkovými daty.
3. `supabase db reset` lokální data smaže a znovu je postaví ze souborů. Týká se to jen tvého počítače.

## Testy pravidel (RLS) proti skutečné databázi

Testy ověřují, že cizí uživatel opravdu nevidí cizí seznam (`tests/rls.sql`). Jedním příkazem:

- `node templates/backend-supabase/tests/run-rls.mjs` – spustí dočasný lokální Postgres (bez Dockeru, jen přes soubor-socket, bez síťového portu), použije migrace i seed, spustí testy a vše smaže. Potřebuje nainstalovaný Postgres (`initdb`, `pg_ctl`, `psql`).
- `supabase start` a pak `node templates/backend-supabase/tests/run-rls.mjs --url postgresql://postgres:postgres@127.0.0.1:54322/postgres` – spustí testy proti tvé lokální Supabase. Jiný počítač než tvůj příkaz odmítne; vzdálený projekt se nikdy nepoužije. Testy běží v transakci, která se vrátí zpět.
- `npm test` v tomto repu je spustí také; bez Postgresu se tyto testy přeskočí.

## Klíče: co smí do appky

- **Veřejný** klíč (`sb_publishable_…`, starší název `anon`) a adresa projektu jsou určené pro appku. Jsou bezpečné **díky** pravidlům výše.
- **Tajný** klíč (`sb_secret_…`, starší název `service_role`) obchází všechna pravidla. **Nikdy** nepatří do appky, do tohoto repa ani do chatu. Appka ho nepotřebuje.
- `.env.example` obsahuje jen veřejné hodnoty (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`). Brána secret-scan selže, když se tajný klíč (`sb_secret_…`, klíč `service_role`) nebo přístupový token (`sbp_…`) objeví v repu nebo v buildu appky (`dist/`); veřejný klíč (`anon` / `sb_publishable_…`) je v pořádku.

## Ochrana dat

Za data uživatelů odpovídá provozovatel appky (viz [docs/backend.md](https://github.com/teamwain/teamwain/blob/main/docs/backend.md)).
