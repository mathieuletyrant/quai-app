import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import {
  actionCatalog,
  ActionType,
  builtInFlows,
  catalog,
  EventType,
  Flow,
  flowProblem,
  followsPlayer,
  inEveryLanguage,
  inLanguage,
  stepShows
} from "../src/index.ts"

const download = builtInFlows.find((flow) => flow.id === "download")!

describe("flow rules", () => {
  it("a playback flow follows every player until its filter names some, and names a bounded few", () => {
    expect(followsPlayer({}, "TV Salon")).toBe(true)
    expect(followsPlayer({ players: [] }, "TV Salon")).toBe(true)
    expect(followsPlayer({ players: ["TV Salon"] }, "TV Salon")).toBe(true)
    expect(followsPlayer({ players: ["TV Salon"] }, "iPad")).toBe(false)
    const playback = builtInFlows.find((flow) => flow.id === "playback")!
    const withPlayers = (players: ReadonlyArray<string>) =>
      Schema.decodeUnknownOption(Flow)({ ...playback, filter: { players } })._tag
    expect(withPlayers(Array.from({ length: 50 }, (_, index) => `TV ${index}`))).toBe("Some")
    expect(withPlayers(Array.from({ length: 51 }, (_, index) => `TV ${index}`))).toBe("None")
    expect(withPlayers(["x".repeat(100)])).toBe("Some")
    expect(withPlayers(["x".repeat(101)])).toBe("None")
    const withViewers = (names: ReadonlyArray<string>) =>
      Schema.decodeUnknownOption(Flow)({ ...playback, filter: { viewers: { names, notNamed: true } } })._tag
    expect(withViewers(Array.from({ length: 50 }, (_, index) => `viewer ${index}`))).toBe("Some")
    expect(withViewers(Array.from({ length: 51 }, (_, index) => `viewer ${index}`))).toBe("None")
    expect(withViewers(["x".repeat(101)])).toBe("None")
  })

  it("every built-in flow passes them and only shows what its kind of flow can", () => {
    for (const flow of builtInFlows) {
      expect(flowProblem(flow)).toBeNull()
      for (const step of flow.steps) {
        const shown = Object.entries(step.show).filter(([, on]) => on).map(([key]) => key)
        expect(stepShows[flow.subject]).toEqual(expect.arrayContaining(shown))
      }
    }
  })

  it("the download flow names each step for what is true from its event on: Importing, once it is downloaded", () => {
    expect(download.steps.map((step) => [step.on, step.label])).toEqual([
      ["media.added", "Searching"],
      ["media.grabbed", "Downloading"],
      ["media.downloaded", "Importing"],
      ["media.available", "Ready to watch"]
    ])
  })

  it("refuses two steps on one event, and an end event that is also a step", () => {
    const steps = download.steps.map((step, index) => index === 1 ? { ...step, on: download.steps[0]!.on } : step)
    expect(flowProblem({ ...download, steps })).toEqual("Two steps start on the same event.")
    expect(flowProblem({ ...download, endOn: download.steps[0]!.on })).toEqual("The end event is also a step's event.")
  })

  it("a one-step flow needs a way to end", () => {
    const playback = builtInFlows.find((flow) => flow.id === "playback")!
    const { endOn: _end, expireAfterMinutes: _expire, ...endless } = playback
    expect(flowProblem(endless)).toEqual("A one-step flow needs an end event or an end after no news.")
  })
})

describe("a flow's problem", () => {
  const problemIn = (flow: Flow, language: "en" | "fr") => inLanguage(flowProblem(flow)!, language)
  const withFirstStep = (change: Partial<Flow["steps"][number]>) => ({
    ...download,
    steps: download.steps.map((step, index) => index === 0 ? { ...step, ...change } : step)
  })

  it("is told in French too, each rule in a whole sentence", () => {
    const playback = builtInFlows.find((flow) => flow.id === "playback")!
    const request = builtInFlows.find((flow) => flow.id === "request")!
    const { endOn: _end, expireAfterMinutes: _expire, ...endless } = playback
    const sameIds = download.steps.map((step) => ({ ...step, id: "one" }))
    const sameEvents = download.steps.map((step) => ({ ...step, on: download.steps[0]!.on }))
    expect([
      problemIn({ ...download, name: "  " }, "fr"),
      problemIn({ ...download, steps: sameIds }, "fr"),
      problemIn({ ...download, steps: sameEvents }, "fr"),
      problemIn({ ...request, expireAfterMinutes: 1440 }, "fr"),
      problemIn(endless, "fr"),
      problemIn({ ...download, endOn: "playback.stopped" }, "fr"),
      problemIn({ ...download, endOn: download.steps[0]!.on }, "fr")
    ]).toEqual([
      "Donnez un nom au flux.",
      "Deux étapes ont le même identifiant.",
      "Deux étapes commencent sur le même événement.",
      "Un flux de demande se termine quand la demande est approuvée, refusée ou supprimée, pas sans nouvelles.",
      "Un flux à une seule étape a besoin d'un événement de fin ou d'une fin sans nouvelles.",
      "L'événement de fin ne convient pas à ce flux.",
      "L'événement de fin est aussi celui d'une étape."
    ])
    expect(problemIn({ ...download, name: "  " }, "en")).toBe("Give the flow a name.")
    expect(problemIn({ ...download, steps: sameIds }, "en")).toBe("Two steps have the same id.")
    expect(problemIn({ ...download, endOn: "playback.stopped" }, "en")).toBe("The end event doesn't fit this flow.")
  })

  it("names the step at fault as each language reads it: a built-in step's own French, a person's words as written", () => {
    expect(problemIn(withFirstStep({ on: "download.progress" }), "en")).toBe(
      "“Searching” uses a data event: pick an event that starts a step."
    )
    expect(problemIn(withFirstStep({ on: "download.progress" }), "fr")).toBe(
      "«\u00a0Recherche\u00a0» utilise un événement de données\u00a0: choisissez un événement qui lance une étape."
    )
    expect(problemIn(withFirstStep({ on: "playback.started" }), "en")).toBe(
      "“Searching” uses an event for another kind of flow."
    )
    expect(problemIn(withFirstStep({ on: "playback.started" }), "fr")).toBe(
      "«\u00a0Recherche\u00a0» utilise un événement d'un autre type de flux."
    )
    expect(problemIn(withFirstStep({ label: "Ma recherche", actions: ["playback.stop"] }), "en")).toBe(
      "“Ma recherche” has a button for another kind of flow."
    )
    expect(problemIn(withFirstStep({ label: "Ma recherche", actions: ["playback.stop"] }), "fr")).toBe(
      "«\u00a0Ma recherche\u00a0» a un bouton d'un autre type de flux."
    )
  })
})

describe("request flows", () => {
  it("never end after no news: a request pending for days would start again every day", () => {
    const request = builtInFlows.find((flow) => flow.id === "request")!
    expect(flowProblem(request)).toBeNull()
    expect(inLanguage(flowProblem({ ...request, expireAfterMinutes: 1440 })!, "en")).toMatch(/not after no news/)
  })
})

describe("the catalogs", () => {
  it("name every event and every action once: subjectOf and actionSubject find each", () => {
    expect(catalog.map((event) => event.type).sort()).toEqual([...EventType.literals].sort())
    expect(actionCatalog.map((action) => action.type).sort()).toEqual([...ActionType.literals].sort())
  })

  it("name each event and each action in English and in French", () => {
    const named = (type: string, language: "en" | "fr") =>
      inLanguage([...catalog, ...actionCatalog].find((entry) => entry.type === type)!.label, language)
    expect(named("media.grabbed", "en")).toBe("Release grabbed (Radarr, Sonarr)")
    expect(named("media.grabbed", "fr")).toBe("Release récupérée (Radarr, Sonarr)")
    expect(named("media.importBlocked", "fr")).toBe("L'import a besoin de vous (Radarr, Sonarr)")
    expect(named("playback.started", "fr")).toBe("Lecture lancée (le serveur multimédia)")
    expect(named("request.pending", "fr")).toBe("Demande en attente d'approbation (Seerr)")
    expect(actionCatalog.map((action) => inLanguage(action.label, "en"))).toEqual([
      "Play / Pause",
      "Stop",
      "Approve",
      "Decline"
    ])
    expect(actionCatalog.map((action) => inLanguage(action.label, "fr"))).toEqual([
      "Lecture / Pause",
      "Arrêter",
      "Approuver",
      "Refuser"
    ])
    for (const entry of [...catalog, ...actionCatalog]) {
      expect(inLanguage(entry.label, "fr")).not.toBe("")
      expect(inLanguage(entry.label, "en")).not.toBe("")
    }
  })
})

describe("a built-in flow kept on the disk", () => {
  // The marks `say` wrote on the disk, by hand: what a home holds must go on reading whatever `say` becomes.
  const saidBefore = (...words: ReadonlyArray<string>) => `\u0001${words.join("\u0002")}\u0003`

  it("said in English and in French, the old way, is the very text shipped today", () => {
    expect(download.name).toBe(saidBefore("Download", "Téléchargement"))
    expect(download.steps.map((step) => step.label)).toEqual([
      saidBefore("Searching", "Recherche"),
      saidBefore("Downloading", "Téléchargement"),
      saidBefore("Importing", "Import"),
      saidBefore("Ready to watch", "Prêt à regarder")
    ])
    expect(inEveryLanguage(download)).toEqual(download)
  })

  it("said before a language was added still counts as left as shipped, and gets every language", () => {
    const before = { ...download, name: saidBefore("Download") }
    expect(inEveryLanguage(before).name).toBe(download.name)
  })

  it("keeps the words its owner rewrote, said or not", () => {
    expect(inEveryLanguage({ ...download, name: "Films" }).name).toBe("Films")
    const rewritten = saidBefore("Movies", "Films")
    expect(inEveryLanguage({ ...download, name: rewritten }).name).toBe(rewritten)
  })
})
