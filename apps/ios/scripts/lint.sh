#!/usr/bin/env bash
# Checks the app's Swift with the SwiftLint pinned in ../tools.env and the rules in ../.swiftlint.yml,
# then that every color comes from the palette. Extra arguments go to `swiftlint lint`: the CI's
# ios-client job passes `--strict --reporter github-actions-logging`, so each violation fails the job on its line.
set -euo pipefail
ios=$(cd "$(dirname "$0")/.." && pwd)
swiftlint=$("$ios/scripts/tool.sh" swiftlint)
# From the repository's root, so each path it reports is the one GitHub annotates.
cd "$ios/../.."
"$swiftlint" lint --quiet --config "$ios/.swiftlint.yml" "$@" "$ios"

# Every color has a light and a dark value, so it is named in Shared/Palette.swift: no hex, no
# `Color(light:dark:)`, no `.white` written anywhere else. `.secondary` and the like are styles that
# follow the appearance by themselves. A SwiftLint custom rule can't say it: those need SourceKit,
# which SwiftLint on Linux (the CI) doesn't have. Perl, as macOS's grep has no lookbehind.
colors='white|black|red|green|blue|orange|yellow|pink|purple|gray|cyan|mint|teal|indigo|brown'
found=$(find apps/ios/Quai apps/ios/QuaiWidgets apps/ios/Shared -name '*.swift' \
  ! -path 'apps/ios/Shared/Palette.swift' ! -path 'apps/ios/Quai/Generated/*' -print0 |
  xargs -0 perl -ne "print \"\$ARGV:\$.\\n\" if m{\\b(UI)?Color\\((hex|light|red|white|hue|uiColor|cgColor):|\\b(UI)?Color\\.($colors)\\b|(?<![\\w.)\\]])\\.($colors)\\b} && !m{^\\s*//}; close ARGV if eof")
if [ -n "$found" ]; then
  message="Name the color in Palette (apps/ios/Shared/Palette.swift), with its light and dark values."
  while IFS=: read -r file line; do
    if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::error file=$file,line=$line::$message"; else echo "$file:$line: $message"; fi
  done <<< "$found"
  exit 1
fi
