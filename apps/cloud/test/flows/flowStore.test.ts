import { describe, expect, it } from "@effect/vitest"
import { builtInFlows, inLanguage } from "@quai/api"
import { FlowStore, followingChosenViewers } from "@quai/domain/flows/FlowStore.ts"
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

describe("the viewers an app from before chose for its whole iPhone", () => {
  const chosen = { names: ["Admin"], notNamed: false }
  const playback = builtInFlows.find((flow) => flow.id === "playback")!
  const download = builtInFlows.find((flow) => flow.id === "download")!

  it("are a playback flow's while it names none; another flow, or one with its own, is as it is", () => {
    expect(followingChosenViewers(playback, chosen).filter).toEqual({ viewers: chosen })
    expect(followingChosenViewers(download, chosen)).toBe(download)
    expect(followingChosenViewers(playback, undefined)).toBe(playback)
    const own = { ...playback, filter: { players: ["TV"], viewers: { names: [], notNamed: false } } }
    expect(followingChosenViewers(own, chosen)).toBe(own)
    // Its players stay beside them.
    expect(followingChosenViewers({ ...playback, filter: { players: ["TV"] } }, chosen).filter).toEqual({
      players: ["TV"],
      viewers: chosen
    })
  })

  it.effect("the engine follows them, and they become the flows' own, no longer the preferences'", () =>
    Effect.gen(function*() {
      const home = yield* connectedHome
      const store = yield* FlowStore
      const devices = yield* Devices
      const phone = yield* pair("Mathieu")
      const other = yield* pair("Julie")
      yield* store.save(phone, {
        ...playback,
        id: "tv",
        builtIn: false,
        filter: { viewers: { names: ["Guest"], notNamed: true } }
      })
      const preferences = yield* devices.preferences(phone)
      yield* devices.setPreferences(phone, { ...preferences, viewers: chosen })
      const viewersOf = (id: string) =>
        Effect.map(store.all, (flows) => flows.find((flow) => flow.id === id)?.filter.viewers)
      // Followed by the engine while they are the preferences': the stored flow names none.
      expect(yield* viewersOf(`${phone}:playback`)).toEqual(chosen)
      expect(yield* viewersOf(`${other}:playback`)).toBeUndefined()
      expect(home.documents.get(`flows/${phone}/playback`)).toMatchObject({ filter: {} })

      yield* store.ownViewers(phone)
      expect(home.documents.get(`flows/${phone}/playback`)).toMatchObject({ filter: { viewers: chosen } })
      // The flow with its own keeps them; the other flows, and the other iPhone's, are untouched.
      expect(home.documents.get(`flows/${phone}/tv`)).toMatchObject({
        filter: { viewers: { names: ["Guest"], notNamed: true } }
      })
      expect(home.documents.get(`flows/${phone}/download`)).toMatchObject({ filter: { mediaType: "any" } })
      expect(home.documents.get(`flows/${other}/playback`)).toMatchObject({ filter: {} })
      expect(yield* devices.preferences(phone)).toEqual(preferences)
      expect(yield* viewersOf(`${phone}:playback`)).toEqual(chosen)
      // None chosen: nothing to move, nothing changed.
      yield* store.ownViewers(other)
      expect(home.documents.get(`flows/${other}/playback`)).toMatchObject({ filter: {} })
    }).pipe(Effect.provide(TestApp)))
})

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

  it.effect("an iPhone paired before Downloaded reads its Importing step on it, where it kept the step as shipped", () =>
    Effect.gen(function*() {
      const home = yield* connectedHome
      const store = yield* FlowStore
      const phone = yield* pair("Mathieu")
      const download = builtInFlows.find((flow) => flow.id === "download")!
      type Step = typeof download.steps[number]
      const before = (change: (step: Step) => Step = (step) => step) => ({
        ...download,
        color: "#123456",
        steps: download.steps.map((step) => step.id === "importing" ? change({ ...step, on: "media.imported" }) : step)
      })
      const events = (flows: ReadonlyArray<typeof download>, id: string) =>
        flows.find((flow) => flow.id === id || flow.id === `${phone}:${id}`)!.steps.map((step) => step.on)
      const shippedEvents = download.steps.map((step) => step.on)
      const beforeEvents = before().steps.map((step) => step.on)
      // Seeded first: what follows is what it kept since.
      yield* store.of(phone)

      // As shipped before: its other edits are kept, for the app and for the engine.
      home.documents.set(`flows/${phone}/download`, before())
      // The same step in a flow of its own: left as it is.
      home.documents.set(`flows/${phone}/anime`, { ...before(), id: "anime", name: "Anime", builtIn: false })
      const mine = yield* store.of(phone)
      expect(events(mine, "download")).toEqual(shippedEvents)
      expect(mine.find((flow) => flow.id === "download")!.color).toBe("#123456")
      expect(events(yield* store.all, "download")).toEqual(shippedEvents)
      expect(events(mine, "anime")).toEqual(beforeEvents)

      // A step it renamed is its own.
      home.documents.set(`flows/${phone}/download`, before((step) => ({ ...step, label: "Copying" })))
      expect(events(yield* store.of(phone), "download")).toEqual(beforeEvents)

      // Last, it ends the activity once imported: that stays.
      const cut = before()
      home.documents.set(`flows/${phone}/download`, { ...cut, steps: cut.steps.slice(0, 3) })
      expect(events(yield* store.of(phone), "download")).toEqual(beforeEvents.slice(0, 3))

      // Downloaded already a step of it: nothing to move.
      const both = before()
      home.documents.set(`flows/${phone}/download`, {
        ...both,
        steps: [
          ...both.steps.slice(0, 2),
          { ...both.steps[2]!, id: "downloaded", on: "media.downloaded" },
          ...both.steps.slice(2)
        ]
      })
      expect(events(yield* store.of(phone), "download")).toEqual([
        "media.added",
        "media.grabbed",
        "media.downloaded",
        "media.imported",
        "media.available"
      ])
    }).pipe(Effect.provide(TestApp)))

  it.effect("a Today's releases flow kept from when it was one is deleted, its other flows as they were", () =>
    Effect.gen(function*() {
      const home = yield* connectedHome
      const store = yield* FlowStore
      const phone = yield* pair("Mathieu")
      yield* store.of(phone)
      const today = {
        id: "today",
        name: "Today's releases",
        builtIn: true,
        enabled: true,
        color: "#4FC3F7",
        icon: "calendar",
        subject: "day",
        filter: { startsAt: "18:00" },
        steps: [{ id: "today", label: "Today", icon: "calendar", on: "releases.today", show: { list: true } }],
        endOn: "releases.dayOver",
        lingerMinutes: 15
      }
      home.documents.set(`flows/${phone}/today`, today)
      home.documents.set(`flows/${phone}/evening`, { ...today, id: "evening", builtIn: false })
      expect(ids(yield* store.of(phone))).toEqual(shipped)
      expect([...home.documents.keys()].filter((key) => key.startsWith("flows/")).sort()).toEqual(
        shipped.map((id) => `flows/${phone}/${id}`).sort()
      )
      // It isn't one to bring back.
      expect(Option.isNone(yield* store.reset(phone, "today"))).toBe(true)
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
      expect(yield* store.remove(phone, "request")).toBe(true)
      expect(ids(yield* store.of(phone))).not.toContain("request")
      expect(yield* store.remove(phone, "request")).toBe(false)
      expect(Option.isSome(yield* store.reset(phone, "request"))).toBe(true)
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
      const why = yield* Effect.flip(store.save(mathieu, { ...download, id: "Not/A key" }))
      expect(why).toMatchObject({
        _tag: "InvalidFlow",
        message: "A flow id is lowercase letters, digits, dots, dashes or underscores."
      })
      expect(inLanguage(why.message, "fr")).toBe(
        "L'identifiant d'un flux se compose de lettres minuscules, de chiffres, de points, de tirets ou de tirets bas."
      )

      yield* store.forget(mathieu)
      expect([...home.documents.keys()].filter((key) => key.includes(mathieu))).toEqual([`devices/${mathieu}`])
      expect(ids(yield* store.of(julie))).toEqual(shipped)
    }).pipe(Effect.provide(TestApp)))
})
