#!/usr/bin/env node
// Checks the app's texts (Shared/Localizable.xcstrings): every one has its French, with the same values in it.
// Usage: check-strings.mjs            the catalog alone (the CI's swift-lint job, no build needed)
//        check-strings.mjs <build>    also the catalog holds every text the compiler found in the app's targets, and
//                                     no other: the .stringsdata files of a build (the CI's ios job)
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

const ios = new URL("..", import.meta.url).pathname
const catalog = JSON.parse(readFileSync(join(ios, "Shared/Localizable.xcstrings"), "utf8")).strings
const errors = []

// "%lld of %@" → ["lld", "@"]: the values a text takes, in order ("%2$@" is the second one).
function values(text) {
  const found = [...text.matchAll(/%(?:(\d+)\$)?(lld|@|lf|d|ld|lu|llu)/g)]
  const placed = []
  found.forEach((match, index) => (placed[match[1] === undefined ? index : Number(match[1]) - 1] = match[2]))
  return placed.join(",")
}

// Every form of a language's text: one, or its plural's.
function forms(localization) {
  if (localization === undefined) return []
  if (localization.stringUnit !== undefined) return [localization.stringUnit.value]
  return Object.values(localization.variations?.plural ?? {}).map((form) => form.stringUnit.value)
}

for (const [key, entry] of Object.entries(catalog)) {
  if (entry.shouldTranslate === false) continue
  const french = forms(entry.localizations?.fr)
  if (french.length === 0) errors.push(`No French for ${JSON.stringify(key)}`)
  // A key that is an id ("Search.verb") has its English in the catalog; else the key is the English.
  const english = forms(entry.localizations?.en)
  const expected = [key, ...english].map(values).reduce((longest, found) => (found.length > longest.length ? found : longest))
  for (const text of [...english, ...french]) {
    // A plural's "one" may leave its count out ("a title"); nothing else may differ.
    if (values(text) !== expected && values(text) !== "") {
      errors.push(`${JSON.stringify(key)}: ${JSON.stringify(text)} doesn't take the same values (${expected})`)
    }
  }
}

// The texts of one target's sources, as the compiler wrote them next to each object file.
function builtKeys(directory) {
  const keys = new Set()
  for (const entry of readdirSync(directory, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".stringsdata")) continue
    const tables = JSON.parse(readFileSync(join(entry.parentPath, entry.name), "utf8")).tables ?? {}
    for (const found of tables.Localizable ?? []) keys.add(found.key)
  }
  return keys
}

const build = process.argv[2]
if (build !== undefined) {
  const keys = new Set()
  for (const target of ["Quai", "QuaiWidgets", "QuaiIntents", "QuaiShareSheet"]) {
    const directory = readdirSync(build, { withFileTypes: true, recursive: true }).find(
      (entry) => entry.isDirectory() && entry.name === `${target}.build` && entry.parentPath.includes("Quai.build")
    )
    if (directory === undefined) errors.push(`No build of ${target} under ${build}`)
    else builtKeys(join(directory.parentPath, directory.name)).forEach((key) => keys.add(key))
  }
  if (keys.size === 0) errors.push(`No .stringsdata under ${build}: is SWIFT_EMIT_LOC_STRINGS still on?`)
  // A text with no letter ("%@", "·") reads the same in every language.
  const missing = [...keys].filter((key) => /\p{L}/u.test(key.replace(/%(\d+\$)?(lld|@|lf|d|ld|lu|llu)/g, "")) && catalog[key] === undefined)
  for (const key of missing.sort()) errors.push(`Not in the catalog: ${JSON.stringify(key)}`)
  // A text the code no longer shows, or one whose key isn't what the code makes: its French would never be read.
  for (const key of Object.keys(catalog).filter((key) => !keys.has(key))) errors.push(`In no source: ${JSON.stringify(key)}`)
  console.log(`${keys.size} texts in the build, ${Object.keys(catalog).length} in the catalog`)
}

for (const error of errors) console.error(error)
if (errors.length > 0) {
  console.error(`\n${errors.length} to fix in apps/ios/Shared/Localizable.xcstrings`)
  process.exit(1)
}
