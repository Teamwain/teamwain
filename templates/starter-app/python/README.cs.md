# __APP_NAME__

Malý nástroj v Pythonu: načte řádky `název,částka` a vypíše součet za každý název. Použij ho jako základ skriptu, bota nebo datové pomůcky. K vyzkoušení nepotřebuješ žádný účet ani další balíček.

- `src/app/core/` — logika (čisté funkce, bez vstupu a výstupu); má obyčejné testy
- `src/app/main.py` — část pro příkazovou řádku (čte soubor nebo standardní vstup, vypisuje)
- `src/app/dashboard.py` — dashboard (Streamlit): ukáže `out/` z posledního běhu; logika zůstává v `core/`, barvy se berou z `design/tokens.json` přes `.streamlit/config.toml`
- `tests/` — testy: `pytest`
- `requirements.txt` — kontrolní nástroje a Streamlit s přesnými verzemi a hashi (logika sama používá jen standardní knihovnu Pythonu)
- `node scripts/check-starter.mjs` — zkontroluje projekt bez instalace (verze s hashi, logika bez vstupu a výstupu, žádné tajemství v repozitáři)

## Vyzkoušej to

**Na svém počítači** (Python 3.12):
1. `python3 -m venv .venv`, aktivuj ho a pak `pip install --require-hashes --no-deps -r requirements.txt`
2. `ruff check .` a `pytest` (obojí musí být zelené)
3. `printf 'tea,2\ncoffee,3\ntea,1\n' | PYTHONPATH=src python3 -m app.main`

**U každého pull requestu:** `npm run check` spustí `ruff check` a `pytest` (Python 3.12, nástroje z `requirements.txt`), takže rozbitá změna neprojde.

**Na GitHubu:** GitHub → **Actions** → **App · Build** → **Run workflow**. Job spustí `ruff check` a `pytest`; nic nesestavuje a nic nenahrává.

## Jak to pustit každý den

Workflow **App · Schedule** spouští `python -m app.main --once` samo, jednou denně, a ručně (Actions → App · Schedule → Run workflow). Každý běh zapíše `out/result.txt` a `out/report.md`; GitHub složku `out/` drží 14 dní jako soubor `app-output` daného běhu.

- **Čas:** `app.schedule.cron` v `teamwain.config.json` (UTC, 5 polí, nejčastěji každých 5 minut; výchozí `23 6 * * *`). Pak spusť `teamwain sync`. Neexistující cron se odmítne s důvodem.
- **Klíče:** GitHub → Settings → Environments → **app-schedule** → Environment secrets: `APP_API_KEY` a `APP_BOT_TOKEN` (jen ty, které potřebuješ). Skript je dostane jako proměnné prostředí, GitHub je v logu skryje a bez nich běh funguje: skript lidsky napíše, který klíč chybí. Hodnotu nikdy nepiš do souboru, issue ani do `out/`.
- **Report do issue:** nastav `app.schedule.reportIssue` na číslo jednoho issue a spusť `teamwain sync`. Každý běh pak přidá tam JEDEN komentář: začátek `out/report.md`, zkrácený na 3000 znaků.
- **Telegram bot** funguje stejně: bota založíš přes @BotFather, jeho token uložíš jako secret `APP_BOT_TOKEN`, v `main.py` ho přečteš přes `os.environ.get("APP_BOT_TOKEN")` a zprávu pošleš, když klíč existuje. Token nepatří do repozitáře. Bot, který má odpovídat pořád, potřebuje hostitele, který běží nepřetržitě (viz níže); tenhle workflow jen spustí skript a skončí.

## Dashboard

`streamlit run src/app/dashboard.py` (po instalaci výše) otevře stránku na tvém počítači. Ukáže součty z posledního plánovaného běhu (`out/result.txt`, `out/report.md`); před prvním během ukáže tvůj vstupní soubor nebo ukázková data s poznámkou. Složku `out/` vytvoří běh a necommituje se, takže dashboard na hostingu ukazuje data, která má v repozitáři, dokud nezacommituješ soubor s výsledkem.

- **Barvy:** změň je v `design/tokens.json` a spusť `teamwain sync`; nikdy nepiš barvu přímo do `dashboard.py` ani do `.streamlit/config.toml`.
- **Na internet (volitelně):** [Streamlit Community Cloud](https://streamlit.io/cloud) má bezplatný tarif (aktuální podmínky si ověř), ale chce tvůj vlastní účet a první nasazení je tvůj krok (New app, vyber tento repozitář, hlavní soubor `src/app/dashboard.py`). Teamwain žádný účet nezakládá a nikdy neplatí. Do repozitáře nedávej žádný klíč ani token: nastavení aplikace ve Streamlitu má místo pro tajemství.

## Dobré vědět

- Verzi změníš v `requirements.in`, pak na svém počítači spustíš `uv pip compile requirements.in --generate-hashes --python-version 3.12 --universal -o requirements.txt` a commitneš oba soubory. Každá verze zůstává přesná.
- Hesla a klíče patří do prostředí tvého počítače nebo služby, na které běžíš, nikdy do souboru v tomto repozitáři (`.env` git ignoruje; `.env.example` s prázdnými hodnotami commitnout smíš).
- Dashboard nebo bot potřebuje hostitele, který běží pořád (třeba Streamlit Community Cloud pro dashboard). Založení takového účtu a první nasazení jsou tvoje kroky; Teamwain nikdy neplatí ani nezakládá účty za tebe.
