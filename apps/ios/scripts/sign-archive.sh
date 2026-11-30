#!/bin/sh
# Signs an unsigned archive's app ad hoc, with its entitlements, so the export keeps them.
# Nested code (frameworks, the extensions) first: codesign refuses a bundle whose nested code
# isn't signed. The App Intents extension with its own entitlements (the app's Keychain).
# Usage: sign-archive.sh <archive> <app entitlements> <intents extension entitlements>
set -eu
app="$1/Products/Applications/Quai.app"
for nested in $(find "$app" -depth \( -name '*.framework' -o -name '*.appex' -o -name '*.dylib' \)); do
  if [ "$(basename "$nested")" = QuaiIntents.appex ]; then
    codesign --force --sign - --entitlements "$3" --generate-entitlement-der "$nested"
  else
    codesign --force --sign - "$nested"
  fi
done
[ -d "$app/Extensions/QuaiIntents.appex" ] || {
  echo "the archived app has no App Intents extension (Extensions/QuaiIntents.appex)" >&2
  exit 1
}
codesign --force --sign - --entitlements "$2" --generate-entitlement-der "$app"
codesign -d --entitlements - "$app" 2>/dev/null | grep -q aps-environment || {
  echo "the archived app has no aps-environment entitlement" >&2
  exit 1
}
