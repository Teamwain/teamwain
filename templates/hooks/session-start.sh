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
TEAMWAIN_REF="$(node -e 'try{process.stdout.write(String(JSON.parse(require("fs").readFileSync(".teamwain/manifest.json","utf8")).ref||""))}catch{}' || true)"
TEAMWAIN_SLUG="$(sed -nE 's#.*uses: *([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/(\.github/workflows/teamwain-|actions/)[^@ ]*@.*#\1#p' .github/workflows/*.yml 2>/dev/null | head -n 1 || true)"
# Always a fresh copy: the cloud may bring the folder over from an earlier session (seen live, T176), so after an update of the project the old version would run for ever.
# A folder that is no repository of its own was put there by somebody else and stays. No download = the same version from before is good enough, another one is not.
if [ -d "$TEAMWAIN_DIR/.git" ] || [ ! -f "$TEAMWAIN_DIR/bin/teamwain.mjs" ]; then
  TEAMWAIN_PIN="$TEAMWAIN_SLUG@$TEAMWAIN_REF" TEAMWAIN_NEW="$TEAMWAIN_DIR.new"
  rm -rf "$TEAMWAIN_NEW"
  if [ -n "$TEAMWAIN_REF" ] && [ -n "$TEAMWAIN_SLUG" ] && mkdir -p "$TEAMWAIN_NEW" && git -C "$TEAMWAIN_NEW" init -q \
     && git -C "$TEAMWAIN_NEW" fetch -q --depth 1 "${TEAMWAIN_GIT_BASE:-https://github.com}/$TEAMWAIN_SLUG" "$TEAMWAIN_REF" \
     && git -C "$TEAMWAIN_NEW" checkout -q FETCH_HEAD && printf '%s' "$TEAMWAIN_PIN" > "$TEAMWAIN_NEW/.git/teamwain-pin"; then
    rm -rf "$TEAMWAIN_DIR"
    mv "$TEAMWAIN_NEW" "$TEAMWAIN_DIR"
    echo "teamwain $TEAMWAIN_REF from $TEAMWAIN_SLUG is in $TEAMWAIN_DIR."
  elif [ -f "$TEAMWAIN_DIR/bin/teamwain.mjs" ] && [ "$(cat "$TEAMWAIN_DIR/.git/teamwain-pin" 2>/dev/null || true)" = "$TEAMWAIN_PIN" ]; then
    rm -rf "$TEAMWAIN_NEW"
    echo "teamwain $TEAMWAIN_REF could not be fetched again, the copy from before is the same version."
  else
    # The session goes on (the project itself still works); a routine would stop at the missing path, so say it loudly.
    rm -rf "$TEAMWAIN_DIR" "$TEAMWAIN_NEW"
    echo "WARNING: teamwain (${TEAMWAIN_SLUG:-no teamwain repository in .github/workflows} @ ${TEAMWAIN_REF:-no ref in .teamwain/manifest.json}) could not be fetched into $TEAMWAIN_DIR; routines will fail." >&2
  fi
fi

echo "Installing dependencies for {{repo}}..."

# Lockfile is binding (the install command must not write it, no lifecycle scripts).
{{commands.install}}

# Build once so the first check of the session does not pay for it.
{{commands.build}}

echo "Dependencies installed and project built."
