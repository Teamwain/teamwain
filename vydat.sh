#!/usr/bin/env bash
# teamwain 0.7.0: the tag, `main` and the Release at once. Run in a Codespace of the branch release-0.7.0 by an owner of the organization. Anything unexpected stops it.
set -euo pipefail
SNAP=91876ecfc5823f3eb3401988745f92632beea7be OLD=cc582d433ddb4bfb70eae3ad5fe7004ad056e5c2 TAG=v0.7.0
git fetch -q origin release-0.7.0 release-0.7.0-files
[ "$(git rev-parse origin/release-0.7.0)" = "$SNAP" ] || { echo "STOP: větev release-0.7.0 je jiná, než má být."; exit 1; }
DIR=$(mktemp -d); git show origin/release-0.7.0-files:notes.md > "$DIR/notes.md"; git show origin/release-0.7.0-files:teamwain-v0.7.0.cdx.json > "$DIR/teamwain-v0.7.0.cdx.json"
if ! git ls-remote --exit-code -q origin "refs/tags/$TAG" > /dev/null; then
  git tag -d "$TAG" > /dev/null 2>&1 || true
  git -c user.name=teamwain -c user.email=teamwain@users.noreply.github.com tag -a "$TAG" -m "teamwain 0.7.0" "$SNAP"
  git push --atomic --force-with-lease=main:"$OLD" origin "$SNAP:refs/heads/main" "refs/tags/$TAG" || { echo; echo "STOP: GitHub nahrání odmítl. Nejspíš je zamčený main: Settings, Rules, Rulesets, na chvíli vypnout, pustit znovu a hned zase zapnout."; exit 1; }
fi
gh release view "$TAG" --repo teamwain/teamwain > /dev/null 2>&1 || gh release create "$TAG" --repo teamwain/teamwain --title "teamwain $TAG" --notes-file "$DIR/notes.md" --latest --verify-tag "$DIR/teamwain-v0.7.0.cdx.json"
echo; echo "HOTOVO: https://github.com/teamwain/teamwain/releases/tag/$TAG"
