# __APP_NAME__

Malý nástroj v Pythonu: načte řádky `název,částka` a vypíše součet za každý název. Použijte ho jako základ skriptu, bota nebo datové pomůcky. K vyzkoušení nepotřebujete žádný účet ani další balíček.

- `src/app/core/` — logika (čisté funkce, bez vstupu a výstupu); má obyčejné testy
- `src/app/main.py` — část pro příkazovou řádku (čte soubor nebo standardní vstup, vypisuje)
- `src/app/dashboard.py` — dashboard (Streamlit): ukáže `out/` z posledního běhu; logika zůstává v `core/`, barvy se berou z `design/tokens.json` přes `.streamlit/config.toml`
- `tests/` — testy: `pytest`
- `requirements.txt` — kontrolní nástroje a Streamlit s přesnými verzemi a hashi (logika sama používá jen standardní knihovnu Pythonu)
- `node scripts/check-starter.mjs` — zkontroluje projekt bez instalace (verze s hashi, logika bez vstupu a výstupu, žádné tajemství v repozitáři)

## Vyzkoušejte to

**Na svém počítači** (Python 3.12):
1. `python3 -m venv .venv`, aktivujte ho a pak `pip install --require-hashes --no-deps -r requirements.txt`
2. `ruff check .` a `pytest` (obojí musí být zelené)
3. `printf 'tea,2\ncoffee,3\ntea,1\n' | PYTHONPATH=src python3 -m app.main`

**U každého pull requestu:** `npm run check` spustí `ruff check` a `pytest` (Python 3.12, nástroje z `requirements.txt`), takže rozbitá změna neprojde.

**Na GitHubu:** GitHub → **Actions** → **App · Build** → **Run workflow**. Job spustí `ruff check` a `pytest`; nic nesestavuje a nic nenahrává.

## Jak to pustit každý den

Workflow **App · Schedule** spouští `python -m app.main --once` samo, jednou denně, a ručně (Actions → App · Schedule → Run workflow). Každý běh zapíše `out/result.txt` a `out/report.md`; GitHub složku `out/` drží 14 dní jako soubor `app-output` daného běhu.

- **Čas:** `app.schedule.cron` v `teamwain.config.json` (UTC, 5 polí, nejčastěji každých 5 minut; výchozí `23 6 * * *`). Pak spusťte `teamwain sync`. Neexistující cron se odmítne s důvodem.
- **Klíče:** GitHub → Settings → Environments → **app-schedule** → Environment secrets: `APP_API_KEY` a `APP_BOT_TOKEN` (jen klíče, které potřebujete). Skript je dostane jako proměnné prostředí, GitHub je v logu skryje a bez nich běh funguje: skript lidsky napíše, který klíč chybí. Hodnotu nikdy nepište do souboru, issue ani do `out/`.
- **Report do issue:** nastavte `app.schedule.reportIssue` na číslo jednoho issue a spusťte `teamwain sync`. Každý běh pak přidá tam JEDEN komentář: začátek `out/report.md`, zkrácený na 3000 znaků.
- **Telegram bot** funguje stejně: bota založíte přes @BotFather, jeho token uložíte jako secret `APP_BOT_TOKEN`, v `main.py` ho přečtete přes `os.environ.get("APP_BOT_TOKEN")` a zprávu pošlete, když klíč existuje. Token nepatří do repozitáře. Bot, který má odpovídat pořád, potřebuje hostitele, který běží nepřetržitě (viz níže); tenhle workflow jen spustí skript a skončí.

## Dashboard

`streamlit run src/app/dashboard.py` (po instalaci výše) otevře stránku na vašem počítači. Ukáže součty z posledního plánovaného běhu (`out/result.txt`, `out/report.md`); před prvním během ukáže váš vstupní soubor nebo ukázková data s poznámkou. Složku `out/` vytvoří běh a necommituje se, takže dashboard na hostingu ukazuje data, která má v repozitáři, dokud nezacommitujete soubor s výsledkem.

- **Barvy:** změňte je v `design/tokens.json` a spusťte `teamwain sync`; nikdy nepište barvu přímo do `dashboard.py` ani do `.streamlit/config.toml`.
- **Na internet (volitelně):** [Streamlit Community Cloud](https://streamlit.io/cloud) má bezplatný tarif (aktuální podmínky si ověřte), ale chce váš vlastní účet a první nasazení je váš krok (New app, vyberte tento repozitář, hlavní soubor `src/app/dashboard.py`). Teamwain žádný účet nezakládá a nikdy neplatí. Do repozitáře nedávejte žádný klíč ani token: nastavení aplikace ve Streamlitu má místo pro tajemství.

## Dobré vědět

- Verzi změníte v `requirements.in`, pak na svém počítači spustíte `uv pip compile requirements.in --generate-hashes --python-version 3.12 --universal -o requirements.txt` a commitnete oba soubory. Každá verze zůstává přesná.
- Hesla a klíče patří do prostředí vašeho počítače nebo služby, na které běžíte, nikdy do souboru v tomto repozitáři (`.env` git ignoruje; `.env.example` s prázdnými hodnotami commitnout smíte).
- Dashboard nebo bot potřebuje hostitele, který běží pořád (třeba Streamlit Community Cloud pro dashboard). Založení takového účtu a první nasazení jsou vaše kroky; Teamwain nikdy neplatí ani nezakládá účty za vás.
