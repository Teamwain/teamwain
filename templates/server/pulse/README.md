# Pulse probe of the automatons - the dead man in shadow (@UNIT_PREFIX@-pulse-probe)

Template rendered by `teamwain init` / `sync` from `servers.pulse` into `deploy/server/pulse/`. Port of HLIDAC-TOKU-2A (#1542).

Every 10 minutes `core/ops/pulse-probe.mjs` finds out whether the automatons of the factory live (the Dispatcher tick, the bot, the snapshot update, the hourly captain and the captain on event,
the deploy window, the control runner, Routines, the tap flow, the state issue), writes the pulses into `@STATE_DIR_PULSE@/events.jsonl` (rotation `servers.pulse.retentionDays`) and the state into
`@STATE_DIR_PULSE@/report.json` + one line into the journal. The rhythms are one source: `core/ops/pulse-rhythms.mjs`.

**Shadow:** it sends no message, starts nothing, has no `OnFailure`. It only reads: GitHub GET (cap `servers.pulse.maxApiCalls` per run), `systemctl show` (foreign units are not changed), the ledger of the Dispatcher.
Token = the read token of the Dispatcher (`servers.pulse.githubTokenFile`; a missing one = no token, a public repository). The code comes with the Dispatcher snapshot (@PREFIX@; the update unit reinstalls it).
The two units are installed **by hand once** (a server session).

## Install (root, once)

```bash
SRC=<project repo>/deploy/server/pulse     # the directory owned by root (the same source as the Dispatcher snapshot)
NODE=$(command -v node)
for u in @UNIT_PREFIX@-pulse-probe.service @UNIT_PREFIX@-pulse-probe.timer; do
  sed -e "s|@NODE@|$NODE|g" "$SRC/$u" > "/etc/systemd/system/$u"
  chmod 644 "/etc/systemd/system/$u"
done
systemctl daemon-reload
systemctl start @UNIT_PREFIX@-pulse-probe.service && journalctl -u @UNIT_PREFIX@-pulse-probe.service -n 5 --no-pager   # the line "pulse: Pulse (shadow): ..."
systemctl enable --now @UNIT_PREFIX@-pulse-probe.timer
```

Check: `sudo -u @USER@ jq '.line, .count, .apiCalls, .chyby' @STATE_DIR_PULSE@/report.json`; after 24 h `report.json` holds all the automatons of the table (compare with the reality of the day: slots of the captain, taps).
`heartbeat` and `nocni-smena` stay `neznamy` (nothing here feeds them). The names of the journal fields (`automat`, `vysledek`, `ok|pozde|mrtvy|neznamy`) are the upstream format.

## Return

```bash
systemctl disable --now @UNIT_PREFIX@-pulse-probe.timer
rm /etc/systemd/system/@UNIT_PREFIX@-pulse-probe.{service,timer} && systemctl daemon-reload
rm -rf @STATE_DIR_PULSE@      # optional: the log and the report
```

Without uninstalling, `servers.pulse.enabled: false` is enough (the probe exits without work after the next snapshot update).
