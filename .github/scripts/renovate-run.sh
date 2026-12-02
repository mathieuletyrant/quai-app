#!/usr/bin/env bash
# Ticks the "run again" box of a repository's Renovate Dependency Dashboard, which asks the hosted Renovate for a run.
# Usage: renovate-run.sh owner/repo (GH_TOKEN may edit its issues). Nothing to tick (no dashboard, or the box already
# ticked: a run is pending) is not a failure.
set -euo pipefail

repo="$1"
box_off='- [ ] <!-- manual job -->'
box_on='- [x] <!-- manual job -->'

issue=$(gh api "repos/$repo/issues?state=open&per_page=100" \
  --jq '[.[] | select(.pull_request == null and .title == "Dependency Dashboard")][0].number // empty')
if [ -z "$issue" ]; then
  echo "No open Dependency Dashboard in $repo."
  exit 0
fi

body=$(gh api "repos/$repo/issues/$issue" --jq .body)
if [[ "$body" != *"$box_off"* ]]; then
  echo "Dashboard #$issue has no unticked run box: a run is already pending."
  exit 0
fi

jq -n --arg body "${body/"$box_off"/"$box_on"}" '{body: $body}' \
  | gh api -X PATCH "repos/$repo/issues/$issue" --input - --jq .html_url
echo "Renovate asked for a run on $repo (dashboard #$issue)."
