import { describe, expect, it } from "@effect/vitest"
import { type JournalEntry, journalId, journalPage, metadataBesideText, said } from "../src/index.ts"

const entry = (index: number, overrides: Partial<JournalEntry> = {}): JournalEntry => ({
  id: journalId(1_000 + index, "c", index),
  at: 1_000 + index,
  level: "info",
  source: "radarr",
  kind: "media.grabbed",
  text: `line ${index}`,
  ...overrides
})

describe("journal ids", () => {
  it("sort as the entries happened, whoever wrote them", () => {
    const ids = [
      journalId(1_700_000_000_000, "h", 1),
      journalId(999, "c", 40),
      journalId(1_700_000_000_000, "c", 2),
      journalId(1_700_000_000_001, "c", 0)
    ]
    expect([...ids].sort()).toEqual([ids[1], ids[2], ids[0], ids[3]])
  })
})

describe("journal pages", () => {
  const all = [
    entry(1),
    entry(2, { level: "warn", source: "sonarr" }),
    entry(3, { level: "error", subject: "movie:tmdb:1", title: "Dune" }),
    entry(4, { source: "apple", deviceName: "Julie's iPhone" })
  ]

  it("are newest first, at most `limit`, and say whether older ones remain", () => {
    const first = journalPage(all, { limit: 3 })
    expect(first.entries.map((line) => line.text)).toEqual(["line 4", "line 3", "line 2"])
    expect(first.more).toBe(true)
    const next = journalPage(all, { limit: 3, before: first.entries.at(-1)!.id })
    expect(next.entries.map((line) => line.text)).toEqual(["line 1"])
    expect(next.more).toBe(false)
  })

  it("filter by kinds", () => {
    const kinds = [entry(1, { kind: "media.grabbed" }), entry(2, { kind: "push.refused" })]
    expect(journalPage(kinds, { limit: 10, kinds: ["media.grabbed"] }).entries.map((line) => line.text)).toEqual([
      "line 1"
    ])
  })

  it("filter by sources, by level and up, by title and by words", () => {
    expect(journalPage(all, { limit: 10, sources: ["sonarr", "apple"] }).entries.map((line) => line.text)).toEqual([
      "line 4",
      "line 2"
    ])
    expect(journalPage(all, { limit: 10, level: "warn" }).entries.map((line) => line.text)).toEqual([
      "line 3",
      "line 2"
    ])
    expect(journalPage(all, { limit: 10, level: "error" }).entries.map((line) => line.text)).toEqual(["line 3"])
    expect(journalPage(all, { limit: 10, subject: "movie:tmdb:1" }).entries.map((line) => line.text)).toEqual([
      "line 3"
    ])
    expect(journalPage(all, { limit: 10, search: "DUNE" }).entries.map((line) => line.text)).toEqual(["line 3"])
    expect(journalPage(all, { limit: 10, search: "julie" }).entries.map((line) => line.text)).toEqual(["line 4"])
  })

  it("find an entry Quai Home wrote by its words in either language, across the texts inside it", () => {
    const grabbed = said({ en: "grabbed", fr: "a récupéré" })
    const written = [
      entry(1, {
        text: said({ en: `Radarr ${grabbed} Dune`, fr: `Radarr ${grabbed} Dune` }),
        metadata: [{ label: said({ en: "Size", fr: "Taille" }), value: said({ en: "7.8 GB", fr: "7,8 Go" }) }]
      }),
      entry(2)
    ]
    const found = (search: string) => journalPage(written, { limit: 10, search }).entries.map((line) => line.id)
    expect(found("radarr grabbed dune")).toEqual([written[0]!.id])
    expect(found("Radarr a RÉCUPÉRÉ Dune")).toEqual([written[0]!.id])
    expect(found("7,8 go")).toEqual([written[0]!.id])
    expect(found("7.8 gb")).toEqual([written[0]!.id])
    // Words of two languages never make one sentence, and a metadatum's label is not searched.
    expect(found("grabbed a récupéré")).toEqual([])
    expect(found("taille")).toEqual([])
    expect(found("")).toEqual([written[1]!.id, written[0]!.id])
  })

  it("the metadata beside a text Quai Home wrote leaves out what its sentence says, before it is read in one language", () => {
    const stalled = said({ en: "stalled", fr: "à l'arrêt" })
    const size = { label: said({ en: "Size", fr: "Taille" }), value: said({ en: "7.8 GB", fr: "7,8 Go" }) }
    const text = said({ en: `Dune removed (${stalled})`, fr: `Dune retiré (${stalled})` })
    const reason = { label: said({ en: "Reason", fr: "Raison" }), value: stalled }
    expect(metadataBesideText({ text, metadata: [reason, size] })).toEqual([size])
    expect(metadataBesideText({ text: "Dune retiré (à l'arrêt)", metadata: [{ label: "Raison", value: "À l'arrêt" }] }))
      .toEqual([])
  })

  it("clamp the limit", () => {
    expect(journalPage(all, { limit: 0 }).entries).toHaveLength(1)
  })
})
