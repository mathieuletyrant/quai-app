# Coding standards

The rules of this repo are ESLint's, the tests' and the few in `AGENTS.md` no check catches, in `GLOSSARY.md`'s words. This file says how
code and screens are written, then how a reviewer, human or AI, applies all of it. It binds what a change touches.

## Writing code

- **Models, not scattered functions.** A concept is a named interface, or a class that carries its own behaviour
  (`ClientAnswers`: what each download client answered, and who didn't). A one- or two-line function used once is
  written in place, unless it names a rule of the glossary. What is stored as JSON or copied with a spread stays plain
  data: it would lose its methods.
- **One interface per role of a service.** What Quai does with a kind of service goes through its interface
  (`DownloadClient`, `MediaServer`, `DownloadCleaner`, `PlannedDeletionService`): adding a service is writing it for that
  service, with no `if` on its name elsewhere. What every service of the role has is required; what one of them can't
  say or do is optional, and what needs it does without.
- **A name says what it holds.** `finishedTorrents`, not `finished`. Two things side by side don't get near-identical
  names: the data is `FinishedTorrents`, what reads it `TorrentReader`.
- **A standard, not an option.** A new shape of an answer is every app's, with no flag to keep the old one.
  `AppReads` is only for what would make an older app's whole answer fail (a value it doesn't know).
- **The simple way for what is rare.** A stuck state seldom met gets an action in the app, not a new watch of a service.

## Making a screen

- It is made of the app's own tiles and rows (`SquareTile`, `TileHeader`, `SymbolSquare`, `GroupedSection`), color kept
  for the symbol and the large figure.
- What is added carries no text that explains it (a footer, an info card, a caption): labels, values and states are
  enough. The texts already there aren't a finding.
- One control per kind of choice: `SegmentedPicker` among a few, `MenuPickerRow` among many, `FilterChip` only to take
  off a filter that is on.
- What is tapped opens what it shows: a poster its title's page, a heading the list under it.

## Reviewing a diff

1. Read the title and the description: they are the spec.
2. Read the diff, then the whole file around each hunk, then the callers of what changed.
3. Apply every rule of `AGENTS.md` that touches a changed file: "Rules no check catches" (tests with every change,
   `llms.txt` and the README's settings table updated) and "Done" (`openapi.json` regenerated), and those of "Writing code" and "Making a screen" above.
4. Run each finding through "Before you flag".

## Before you flag

A finding that matches one of these is dropped.

- **Intent.** Behaviour the description or an issue asks for is the spec, not a bug.
- **Premise.** A claim about a library (Effect, the *arr APIs, React) is checked against the installed version's
  source (`node_modules/<pkg>`) or a recorded fixture first.
- **Path.** A finding about an impossible-looking state names the caller or input that reaches it.
- **Scope.** A gap the diff does not touch is pre-existing. Code the diff leaves behaviourally as it was is not renamed,
  extracted or deleted by this PR.
- **Tooling.** What `tsc` or the formatter reports on its own is no finding.
- **Accepted risk.** A race or a ceiling recorded in a `ponytail:` comment stays, unless one conditional write
  closes it.

A security finding stays a finding even when an earlier reply waved the same class away.

## Comments

`AGENTS.md`'s "Rules no check catches" is the rule: a comment carries what the code can't (why, a service's quirk, a
unit, a gotcha), and an export keeps its one-line doc. A comment that only restates the code or the name next to it is
a finding, quoting both.
