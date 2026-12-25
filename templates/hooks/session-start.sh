#!/bin/bash
set -euo pipefail

# Runs only in the remote (Claude Code on the web) environment.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$PWD}"
cd "$PROJECT_DIR"

# The pinned teamwain checkout the routines run their scripts from ({{teamwainDir}}). A cloud session starts without it: fetch exactly the pin of
# the project (the ref of .teamwain/manifest.json, the repository of the installed workflow calls). Never from the PR / working copy. No dependencies to install.
TEAMWAIN_DIR="{{teamwainDir}}"
if [ ! -f "$TEAMWAIN_DIR/bin/teamwain.mjs" ]; then
  TEAMWAIN_REF="$(node -e 'try{process.stdout.write(String(JSON.parse(require("fs").readFileSync(".teamwain/manifest.json","utf8")).ref||""))}catch{}' || true)"
  TEAMWAIN_SLUG="$(sed -nE 's#.*uses: *([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/(\.github/workflows/teamwain-|actions/)[^@ ]*@.*#\1#p' .github/workflows/*.yml 2>/dev/null | head -n 1 || true)"
  if [ -n "$TEAMWAIN_REF" ] && [ -n "$TEAMWAIN_SLUG" ] && mkdir -p "$TEAMWAIN_DIR" && git -C "$TEAMWAIN_DIR" init -q \
     && git -C "$TEAMWAIN_DIR" fetch -q --depth 1 "${TEAMWAIN_GIT_BASE:-https://github.com}/$TEAMWAIN_SLUG" "$TEAMWAIN_REF" \
     && git -C "$TEAMWAIN_DIR" checkout -q FETCH_HEAD; then
    echo "teamwain $TEAMWAIN_REF from $TEAMWAIN_SLUG is in $TEAMWAIN_DIR."
  else
    # The session goes on (the project itself still works); a routine would stop at the missing path, so say it loudly.
    echo "WARNING: teamwain (${TEAMWAIN_SLUG:-no teamwain repository in .github/workflows} @ ${TEAMWAIN_REF:-no ref in .teamwain/manifest.json}) could not be fetched into $TEAMWAIN_DIR; routines will fail." >&2
  fi
fi

echo "Installing dependencies for {{repo}}..."

# Lockfile is binding (the install command must not write it, no lifecycle scripts).
{{commands.install}}

# Build once so the first check of the session does not pay for it.
{{commands.build}}

echo "Dependencies installed and project built."
