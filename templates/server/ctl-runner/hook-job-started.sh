#!/usr/bin/env bash
#
# deploy/server/ctl-runner/hook-job-started.sh — ACTIONS_RUNNER_HOOK_JOB_STARTED runneru @CTL_LABEL@ .
# Runner ho pustí pod uživatelem @CTL_USER@ PŘED prvním krokem každého jobu; nenulový exit = job selže a žádný jeho krok neběží.
#
# Štítek runneru nic nehlídá: workflow z libovolné větve nebo z PR si může napsat `runs-on: [self-hosted, @CTL_LABEL@]`.
# Tenhle hook je proto allow-list (fail closed — chybějící nebo neznámá hodnota = odmítnuto):
#   • repozitář  @CTL_REPO@
#   • ref        refs/heads/@BRANCH@ (žádné GITHUB_HEAD_REF / GITHUB_BASE_REF — ty má jen pull_request*)
#   • událost    NIKDY pull_request* ; jinak jen dvojice workflow + událost z tabulky níže
#   • workflow   z GITHUB_WORKFLOW_REF (<repo>/.github/workflows/<soubor>@refs/heads/@BRANCH@)
# Jobs of a reusable workflow (workflow_call) carry GITHUB_WORKFLOW_REF and GITHUB_EVENT_NAME of the CALLER; the event `workflow_call` is never seen here.
#
# Hook je soubor root:root 755 v @CTL_PREFIX@; job ho nemůže změnit ani vypnout (proměnnou hooku nastavuje jit.sh,
# ne workflow). Kontrola nástrojů na konci: chybějící `gh` by v guardu okna/kapitána tiše vypnul dedupe záložního cronu.
set -euo pipefail

REPO_ALLOWED="@CTL_REPO@"
REF_ALLOWED="refs/heads/@BRANCH@"

repo="${GITHUB_REPOSITORY:-}"
ref="${GITHUB_REF:-}"
event="${GITHUB_EVENT_NAME:-}"
wref="${GITHUB_WORKFLOW_REF:-}"

deny() {
  echo "::error::@CTL_LABEL@: job odmítnut — $1 (repo=$repo ref=$ref event=$event workflow_ref=$wref)"
  exit 1
}

[ "$repo" = "$REPO_ALLOWED" ] || deny "cizí repozitář"
[ "$ref" = "$REF_ALLOWED" ] || deny "ref není $REF_ALLOWED"
[ -z "${GITHUB_HEAD_REF:-}" ] && [ -z "${GITHUB_BASE_REF:-}" ] || deny "běh z pull request (HEAD_REF/BASE_REF)"
case "$event" in
  pull_request*) deny "pull_request* na @CTL_LABEL@ nikdy" ;;
esac

prefix="$REPO_ALLOWED/.github/workflows/"
suffix="@$REF_ALLOWED"
case "$wref" in
  "$prefix"*"$suffix") ;;
  *) deny "workflow_ref není z $REPO_ALLOWED@$REF_ALLOWED" ;;
esac
wf="${wref#"$prefix"}"
wf="${wf%"$suffix"}"
case "$wf" in
  */* | "" ) deny "neplatný soubor workflow" ;;
esac

# Allow-list: workflow file + event. The lines are rendered from the project (`teamwain init` / `sync`, core/runners/ctl-allow.mjs):
# control jobs only, no PR code, no data of an event payload. A line is added by `servers.ctlRunner.extraAllow` (data of the project), never by a workflow.
case "$wf:$event" in
@CTL_ALLOW@
  *) deny "dvojice workflow/událost není v allow-listu" ;;
esac

for tool in node gh git; do
  command -v "$tool" >/dev/null 2>&1 || deny "na runneru chybí nástroj '$tool' (PATH v jednotce @UNIT_PREFIX@-ctl-runner.service)"
done

echo "@CTL_LABEL@: povoleno ($wf, $event, $ref)"
