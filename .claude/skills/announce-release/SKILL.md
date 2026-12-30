---
name: announce-release
description: Write a Quai version's announcement in English - the Discord message, the App Store's "What's New in This Version" and its promotional text. Use when the user wants to announce a version, or asks for its Discord message or App Store texts.
argument-hint: "[version] [since version]"
---

# Announce a release

Three texts in English, ready to paste, for a version that Apple hasn't let out yet. Nothing is posted or uploaded:
the user does it. Talk to the user in their language.

## 1. Find what to announce

- **The version**: the one asked for, else the top one in `CHANGELOG.md` on `origin/main` (fetch it first).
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

**Words**: those the app shows (`GLOSSARY.md` for the rest), short sentences, plain facts: what it does, and where to
find it.

**What it needs**: name the service a feature depends on (Seerr, Radarr…). The Quai Home line gives the highest
`needsHome` among the items (a constant in `WhatsNew.swift`), without its `.0`; no `needsHome`, no line.

### Discord

The example's layout, 2,000 characters at most:

- `## ` title with 🚢, then one line saying the version is on its way to TestFlight and the App Store. Already out: it
  says so instead.
- An item: one emoji that pictures it, its name in bold, a sentence or two on the same line. An emoji serves once.
- 🐛 for the fixes, on one line, when there are any.
- 🏠 for Quai Home: it is out before the app, so people can update it now.
- The links last, in `<…>` so that Discord shows no preview.

### What's New in This Version

Simple: `• Name: one sentence.` per item, in the same order, no emoji, no Markdown, no link. The fixes are one last
`•`. Then a blank line and the Quai Home line. The notes on the store now (`releaseNotes`, step 1) are the reference
for the tone.

### Promotional text

170 characters at most, one or two sentences, no emoji. It sits above the description for people who don't have Quai
yet: the version's one or two best features, said so that they make sense without knowing the app, and no version number.

## 3. Give them

Each text in its own `text` code block, under its name, with its length. Count with `wc -m`, and cut what is over its
limit. Then, outside the blocks, one line each:

- the range covered ("3.59 and 3.60, the App Store is on 3.58");
- what was left out.

## Example: 3.60, with 3.58 on the App Store

**Discord**

```text
## 🚢 Quai 3.60 is coming!
On its way to TestFlight and the App Store, as soon as Apple approves it. Here's what's new:

🎬 **Movie collections**: with Seerr, a movie's page shows the rest of its collection. Add or request the ones you're missing, all at once.
🧩 **Collections tile**: the collections you haven't completed, right on your Home. Add it from the tile gallery.
🎭 **Genres in Search**: Seerr's movie and series genres, at the top of the Search tab.
🔎 **Sort and filter**: Seerr's lists, studios and networks, by rating, release date or genre, or without what you already have.
🧹 **Free up space**: select every title in one tap, and see how much space you get back.

🏠 These need **Quai Home 3.60**, except Free up space. It's already out, so you can update it now.

📱 App Store: <https://apps.apple.com/app/id6836390669>
🧪 TestFlight: <https://testflight.apple.com/join/RpYX68mQ>

Tell us what you think! 💬
```

**What's New in This Version**

```text
• Collections: with Seerr, a movie's page shows the rest of its collection. Add or request the missing movies together.
• Collections tile: see the collections you haven't completed on your Home.
• Genres: browse Seerr's movie and series genres from the Search tab.
• Sort and filter: Seerr's lists, studios and networks, by rating, release date or genre.
• Free up space: select every title at once.

Some features need Quai Home 3.60.
```

**Promotional text**

```text
Complete your movie collections: see which films you're missing and add them all at once. And browse movies and series by genre, right from Search.
```
