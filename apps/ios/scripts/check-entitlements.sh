#!/bin/sh
# Fails unless the exported app is signed with aps-environment set to production: without it,
# iOS gives the app no notification token and no alert ever reaches the iPhone. And unless its
# App Intents extension shares the app's Keychain: without it, the Focus filter run there finds
# no session and Quai Home never hears of a Focus that starts or ends with Quai closed.
# The same for the share sheet's extension and the Widgets': without it, a paired iPhone is told it isn't.
# Usage: check-entitlements.sh <ipa>
set -eu
work="$(mktemp -d)"
unzip -q "$1" -d "$work"
entitlements="$(codesign -d --entitlements - "$work"/Payload/Quai.app 2>/dev/null)"
intents="$(codesign -d --entitlements - "$work"/Payload/Quai.app/Extensions/QuaiIntents.appex 2>/dev/null || true)"
shareSheet="$(codesign -d --entitlements - "$work"/Payload/Quai.app/PlugIns/QuaiShareSheet.appex 2>/dev/null || true)"
widgets="$(codesign -d --entitlements - "$work"/Payload/Quai.app/PlugIns/QuaiWidgets.appex 2>/dev/null || true)"
rm -rf "$work"
echo "$entitlements"
# One line: codesign prints them as XML or as [Key]/[Value] lines, depending on the macOS.
echo "$entitlements" | tr -d '\n' | grep -Eq 'aps-environment.{0,80}production' || {
  echo "Quai.app is not signed with aps-environment = production" >&2
  exit 1
}
echo "$intents"
echo "$intents" | tr -d '\n' | grep -Eq 'keychain-access-groups.{0,120}FFGWB5G2PN\.com\.mathieuletyrant\.quai' || {
  echo "QuaiIntents.appex doesn't share the app's Keychain (keychain-access-groups)" >&2
  exit 1
}
echo "$shareSheet"
echo "$shareSheet" | tr -d '\n' | grep -Eq 'keychain-access-groups.{0,120}FFGWB5G2PN\.com\.mathieuletyrant\.quai' || {
  echo "QuaiShareSheet.appex doesn't share the app's Keychain (keychain-access-groups)" >&2
  exit 1
}
echo "$widgets"
echo "$widgets" | tr -d '\n' | grep -Eq 'keychain-access-groups.{0,120}FFGWB5G2PN\.com\.mathieuletyrant\.quai' || {
  echo "QuaiWidgets.appex doesn't share the app's Keychain (keychain-access-groups)" >&2
  exit 1
}
