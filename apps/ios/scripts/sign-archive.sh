#!/bin/sh
# Signs an unsigned archive's app ad hoc, with its entitlements, so the export keeps them.
# Nested code (frameworks, the widget extension) first: codesign refuses a bundle whose
# nested code isn't signed. Usage: sign-archive.sh <archive> <app entitlements>
set -eu
app="$1/Products/Applications/Quai.app"
for nested in $(find "$app" -depth \( -name '*.framework' -o -name '*.appex' -o -name '*.dylib' \)); do
  codesign --force --sign - "$nested"
done
codesign --force --sign - --entitlements "$2" --generate-entitlement-der "$app"
codesign -d --entitlements - "$app" 2>/dev/null | grep -q aps-environment || {
  echo "the archived app has no aps-environment entitlement" >&2
  exit 1
}
