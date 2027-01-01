#!/bin/bash
set -euo pipefail

# Runs only in the remote (Claude Code on the web) environment.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  if [ "${TEAMWAIN_ONLY:-}" = "1" ]; then echo "teamwain ready: not a cloud session, the scripts stay as they are."; fi # never a clone of a person
  exit 0
fi

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$PWD}"
cd "$PROJECT_DIR"

# The pinned teamwain checkout the routines run their scripts from ({{teamwainDir}}): exactly the pin of the project (the ref of .teamwain/manifest.json, the repository of the installed
# workflow calls), read from the default branch. Never from the PR / working copy: this runs again when a session goes on, and by then a role may have checked out the branch of a change. No dependencies to install.
TEAMWAIN_DIR="{{teamwainDir}}"
TEAMWAIN_BASE="origin/{{defaultBranch}}"
# The cloud may start from an old copy of the project too (seen live, T216): what the default branch says is asked for again every time; no connection = the copy at hand decides.
git fetch -q origin "+refs/heads/{{defaultBranch}}:refs/remotes/$TEAMWAIN_BASE" 2>/dev/null || true
TEAMWAIN_REF="$(git show "$TEAMWAIN_BASE:./.teamwain/manifest.json" 2>/dev/null | node -e 'try{process.stdout.write(String(JSON.parse(require("fs").readFileSync(0,"utf8")).ref||""))}catch{}' || true)"
TEAMWAIN_SLUG="$(git grep -hE 'uses: ' "$TEAMWAIN_BASE" -- '.github/workflows/*.yml' 2>/dev/null | sed -nE 's#.*uses: *([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/(\.github/workflows/teamwain-|actions/)[^@ ]*@.*#\1#p' | head -n 1 || true)"
TEAMWAIN_PIN="$TEAMWAIN_SLUG@$TEAMWAIN_REF"
teamwain_pin() { cat "$TEAMWAIN_DIR/.git/teamwain-pin" 2>/dev/null || true; }
# Always a fresh copy: the cloud may bring the folder over from an earlier session (seen live, T176), so after an update of the project the old version would run for ever. Only a folder made here
# (a repository of its own) is replaced. No download = the same version from before is good enough, another one is not; a pin that is not known says nothing about the folder, so it stays.
if [ -n "$TEAMWAIN_REF" ] && [ -n "$TEAMWAIN_SLUG" ] && { [ ! -e "$TEAMWAIN_DIR" ] || [ -d "$TEAMWAIN_DIR/.git" ]; } \
   && mkdir -p "$(dirname "$TEAMWAIN_DIR")" && TEAMWAIN_NEW="$(mktemp -d "$TEAMWAIN_DIR.XXXXXX")"; then
  if git -C "$TEAMWAIN_NEW" init -q && git -C "$TEAMWAIN_NEW" fetch -q --depth 1 "${TEAMWAIN_GIT_BASE:-https://github.com}/$TEAMWAIN_SLUG" "$TEAMWAIN_REF" \
     && git -C "$TEAMWAIN_NEW" checkout -q FETCH_HEAD && printf '%s' "$TEAMWAIN_PIN" > "$TEAMWAIN_NEW/.git/teamwain-pin"; then
    rm -rf "$TEAMWAIN_DIR" || true
    if mv -T "$TEAMWAIN_NEW" "$TEAMWAIN_DIR" 2>/dev/null; then echo "teamwain $TEAMWAIN_REF from $TEAMWAIN_SLUG is in $TEAMWAIN_DIR."; fi # a second start at the same moment may have been faster
  elif [ "$(teamwain_pin)" = "$TEAMWAIN_PIN" ]; then
    echo "teamwain $TEAMWAIN_REF could not be fetched again, the copy from before is the same version."
  else
    rm -rf "$TEAMWAIN_DIR" || true
  fi
  rm -rf "$TEAMWAIN_NEW" || true
fi
if [ ! -f "$TEAMWAIN_DIR/bin/teamwain.mjs" ] || { [ -n "$TEAMWAIN_REF" ] && [ -n "$TEAMWAIN_SLUG" ] && [ -d "$TEAMWAIN_DIR/.git" ] && [ "$(teamwain_pin)" != "$TEAMWAIN_PIN" ]; }; then
  # Missing, or another version that could not be replaced. The session goes on (the project itself still works); a routine would stop or work by old rules, so say it loudly.
  echo "WARNING: teamwain (${TEAMWAIN_SLUG:-no teamwain repository in .github/workflows} @ ${TEAMWAIN_REF:-no ref in .teamwain/manifest.json} of $TEAMWAIN_BASE) could not be fetched into $TEAMWAIN_DIR; routines will fail." >&2
  if [ "${TEAMWAIN_ONLY:-}" = "1" ]; then exit 1; fi
fi
# The hourly task runs this file from the default branch once more (hodinova.md STEP 1): in an old copy of the project the hook that ran at the start is old as well. It wants the scripts only, and goes on only after the word "ready".
if [ "${TEAMWAIN_ONLY:-}" = "1" ]; then [ -n "$TEAMWAIN_REF" ] && [ -n "$TEAMWAIN_SLUG" ] && [ "$(teamwain_pin)" = "$TEAMWAIN_PIN" ] || exit 1; echo "teamwain ready: $TEAMWAIN_REF"; exit 0; fi

echo "Installing dependencies for {{repo}}..."

# Lockfile is binding (the install command must not write it, no lifecycle scripts).
{{commands.install}}

# Build once so the first check of the session does not pay for it.
{{commands.build}}

echo "Dependencies installed and project built."
