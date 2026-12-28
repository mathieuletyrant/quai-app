#!/bin/sh
# Signs an unsigned archive's app ad hoc, with its entitlements, so the export keeps them.
# Nested code (frameworks, the extensions) first: codesign refuses a bundle whose nested code
# isn't signed. The App Intents extension, the share sheet's and the Widgets' each with its own
# entitlements (the app's Keychain).
# Usage: sign-archive.sh <archive> <app entitlements> <intents extension entitlements> <share sheet entitlements> <widgets entitlements>
set -eu
app="$1/Products/Applications/Quai.app"
for nested in $(find "$app" -depth \( -name '*.framework' -o -name '*.appex' -o -name '*.dylib' \)); do
  case "$(basename "$nested")" in
    QuaiIntents.appex) codesign --force --sign - --entitlements "$3" --generate-entitlement-der "$nested" ;;
    QuaiShareSheet.appex) codesign --force --sign - --entitlements "$4" --generate-entitlement-der "$nested" ;;
    QuaiWidgets.appex) codesign --force --sign - --entitlements "$5" --generate-entitlement-der "$nested" ;;
    *) codesign --force --sign - "$nested" ;;
  esac
done
[ -d "$app/Extensions/QuaiIntents.appex" ] || {
  echo "the archived app has no App Intents extension (Extensions/QuaiIntents.appex)" >&2
  exit 1
}
[ -d "$app/PlugIns/QuaiShareSheet.appex" ] || {
  echo "the archived app has no share sheet extension (PlugIns/QuaiShareSheet.appex)" >&2
  exit 1
}
[ -d "$app/PlugIns/QuaiWidgets.appex" ] || {
  echo "the archived app has no Widgets extension (PlugIns/QuaiWidgets.appex)" >&2
  exit 1
}
codesign --force --sign - --entitlements "$2" --generate-entitlement-der "$app"
codesign -d --entitlements - "$app" 2>/dev/null | grep -q aps-environment || {
  echo "the archived app has no aps-environment entitlement" >&2
  exit 1
}
