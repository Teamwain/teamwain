#!/usr/bin/env bash
# teamwain 0.10.0: the tag, `main` and the Release at once. Run in a Codespace of the branch release-0.10.0 by an owner of the organization. Anything unexpected stops it.
set -euo pipefail
SNAP=9a697ea73a3382b03f7e04c85acbf7c2bb049882 OLD=6ee1cf3b09461122cb5b99e49a4a6493f438f72c TAG=v0.10.0
git fetch -q origin release-0.10.0 release-0.10.0-files
[ "$(git rev-parse origin/release-0.10.0)" = "$SNAP" ] || { echo "STOP: větev release-0.10.0 je jiná, než má být."; exit 1; }
DIR=$(mktemp -d); git show origin/release-0.10.0-files:notes.md > "$DIR/notes.md"; git show origin/release-0.10.0-files:teamwain-v0.10.0.cdx.json > "$DIR/teamwain-v0.10.0.cdx.json"
if ! git ls-remote --exit-code -q origin "refs/tags/$TAG" > /dev/null; then
  git tag -d "$TAG" > /dev/null 2>&1 || true
  git -c user.name=teamwain -c user.email=teamwain@users.noreply.github.com tag -a "$TAG" -m "teamwain 0.10.0" "$SNAP"
  git push --atomic --force-with-lease=main:"$OLD" origin "$SNAP:refs/heads/main" "refs/tags/$TAG" || { echo; echo "STOP: GitHub nahrání odmítl. Nejspíš je zamčený main: Settings, Rules, Rulesets, na chvíli vypnout, pustit znovu a hned zase zapnout."; exit 1; }
fi
gh release view "$TAG" --repo teamwain/teamwain > /dev/null 2>&1 || gh release create "$TAG" --repo teamwain/teamwain --title "teamwain $TAG" --notes-file "$DIR/notes.md" --latest --verify-tag "$DIR/teamwain-v0.10.0.cdx.json"
echo; echo "HOTOVO: https://github.com/teamwain/teamwain/releases/tag/$TAG"
