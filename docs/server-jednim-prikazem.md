# Server jedním příkazem — jednoduchý CI runner (T69c)

Jen **CI bez tajemství** na vlastním serveru. Brány PR a řídicí joby patří na plný pool (`docs/servery.md`). Podrobnosti: `teamwain server`.

1. **Vygeneruj skript** (SHA-256 balíčku vezmi z poznámek k vydání `actions/runner`, řádky `linux-x64` a `linux-arm64`):
   `teamwain server script --repo owner/name --runner-sha256-x64 <hash> --runner-sha256-arm64 <hash> --out install-runner.sh`
2. **Zkopíruj** ho na server (`scp`).
3. **Spusť** `sudo bash install-runner.sh --dry-run`, potom `sudo bash install-runner.sh`.

Registrační token (*Settings → Actions → Runners → New runner*, platí 1 h) skript vyžádá skrytě; nikdy ho nedávej jako argument. Do `config.sh` jde jen proměnnou prostředí `ACTIONS_RUNNER_INPUT_TOKEN`, ne argumentem. Balíček se ověří `sha256sum -c`. Nakonec nastav proměnnou repa `CI_RUNS_ON=["self-hosted","<štítek>"]`.

Zpět: `sudo bash install-runner.sh --uninstall` (potřebuje nový token) a smaž `CI_RUNS_ON`. Opakovaná instalace vyžaduje nejdřív `--uninstall`.
