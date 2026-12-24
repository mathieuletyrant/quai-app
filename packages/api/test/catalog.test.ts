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
    expect(flowProblem({ ...download, steps })).toBe("Two steps start on the same event.")
    expect(flowProblem({ ...download, endOn: download.steps[0]!.on })).toBe("The end event is also a step's event.")
  })

  it("a one-step flow needs a way to end", () => {
    const playback = builtInFlows.find((flow) => flow.id === "playback")!
    const { endOn: _end, expireAfterMinutes: _expire, ...endless } = playback
    expect(flowProblem(endless)).toBe("A one-step flow needs an end event or an end after no news.")
  })
})

describe("request flows", () => {
  it("never end after no news: a request pending for days would start again every day", () => {
    const request = builtInFlows.find((flow) => flow.id === "request")!
    expect(flowProblem(request)).toBeNull()
    expect(flowProblem({ ...request, expireAfterMinutes: 1440 })).toMatch(/not after no news/)
  })
})

describe("the catalogs", () => {
  it("name every event and every action once: subjectOf and actionSubject find each", () => {
    expect(catalog.map((event) => event.type).sort()).toEqual([...EventType.literals].sort())
    expect(actionCatalog.map((action) => action.type).sort()).toEqual([...ActionType.literals].sort())
  })
})
