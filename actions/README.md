# actions/ — složené akce (composite actions) Teamwain

Volají se z workflowů jako `teamwain/teamwain/actions/<jméno>@<ref>`. Všechny třetí strany jsou připnuté na plné SHA. Podrobnosti k vlaku a bráně: `docs/workflows.md`.

| Akce | K čemu |
|---|---|
| `setup` | Node 22 pro skripty Teamwain. |
| `run-task` | Spustí jednu úlohu ze seznamu `scripts/workflows/run-task.mjs`. |
| `gate-run` | Brána kapitána: důvěryhodná kopie skriptů a dat + `local-checks`. |
| `trusted-classify` | Třída PR (`docs` / `code`) podle pravidel výchozí větve. |
| `deploy-steps`, `deploy-record` | Kroky nasazení a jejich záznam. |
| `setup-ci` | **Instalace bez terminálu** (T10a, #251): viz níže. |

## `setup-ci` — instalace z formuláře issue

Spustí `teamwain setup --ci --from-issue N` uvnitř GitHub Actions. Odpovědi čte z **issue vytvořeného z formuláře** (`core/setup/issue-form.mjs`: `issueFormYaml(lang)` formulář generuje z otázek průvodce, `parseIssueForm(body)` ho čte), výsledek zapíše jako komentář do toho issue a issue zavře, když nic neselhalo.

```yaml
permissions:
  contents: write        # soubory Teamwain (commit do výchozí větve, jen dokud na ní není ruleset)
  issues: write          # štítky, komentář, zavření formulářového issue, checklist
  pull-requests: write   # draft PR, když ruleset už existuje
jobs:
  setup:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<sha>
      - id: setup
        uses: teamwain/teamwain/actions/setup-ci@<ref>
        with:
          issue-number: ${{ github.event.issue.number }}
          # github-token: výchozí je ${{ github.token }}
```

| | |
|---|---|
| Vstupy | `issue-number` (povinný), `github-token` (výchozí `${{ github.token }}`) |
| Výstup | `summary` (markdown, stejný text jako komentář) |
| Kód | běží z checkoutu této akce (`$GITHUB_ACTION_PATH/../..`), žádný checkout cizího repa, nic se neinstaluje |
| Konec | kód 0 = hotovo; 2 = špatný formulář / právo (nic se nezměnilo); 3 = krok selhal (zbytek doběhl) |

Pevná pravidla (hlídají je testy `core/setup/__tests__/ci.test.mjs`):

- **Nikdy nezapisuje do `.github/workflows/`** (token workflow to neumí, šablona repa je už obsahuje). `init` běží v kopii bez workflowů, přenesou se jen ostatní soubory; pokus o zápis workflow = chyba s vysvětlením.
- **Tajemství se nečtou ani nezapisují** (ani seznam jmen). V checklistu jsou jen kroky „vlož token“ s URL.
- Co `GITHUB_TOKEN` nesmí (environmenty, ruleset, Settings → Actions) je krok `ručně` s URL, nikdy chyba.
- Soubory jdou přímo do výchozí větve **jen když na ní ještě není ruleset ani ochrana větve** (nečitelný stav = PR); jinak do draft PR. Zamítnutý push = PR.
- Spustit instalaci smí jen autor issue s `author_association` OWNER / MEMBER / COLLABORATOR. V účtu firmy rozhoduje skutečné právo zápisu (GitHub členství skrývá) a ten, kdo instaluje, je první v `trust.actors`.
