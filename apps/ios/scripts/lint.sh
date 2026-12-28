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
found=$(find apps/ios/Quai apps/ios/QuaiWidgets apps/ios/QuaiShareSheet apps/ios/Shared -name '*.swift' \
  ! -path 'apps/ios/Shared/Palette.swift' ! -path 'apps/ios/Quai/Generated/*' -print0 |
  xargs -0 perl -ne "print \"\$ARGV:\$.\\n\" if m{\\b(UI)?Color\\((hex|light|red|white|hue|uiColor|cgColor):|\\b(UI)?Color\\.($colors)\\b|(?<![\\w.)\\]])\\.($colors)\\b} && !m{^\\s*//}; close ARGV if eof")
# Each line found, as an error on it: annotated on GitHub, else file:line.
report() {
  while IFS=: read -r file line; do
    if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::error file=$file,line=$line::$2"; else echo "$file:$line: $2"; fi
  done <<< "$1"
}
failed=0
if [ -n "$found" ]; then
  report "$found" "Name the color in Palette (apps/ios/Shared/Palette.swift), with its light and dark values."
  failed=1
fi

# Connection's state is written by Connection and its extensions (Quai/Server/Connection*.swift) alone: they are in
# other files, so Swift's `private(set)` can't say it. A screen reads it, and asks Connection to change it.
writes=$(find apps/ios/Quai apps/ios/QuaiWidgets apps/ios/QuaiIntents apps/ios/QuaiShareSheet -name '*.swift' \
  ! -path 'apps/ios/Quai/Server/Connection*.swift' ! -path 'apps/ios/Quai/Generated/*' -print0 |
  xargs -0 perl -ne "print \"\$ARGV:\$.\\n\" if m{\\bconnection\\??\\.\\w+(?:\\??\\.\\w+)*\\s*(?:[-+]?=(?!=)|\\.(?:append|removeAll|insert|remove)\\()} && !m{^\\s*//}; close ARGV if eof")
if [ -n "$writes" ]; then
  report "$writes" "Only Connection writes its state: call a method of Connection (Quai/Server/Connection+*.swift)."
  failed=1
fi

# The Home tiles' design system (Quai/Design/TileType.swift, Quai/Tiles/TileSystem.swift): a tile sets its text in a TileFont,
# colors it with a TileInk (or the Palette color of what it is about), and takes its chevron from
# TileHeader or TileChevron. A need they don't cover is a new role in TileType.swift.
tiles=$(find apps/ios/Quai/Tiles -name '*.swift' ! -name 'TileSystem.swift' -print0 |
  xargs -0 perl -ne "print \"\$ARGV:\$.\\n\" if m{\\.font\\((?!TileFont\\.)|\\bFont\\.system\\(|\\bQuaiFont\\.|\\bPalette\\.(primary|secondary|tertiary)Text\\b|\"chevron\\.right\"} && !m{^\\s*//}; close ARGV if eof")
if [ -n "$tiles" ]; then
  report "$tiles" "A tile uses TileType.swift's TileFont and TileInk, and TileSystem.swift's TileChevron, not a font, text grey or chevron of its own."
  failed=1
fi

# The app icon's layers are filled outlines, never strokes: the Home Screen draws a stroke right, but the flat icon
# Xcode draws, and the App Store's, fill the inside of the arc (the ring was a solid block on the store).
strokes=$(find apps/ios/Quai/AppIcon.icon/Assets -name '*.svg' -print0 |
  xargs -0 perl -ne "print \"\$ARGV:\$.\\n\" if m{\\bstroke\\b}; close ARGV if eof")
if [ -n "$strokes" ]; then
  report "$strokes" "Draw the icon's layer as a filled outline: the App Store fills the inside of a stroke."
  failed=1
fi
exit $failed
