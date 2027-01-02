#!/usr/bin/env bash
# teamwain 0.15.0: the tag, `main` and the Release at once. Run in a Codespace of the branch release-0.15.0 by an owner of the organization. Anything unexpected stops it.
set -euo pipefail
SNAP=99e1ca2e71e9fc70fa9b6d714e642ddcce75687f OLD=e5c5b60326a2f3e1c9cb602b0f1043797fa73218 TAG=v0.15.0
git fetch -q origin release-0.15.0 release-0.15.0-files
[ "$(git rev-parse origin/release-0.15.0)" = "$SNAP" ] || { echo "STOP: větev release-0.15.0 je jiná, než má být."; exit 1; }
DIR=$(mktemp -d); git show origin/release-0.15.0-files:notes.md > "$DIR/notes.md"; git show origin/release-0.15.0-files:teamwain-v0.15.0.cdx.json > "$DIR/teamwain-v0.15.0.cdx.json"
if ! git ls-remote --exit-code -q origin "refs/tags/$TAG" > /dev/null; then
  git tag -d "$TAG" > /dev/null 2>&1 || true
  git -c user.name=teamwain -c user.email=teamwain@users.noreply.github.com tag -a "$TAG" -m "teamwain 0.15.0" "$SNAP"
  git push --atomic --force-with-lease=main:"$OLD" origin "$SNAP:refs/heads/main" "refs/tags/$TAG" || { echo; echo "STOP: GitHub nahrání odmítl. Nejspíš je zamčený main: Settings, Rules, Rulesets, na chvíli vypnout, pustit znovu a hned zase zapnout."; exit 1; }
fi
gh release view "$TAG" --repo teamwain/teamwain > /dev/null 2>&1 || gh release create "$TAG" --repo teamwain/teamwain --title "teamwain $TAG" --notes-file "$DIR/notes.md" --latest --verify-tag "$DIR/teamwain-v0.15.0.cdx.json"
echo; echo "HOTOVO: https://github.com/teamwain/teamwain/releases/tag/$TAG"
