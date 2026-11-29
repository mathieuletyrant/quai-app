#!/bin/sh
# Fails unless the exported app is signed with aps-environment set to production: without it,
# iOS gives the app no notification token and no alert ever reaches the iPhone.
# Usage: check-entitlements.sh <ipa>
set -eu
work="$(mktemp -d)"
unzip -q "$1" -d "$work"
entitlements="$(codesign -d --entitlements - "$work"/Payload/Quai.app 2>/dev/null)"
rm -rf "$work"
echo "$entitlements"
# One line: codesign prints them as XML or as [Key]/[Value] lines, depending on the macOS.
echo "$entitlements" | tr -d '\n' | grep -Eq 'aps-environment.{0,80}production' || {
  echo "Quai.app is not signed with aps-environment = production" >&2
  exit 1
}
