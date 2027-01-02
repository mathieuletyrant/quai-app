---
name: announce-release
description: Write a Quai version's announcement in English - the Discord message, the App Store's "What's New in This Version" and its promotional text. Use when the user wants to announce a version, or asks for its Discord message or App Store texts.
argument-hint: "[version] [since version]"
---

# Announce a release

Three texts in English, in `tools/releases/texts/<version>/`, committed on the version's release PR. Once they are on
`main`, the `follow-release` workflow uses them by itself: What's New as the build's notes in TestFlight, the Discord
message when the version is out on TestFlight, then a short one, without the list, when it is on the App Store (the whole
message if TestFlight had none). The `app-store` workflow, run by hand, sends the version to the App Store review with
What's New and the promotional text. Talk to the user in their language.

## 1. Find what to announce

- **The version**: the one asked for, else the open release PR's (`autorelease: pending`, its `CHANGELOG.md` is on its
  branch), else the top one in `CHANGELOG.md` on `origin/main` (fetch it first).
- **Since**: the version asked for, else the one on the App Store. Releases go out faster than Apple's reviews, so one
  announcement often covers several.

  ```bash
  curl -sS "https://itunes.apple.com/lookup?id=6836390669&country=us" | jq '.results[0] | {version, currentVersionReleaseDate, releaseNotes}'
  ```

  The App Store already on the version to announce: ask the user since which version to write. No answer from Apple:
  ask which version is out.

Take every `CHANGELOG.md` entry after *since*, up to the version. For each feature, read its pull request
(`gh api repos/mathieuletyrant/quai-app/pulls/<n>`) and its item in `apps/ios/Quai/App/WhatsNew.swift`, if it has one.
The texts say only what these say.

Done when each entry is either in the texts or on the list of what was left out (step 3).

## 2. Write

**What goes in**: what someone sees or does in the app. Entries that are one feature to them make one item. The biggest
goes first; six items at most, the small ones joined or left out. A fix goes in only when people met the bug.

**Words**: write as the developer telling a friend what changed. Everyday words, one short sentence an item (two if it
must say where to find it), understood at first read by someone who never opened that screen. The app's own names for its
screens. Reread each sentence: one that would fit any app's announcement ("Here's what's new", "Tell us what you think",
"right at your fingertips") is cut, and so is an adjective that sells.

**What it needs**: name the service a feature depends on (Seerr, Radarr…). The Quai Home line gives one version,
the newest `needsHome` among the items, without its `.0`: `needsHome` is often a constant (`collectionsHome`), whose value
is lower in `WhatsNew.swift`. Items that need an older Quai Home, or none, get no line of their own: "to get all of this"
and "some features" cover them. No `needsHome` at all, no Quai Home line.

### Discord

The example's layout, 2,000 characters at most:

- `## ` title with 🚢, then an empty line. Never say where the version is out, or that it is coming: the workflow adds
  "Out now on TestFlight." or "Out now on the App Store." under the title.
- An item: one emoji that pictures it, its name in bold, then its sentence on the same line. An emoji serves once.
- 🐛 for the fixes, on one line, when there are any.
- 🏠 for Quai Home: it is out before the app, so people can update it now.
- The App Store and TestFlight links last, in `<…>` so that Discord shows no preview. They are optional: left out when the
  user says so.

### What's New in This Version

Simple: `• Name: one sentence.` per item, in the same order, no emoji, no Markdown, no link. The fixes are one last
`•`. Then a blank line and the Quai Home line. The notes on the store now (`releaseNotes`, step 1) are the reference
for the tone.

### Promotional text

170 characters at most, one or two sentences, no emoji. It sits above the description for people who don't have Quai
yet: the version's one or two best features, said so that they make sense without knowing the app, and no version number.

## 3. Give them

Write them in `tools/releases/texts/<version>/`, the full version (`3.64.0`): `discord.md`, `whats-new.txt`,
`promotional.txt`. `pnpm --filter @quai/releases test` says which one is over its limit. Show each text to the user in its own
`text` code block, under its name. Once they agree, commit the three files on the release PR's branch
(`docs: 3.64.0's texts`) and push it. A release already merged, among the last ten, gets them in a PR of
their own: the workflow picks them up.

release-please rewrites that branch when something is merged into `main`, and the texts go with it. So add them last, and
right before the release PR is merged, check that `gh pr diff <n> --name-only` still lists the three files, in the folder
of the version the PR releases. Gone: push the commit again.

Then, outside the blocks, one line each:

- the range covered ("3.59 and 3.60, the App Store is on 3.58");
- what was left out.

## Example: 3.60, with 3.58 on the App Store

**Discord**

```text
## 🚢 Quai 3.60

🎬 **Collections**: a movie's page shows the other movies of its collection. Add the ones you don't have in one go.
🧩 **Collections tile**: a new Home tile with the collections you haven't finished.
🎭 **Genres**: browse movies and series by genre in the Search tab.
🔎 **Sort and filter**: sort Seerr's lists by rating or date, or hide what you already have.
🧹 **Free up space**: you can now select everything at once.

🏠 Update Quai Home to 3.60 to get all of this. It's already out. Everything but Free up space needs Seerr.

📱 App Store: <https://apps.apple.com/app/id6836390669>
🧪 TestFlight: <https://testflight.apple.com/join/RpYX68mQ>
```

**What's New in This Version**

```text
• Collections: a movie's page shows the other movies of its collection. Add the ones you don't have in one go.
• Collections tile: a new Home tile with the collections you haven't finished.
• Genres: browse movies and series by genre in the Search tab.
• Sort and filter: sort Seerr's lists by rating or date, or hide what you already have.
• Free up space: you can now select everything at once.

Some features need Seerr and Quai Home 3.60.
```

**Promotional text**

```text
See which movies you're missing from a collection and add them in one go. Browse movies and series by genre.
```
