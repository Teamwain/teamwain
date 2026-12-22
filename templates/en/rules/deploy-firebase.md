---
paths: {{rulePaths.deployFirebase}}
---
<!-- Translated from templates/cs/rules/deploy-firebase.md @ 5130c4902dffe6e8bf4cb9436ad1ede4e39c3add -->
# Deploying functions (the deploy-firebase adapter)
- A targeted deploy of one function still goes through discovery of ALL exports → without `FUNCTIONS_DISCOVERY_TIMEOUT` it fails; the default 120 s is not enough for a heavy module graph (configuration: `adapterOptions.deploy-firebase.discoveryTimeout`, now {{firebase.discoveryTimeout}}). Measure with a `require` profile, do not guess. A deploy never deletes anything: a removed function disappears only with `firebase functions:delete <fn> --region {{firebase.region}}`.
- `firebase functions:list` does not show the deploy date → `gcloud functions describe <fn> --region {{firebase.region}} --project {{firebase.projectId}} --format="value(updateTime)"`; without `--format` (and with `functions:list --json`) the values of env variables are printed.
- `firebase functions:log --lines N` ignores N and may not return the newest entries (always 15 records) · read logs with `gcloud logging read '<filter>' --project {{firebase.projectId}} --freshness=30m --limit 2000` and counter-test the filter on a string that IS in the log.
- Zero calls in the log prove a function dead only if the subsystem was running: first the switches and their date, a query with `httpRequest.requestMethod!=""`, and a counter-test of the filter on a function with a known zero AND known activity.
- The deploy scope is measured right BEFORE the deploy, not when planning: a diff against the DEPLOYED state does not announce itself and `git status` is clean.
