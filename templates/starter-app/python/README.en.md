# __APP_NAME__

A small tool written in Python: it reads lines `name,amount` and prints the total per name. Use it as the base for a script, a bot or a data helper. No account and no extra package is needed to try it.

- `src/app/core/` — the logic (pure functions, no input or output); it has plain tests
- `src/app/main.py` — the command line part (reads a file or standard input, prints)
- `src/app/dashboard.py` — the dashboard (Streamlit): shows `out/` of the last run; the logic stays in `core/`, the colours come from `design/tokens.json` through `.streamlit/config.toml`
- `tests/` — the tests: `pytest`
- `requirements.txt` — the checking tools and Streamlit with exact versions and hashes (the logic itself uses only the Python standard library)
- `node scripts/check-starter.mjs` — checks the project without installing anything (pinned versions with hashes, logic free of input and output, no secret in the repository)

## Try it

**On your computer** (Python 3.12):
1. `python3 -m venv .venv` and activate it, then `pip install --require-hashes --no-deps -r requirements.txt`
2. `ruff check .` and `pytest` (both must be green)
3. `printf 'tea,2\ncoffee,3\ntea,1\n' | PYTHONPATH=src python3 -m app.main`

**On every pull request:** `npm run check` runs `ruff check` and `pytest` (Python 3.12, the tools of `requirements.txt`), so a broken change does not pass.

**On GitHub:** GitHub → **Actions** → **App · Build** → **Run workflow**. The job runs `ruff check` and `pytest`; it builds nothing and uploads nothing.

## Run it every day

The workflow **App · Schedule** runs `python -m app.main --once` by itself, once a day, and by hand (Actions → App · Schedule → Run workflow). Each run writes `out/result.txt` and `out/report.md`; GitHub keeps the folder `out/` for 14 days as the file `app-output` of the run.

- **Time:** `app.schedule.cron` in `teamwain.config.json` (UTC, 5 fields, at most every 5 minutes; default `23 6 * * *`). Then run `teamwain sync`. A cron that does not exist is refused with the reason.
- **Keys:** GitHub → Settings → Environments → **app-schedule** → Environment secrets: `APP_API_KEY` and `APP_BOT_TOKEN` (use only the ones you need). The script gets them as environment variables, GitHub hides them in the log, and without them the run still works: the script writes in plain words which key is missing. Never write a value into a file, an issue or `out/`.
- **Report in an issue:** set `app.schedule.reportIssue` to the number of one issue and run `teamwain sync`. Every run then adds ONE comment there: the start of `out/report.md`, cut at 3000 characters.
- **A Telegram bot** follows the same pattern: create the bot with @BotFather, store its token as the secret `APP_BOT_TOKEN`, read it with `os.environ.get("APP_BOT_TOKEN")` in `main.py` and send the message when the key exists. The token never goes into the repository. A bot that must answer all the time needs a host that keeps running (see below); this workflow only runs a script and ends.

## Dashboard

`streamlit run src/app/dashboard.py` (after the install above) opens the page on your computer. It shows the totals of the last scheduled run (`out/result.txt`, `out/report.md`); before the first run it shows your input file or the sample, with a note. `out/` is created by a run and is not committed, so a hosted dashboard shows the data it has in the repository until you commit a result file.

- **Colours:** change them in `design/tokens.json`, then run `teamwain sync`; never type a colour into `dashboard.py` or `.streamlit/config.toml`.
- **Show it on the internet (optional):** [Streamlit Community Cloud](https://streamlit.io/cloud) has a free plan (check its current terms), but it needs your own account and the first deployment is your step (New app, pick this repository, main file `src/app/dashboard.py`). The factory opens no account and never pays. Put no key or token into the repository: the app settings of Streamlit have a place for secrets.

## Good to know

- Change a version in `requirements.in`, then run `uv pip compile requirements.in --generate-hashes --python-version 3.12 --universal -o requirements.txt` on your computer and commit both files. Keep every version exact.
- Passwords and keys belong in the environment of your computer or of the service you run on, never in a file of this repository (`.env` is ignored by git; `.env.example` may be committed with empty values).
- A dashboard or a bot needs a host that keeps running (for example Streamlit Community Cloud for a dashboard). Opening such an account and the first deployment are your steps; the factory never pays or opens accounts for you.
