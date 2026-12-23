import { describe, expect, it } from "@effect/vitest"
import { builtInFlows } from "@quai/api"
import { FlowStore } from "@quai/domain/flows/FlowStore.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import { Effect, Exit, Option } from "effect"
import { connectedHome, TestApp } from "../testApp.ts"

const pair = (name: string) =>
  Effect.gen(function*() {
    const devices = yield* Devices
    const { code } = yield* devices.createPairingCode
    return Option.getOrThrow(yield* devices.pair({ code, name, apnsEnvironment: "development" })).deviceId
  })

const ids = (flows: ReadonlyArray<{ readonly id: string }>) => flows.map((flow) => flow.id)
const shipped = ids(builtInFlows)

describe("each iPhone's flows", () => {
  it.effect("no iPhone paired: the built-in flows run, for none", () =>
    Effect.gen(function*() {
      yield* connectedHome
      expect(ids(yield* (yield* FlowStore).all)).toEqual(shipped)
    }).pipe(Effect.provide(TestApp)))

  it.effect("a new iPhone gets its own copies of the built-in flows, run by owned ids", () =>
    Effect.gen(function*() {
      const home = yield* connectedHome
      const store = yield* FlowStore
      const mathieu = yield* pair("Mathieu")
      const julie = yield* pair("Julie")
      expect(ids(yield* store.of(mathieu))).toEqual(shipped)
      expect(ids(yield* store.of(julie))).toEqual(shipped)
      expect(home.documents.get(`flows/${julie}/download`)).toMatchObject({ id: "download", builtIn: true })
      expect(ids(yield* store.all).sort()).toEqual(
        [mathieu, julie].flatMap((deviceId) => shipped.map((id) => `${deviceId}:${id}`)).sort()
      )
    }).pipe(Effect.provide(TestApp)))

  it.effect("an iPhone paired before the step was renamed reads Imported, on the label it never changed alone", () =>
    Effect.gen(function*() {
      const home = yield* connectedHome
      const store = yield* FlowStore
      const phone = yield* pair("Mathieu")
      const download = builtInFlows.find((flow) => flow.id === "download")!
      const before = (label: string) => ({
        ...download,
        color: "#123456",
        steps: download.steps.map((step) => step.on === "media.imported" ? { ...step, label } : step)
      })
      const labels = (flows: ReadonlyArray<typeof download>, id: string) =>
        flows.find((flow) => flow.id === id || flow.id === `${phone}:${id}`)!.steps.map((step) => step.label)

      // Seeded first: what follows is what it kept since.
      yield* store.of(phone)
      // As shipped before: its other edits are kept, for the app and for the engine.
      home.documents.set(`flows/${phone}/download`, before("Importing"))
      // The same words on a flow of its own, and on another step: left as they are.
      home.documents.set(`flows/${phone}/anime`, { ...before("Importing"), id: "anime", name: "Anime", builtIn: false })
      const mine = yield* store.of(phone)
      expect(labels(mine, "download")).toEqual(["Searching", "Downloading", "Imported", "Ready to watch"])
      expect(mine.find((flow) => flow.id === "download")!.color).toBe("#123456")
      expect(labels(yield* store.all, "download")).toEqual(["Searching", "Downloading", "Imported", "Ready to watch"])
      expect(labels(mine, "anime")).toContain("Importing")

      // A label it chose is its own.
      home.documents.set(`flows/${phone}/download`, before("Copying"))
      expect(labels(yield* store.of(phone), "download")).toContain("Copying")
    }).pipe(Effect.provide(TestApp)))

  it.effect("the home's flows from before, and the choices each iPhone made on them, aren't carried over", () =>
    Effect.gen(function*() {
      const home = yield* connectedHome
      const store = yield* FlowStore
      const devices = yield* Devices
      const phone = yield* pair("Mathieu")
      // What a Quai Home kept before flows were per iPhone: the home's flows, edited or added, and
      // each iPhone's choices on them in its preferences; no iPhone seeded yet.
      for (const key of [...home.documents.keys()].filter((key) => key.startsWith("flows"))) {
        home.documents.delete(key)
      }
      const download = builtInFlows.find((flow) => flow.id === "download")!
      home.documents.set("flows/download", { ...download, color: "#123456" })
      home.documents.set("flows/anime", { ...download, id: "anime", name: "Anime", builtIn: false })
      const document = home.documents.get(`devices/${phone}`) as { preferences: object }
      home.documents.set(`devices/${phone}`, {
        ...document,
        preferences: {
          ...document.preferences,
          seerrUserId: 7,
          flows: { download: { enabled: false, hiddenSteps: [1] } }
        }
      })

      const flows = yield* store.of(phone)
      expect(ids(flows)).toEqual(shipped)
      expect(flows.find((flow) => flow.id === "download")).toEqual(download)
      expect([...home.documents.keys()].filter((key) => key.startsWith("flows/")).sort()).toEqual(
        shipped.map((id) => `flows/${phone}/${id}`).sort()
      )
      // The iPhone's other preferences still read.
      expect((yield* devices.preferences(phone)).seerrUserId).toBe(7)

      // Seeded once: a built-in flow it deletes stays deleted, until its reset.
      expect(yield* store.remove(phone, "today")).toBe(true)
      expect(ids(yield* store.of(phone))).not.toContain("today")
      expect(yield* store.remove(phone, "today")).toBe(false)
      expect(Option.isSome(yield* store.reset(phone, "today"))).toBe(true)
      expect(ids(yield* store.of(phone))).toEqual(shipped)
    }).pipe(Effect.provide(TestApp)))

  it.effect("saves, deletes and resets only the iPhone's own; a removed iPhone's flows go with it", () =>
    Effect.gen(function*() {
      const home = yield* connectedHome
      const store = yield* FlowStore
      const mathieu = yield* pair("Mathieu")
      const julie = yield* pair("Julie")
      const download = builtInFlows.find((flow) => flow.id === "download")!
      const anime = yield* store.save(mathieu, { ...download, id: "anime", name: "Anime", builtIn: true })
      expect(anime.builtIn).toBe(false)
      // A built-in flow changed stays built in, whatever the app sends: reset brings it back.
      const changed = yield* store.save(mathieu, { ...download, name: "Downloads", builtIn: false })
      expect(changed.builtIn).toBe(true)
      expect(ids(yield* store.of(julie))).not.toContain("anime")
      expect(yield* store.remove(julie, "anime")).toBe(false)
      expect(Option.isNone(yield* store.reset(julie, "anime"))).toBe(true)
      expect(ids(yield* store.of(mathieu))).toContain("anime")
      const invalid = yield* Effect.exit(store.save(mathieu, { ...download, id: "Not/A key" }))
      expect(Exit.isFailure(invalid)).toBe(true)

      yield* store.forget(mathieu)
      expect([...home.documents.keys()].filter((key) => key.includes(mathieu))).toEqual([`devices/${mathieu}`])
      expect(ids(yield* store.of(julie))).toEqual(shipped)
    }).pipe(Effect.provide(TestApp)))
})
