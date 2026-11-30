import { describe, expect, it } from "@effect/vitest"
import type { DeviceId } from "@quai/api"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { FlowStore } from "@quai/domain/flows/FlowStore.ts"
import { ownedFlowId } from "@quai/domain/flows/Owned.ts"
import { testScript } from "@quai/domain/flows/TestScript.ts"
import { Devices } from "@quai/domain/home/Devices.ts"
import { Integrations } from "@quai/domain/integrations/Integration.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Apns } from "@quai/domain/push/Apns.ts"
import { Notifier } from "@quai/domain/push/Notifier.ts"
import { Effect, Fiber, Layer, Redacted } from "effect"
import { TestClock } from "effect/testing"
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto"
import { makeApns } from "../../src/push/ApnsClient.ts"
import { cloud, makeFakeHome } from "../fakeHome.ts"
import { download, ev } from "../flows/helpers.ts"
import { fakeApns } from "./fakeApns.ts"

/** The Cloud on a connected fake home, pushing through `apns`. */
const onHome = (apns: Apns["Service"]) =>
  cloud(Layer.succeed(Integrations, [])).pipe(Layer.provide(Layer.succeed(Apns, apns)))

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString()

const pairPhone = (name: string, apnsEnvironment: "development" | "production", pushToStartToken: string) =>
  Effect.gen(function*() {
    const devices = yield* Devices
    const { code } = yield* devices.createPairingCode
    const paired = yield* devices.pair({ code, name, apnsEnvironment, pushToStartToken })
    if (paired._tag === "None") return yield* Effect.die("pairing failed")
    return paired.value.deviceId
  })

const severance = { kind: "media" as const, key: "series:tvdb:2", title: "Severance", mediaType: "series" as const }
const alien = { kind: "media" as const, key: "movie:tmdb:3", title: "Alien", mediaType: "movie" as const }
const heat = { kind: "media" as const, key: "movie:tmdb:4", title: "Heat", mediaType: "movie" as const }
const tv = { kind: "playback" as const, key: "playback:s1:i1", title: "Dune", device: "TV Salon" }

/** A flow test's activity, as an iPhone's Test button plays its own flow. */
const testActivityOf = (phone: DeviceId) =>
  testScript({ ...download, id: ownedFlowId(phone, "download") }, 0, "1")[0]!.push.activity

/** An activity's key: its iPhone's flow, and its subject. */
const keyOf = (phone: DeviceId, flowId: string, subjectKey: string) => `${ownedFlowId(phone, flowId)}|${subjectKey}`

/** Runs `body` on a connected fake home whose pushes go to a fake APNs, at time 0. */
const withApns = <A, E, R>(body: (dev: Effect.Success<typeof fakeApns>) => Effect.Effect<A, E, R>) =>
  Effect.gen(function*() {
    const dev = yield* fakeApns
    const apns = yield* makeApns(
      { keyPem: Redacted.make(keyPem), keyId: "K", teamId: "T", topic: "com.mathieuletyrant.quai" },
      { development: dev.url, production: dev.url }
    )
    return yield* Effect.gen(function*() {
      yield* Effect.flatMap(makeFakeHome(), (home) => home.connect)
      return yield* body(dev)
    }).pipe(Effect.provide(onHome(apns)))
  }).pipe(Effect.scoped)

/** The iPhone reports an activity's token, and the route catches it up. */
const tokenCameFor = (phone: DeviceId) => (key: string, token: string) =>
  Effect.gen(function*() {
    yield* (yield* Devices).setActivityToken(phone, key, token)
    yield* (yield* Notifier).catchUp(phone, key, (yield* (yield* Activities).snapshot).activities.get(key))
  })

const journalTexts = Effect.map(
  Effect.flatMap(Effect.service(Journal), (journal) => journal.since(undefined)),
  (tail) => tail.entries.map((entry) => entry.text)
)

describe("push to APNs", () => {
  it.effect("start goes to every push-to-start token, updates to the activity's token, on each iPhone's server", () =>
    Effect.gen(function*() {
      const dev = yield* fakeApns
      const prod = yield* fakeApns
      const apns = yield* makeApns(
        { keyPem: Redacted.make(keyPem), keyId: "KEY123", teamId: "TEAM456", topic: "com.mathieuletyrant.quai" },
        { development: dev.url, production: prod.url }
      )
      yield* Effect.gen(function*() {
        yield* Effect.flatMap(makeFakeHome(), (home) => home.connect)
        const mathieu = yield* pairPhone("Mathieu", "development", "pts-mathieu")
        yield* pairPhone("Julie", "production", "pts-julie")
        const engine = yield* Activities
        const notifier = yield* Notifier
        const devices = yield* Devices

        yield* notifier.send(yield* engine.handle(ev.added()))
        expect(dev.hits.map((hit) => hit.path)).toEqual(["/3/device/pts-mathieu"])
        expect(prod.hits.map((hit) => hit.path)).toEqual(["/3/device/pts-julie"])

        const start = dev.hits[0]!
        expect(start.headers["apns-push-type"]).toBe("liveactivity")
        expect(start.headers["apns-topic"]).toBe("com.mathieuletyrant.quai.push-type.liveactivity")
        expect(start.headers["apns-priority"]).toBe("10")
        expect(start.body.aps).toMatchObject({
          event: "start",
          "attributes-type": "QuaiActivityAttributes",
          attributes: {
            key: keyOf(mathieu, "download", "movie:tmdb:1"),
            flowId: "download",
            title: "Dune",
            color: "#FFC230"
          },
          "content-state": { step: 0, tone: "active" },
          alert: { title: "Dune", body: "Searching" }
        })

        // The provider token is a valid ES256 JWT from our key.
        const [header, claims, signature] = String(start.headers["authorization"]).replace("bearer ", "").split(".")
        expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY123" })
        expect(JSON.parse(Buffer.from(claims!, "base64url").toString()).iss).toBe("TEAM456")
        expect(verify("sha256", Buffer.from(`${header}.${claims}`), {
          key: createPublicKey(privateKey),
          dsaEncoding: "ieee-p1363"
        }, Buffer.from(signature!, "base64url"))).toBe(true)

        // Only Mathieu's iPhone reported the activity's token: only it gets the update.
        yield* devices.setActivityToken(mathieu, keyOf(mathieu, "download", "movie:tmdb:1"), "act-mathieu")
        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        expect(dev.hits[1]!.path).toBe("/3/device/act-mathieu")
        expect(dev.hits[1]!.body.aps).toMatchObject({ event: "update", "content-state": { step: 1 } })
        expect(prod.hits).toHaveLength(1)

        // Progress goes at high priority too: low priority let iOS hold updates back.
        yield* TestClock.adjust("20 seconds")
        yield* notifier.send(yield* engine.handle(ev.progress(0.5, "h")))
        expect(dev.hits[2]!.headers["apns-priority"]).toBe("10")

        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(dev.hits[3]!.body.aps.event).toBe("end")
        expect(dev.hits[3]!.body.aps["dismissal-date"] - dev.hits[3]!.body.aps.timestamp).toBe(15 * 60)
      }).pipe(Effect.provide(onHome(apns)))
    }).pipe(Effect.scoped))

  // A grab imported 34 s later: the iPhone hadn't reported the activity's token yet, so the
  // update and the end had nowhere to go, and the activity stayed on "Downloading".
  it.effect("an iPhone's flow pushes to that iPhone only: one without the flow gets nothing", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const mathieu = yield* pairPhone("Mathieu", "development", "pts-mathieu")
        const julie = yield* pairPhone("Julie", "development", "pts-julie")
        const flows = yield* FlowStore
        const engine = yield* Activities
        const notifier = yield* Notifier
        // Julie wants no download flow; Mathieu keeps his.
        yield* flows.remove(julie, "download")

        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        expect(dev.hits.map((hit) => hit.path)).toEqual(["/3/device/pts-mathieu"])
        const running = [...(yield* engine.snapshot).activities.keys()]
        expect(running).toEqual([keyOf(mathieu, "download", "movie:tmdb:1")])

        // Julie's own flow for movies: her own activity on the same title, pushed to her only.
        const download = (yield* flows.of(mathieu)).find((flow) => flow.id === "download")!
        yield* flows.save(julie, { ...download, id: "movies", name: "Movies", color: "#00FF00" })
        yield* notifier.send(yield* engine.handle(ev.grabbed("h2")))
        expect([...(yield* engine.snapshot).activities.keys()].sort()).toEqual(
          [keyOf(mathieu, "download", "movie:tmdb:1"), keyOf(julie, "movies", "movie:tmdb:1")].sort()
        )
        const julies = dev.hits.filter((hit) => hit.path === "/3/device/pts-julie")
        expect(julies).toHaveLength(1)
        expect(julies[0]!.body.aps.attributes).toMatchObject({
          key: keyOf(julie, "movies", "movie:tmdb:1"),
          flowId: "movies",
          color: "#00FF00"
        })
      })
    ))

  it.effect("an activity of no iPhone's starts nothing; its end closes a Live Activity shown from before", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        // Run before any iPhone was paired (or the home's, before flows were each iPhone's).
        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        const phone = yield* pairPhone("Mathieu", "development", "pts-mathieu")
        yield* (yield* Devices).setActivityToken(phone, "download|movie:tmdb:1", "act-old")
        expect(dev.hits).toEqual([])

        // The iPhone's own flow takes the title over; the old Live Activity ends, quietly.
        yield* notifier.send(yield* engine.tick())
        expect(dev.hits.map((hit) => [hit.path, hit.body.aps.event])).toEqual([["/3/device/act-old", "end"]])
        expect([...(yield* engine.snapshot).activities.keys()]).toEqual([keyOf(phone, "download", "movie:tmdb:1")])
      })
    ))

  it.effect("catches up an iPhone whose activity token came after the changes it missed", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const phone = yield* pairPhone("Mathieu", "development", "pts-1")
        const engine = yield* Activities
        const notifier = yield* Notifier
        const catchUp = tokenCameFor(phone)

        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        yield* TestClock.adjust("34 seconds")
        yield* notifier.send(yield* engine.handle(ev.imported()))
        expect(dev.hits.map((hit) => hit.body.aps.event)).toEqual(["start"])
        expect(yield* journalTexts).toContain(
          "Download: Dune is now “Importing” · not pushed to 1 iPhone: no activity token yet"
        )

        // Running: the token brings the step it is on now, stamped with when it got there, so a
        // newer push sent meanwhile wins on the iPhone.
        yield* TestClock.adjust("10 seconds")
        yield* catchUp(keyOf(phone, "download", "movie:tmdb:1"), "act-1")
        expect(dev.hits[1]!.path).toBe("/3/device/act-1")
        expect(dev.hits[1]!.body.aps).toMatchObject({
          event: "update",
          timestamp: 34,
          "content-state": { step: 2, tone: "active" }
        })

        // Ended before its token came: it ends on the iPhone, gone when the flow's linger is over.
        yield* notifier.send(yield* engine.handle(ev.grabbed("s", severance)))
        yield* notifier.send(yield* engine.handle(ev.available(severance)))
        expect(dev.hits).toHaveLength(3)
        yield* TestClock.adjust("5 minutes")
        yield* catchUp(keyOf(phone, "download", "series:tvdb:2"), "act-2")
        expect(dev.hits[3]!.path).toBe("/3/device/act-2")
        expect(dev.hits[3]!.body.aps).toMatchObject({
          event: "end",
          timestamp: 44,
          "dismissal-date": 44 + 15 * 60,
          "content-state": { step: 3, tone: "done" }
        })
      })
    ))

  // The incident: the token came when the app opened, two hours after the end. The engine had
  // forgotten the activity; the iPhone still showed "Downloading".
  it.effect("ends at once an activity whose token came after the engine forgot it", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const phone = yield* pairPhone("Mathieu", "development", "pts-1")
        const engine = yield* Activities
        const notifier = yield* Notifier
        const catchUp = tokenCameFor(phone)

        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        yield* notifier.send(yield* engine.handle(ev.available()))
        yield* TestClock.adjust("2 hours")
        yield* notifier.send(yield* engine.tick())
        expect((yield* engine.snapshot).activities.size).toBe(0)

        yield* catchUp(keyOf(phone, "download", "movie:tmdb:1"), "act-late")
        expect(dev.hits[1]!.path).toBe("/3/device/act-late")
        expect(dev.hits[1]!.body.aps).toMatchObject({
          event: "end",
          timestamp: 7200,
          "dismissal-date": 7200,
          "content-state": { step: 3, tone: "done" }
        })
        expect(yield* journalTexts).toContain(
          "Download: an activity already over ended on Mathieu, its token came late"
        )

        // A flow test's activity is never the engine's; an unknown flow, or no flow at all, ends nothing.
        yield* catchUp(keyOf(phone, "download", "test:123"), "act-test")
        yield* catchUp(keyOf(phone, "gone-flow", "movie:tmdb:1"), "act-gone")
        yield* catchUp("download|movie:tmdb:1", "act-unowned")
        yield* catchUp("no-bar", "act-bar")
        expect(dev.hits).toHaveLength(2)
      })
    ))

  it.effect("a quiet iPhone starts no download Live Activity: it's notified once ready", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const quiet = yield* pairPhone("Mathieu", "development", "pts-quiet")
        const awake = yield* pairPhone("Julie", "development", "pts-awake")
        const devices = yield* Devices
        yield* devices.update(quiet, { quiet: true, notificationToken: "note-quiet" })
        yield* devices.update(awake, { notificationToken: "note-awake" })
        const engine = yield* Activities
        const notifier = yield* Notifier

        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        expect(dev.hits.map((hit) => hit.path)).toEqual(["/3/device/pts-awake"])
        yield* devices.setActivityToken(awake, keyOf(awake, "download", "movie:tmdb:1"), "act-awake")
        yield* notifier.send(yield* engine.handle(ev.imported()))
        yield* notifier.send(yield* engine.handle(ev.available()))

        const to = (token: string) => dev.hits.filter((hit) => hit.path === `/3/device/${token}`)
        expect(to("act-awake").map((hit) => hit.body.aps.event)).toEqual(["update", "end"])
        const [ready] = to("note-quiet")
        expect(ready!.headers["apns-push-type"]).toBe("alert")
        expect(ready!.body.aps).toMatchObject({
          alert: { title: "Dune", body: "Ready to watch" },
          "thread-id": "ready.download"
        })
        expect(dev.hits).toHaveLength(4)
        // Each iPhone's flow is its own activity, journaled on its own.
        expect(yield* journalTexts).toEqual(expect.arrayContaining([
          "Download: Dune started, “Downloading” · pushed to 1 iPhone",
          "Download: Dune started, “Downloading” · 1 iPhone quiet",
          "Download: Dune ended, “Ready to watch” · pushed to 1 iPhone",
          "Download: Dune ended, “Ready to watch” · 1 iPhone notified it's ready"
        ]))

        // Quiet is for downloads: a playback still shows.
        yield* notifier.send(yield* engine.handle({ type: "playback.started", subject: tv, values: { paused: false } }))
        expect(dev.hits.slice(4).map((hit) => hit.path).sort()).toEqual(["/3/device/pts-awake", "/3/device/pts-quiet"])

        // A flow test shows on a quiet iPhone: its user asked for it.
        const before = dev.hits.length
        yield* notifier.sendTo(quiet, [{ _tag: "Start", activity: testActivityOf(quiet) }])
        expect(dev.hits[before]!.path).toBe("/3/device/pts-quiet")
      })
    ))

  it.effect("an activity shown before the iPhone went quiet goes on to its end", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const phone = yield* pairPhone("Mathieu", "development", "pts-1")
        const devices = yield* Devices
        yield* devices.update(phone, { notificationToken: "note-1" })
        const engine = yield* Activities
        const notifier = yield* Notifier

        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        yield* devices.setActivityToken(phone, keyOf(phone, "download", "movie:tmdb:1"), "act-1")
        yield* devices.update(phone, { quiet: true })
        yield* notifier.send(yield* engine.handle(ev.imported()))
        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(dev.hits.map((hit) => [hit.path, hit.body.aps.event])).toEqual([
          ["/3/device/pts-1", "start"],
          ["/3/device/act-1", "update"],
          ["/3/device/act-1", "end"]
        ])
      })
    ))

  // Whatever kept the end from the iPhone, the download being ready still reaches it.
  it.effect("a download ready on an iPhone whose Live Activity can't end is notified", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const phone = yield* pairPhone("Mathieu", "development", "pts-1")
        const devices = yield* Devices
        yield* devices.update(phone, { notificationToken: "note-1" })
        const engine = yield* Activities
        const notifier = yield* Notifier

        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(dev.hits.map((hit) => hit.path)).toEqual(["/3/device/pts-1", "/3/device/note-1"])
      })
    ))

  it.effect("no ready notification for an end the iPhone got, one swiped away, a flow turned off, or a download that didn't finish", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const phone = yield* pairPhone("Mathieu", "development", "pts-1")
        const devices = yield* Devices
        yield* devices.update(phone, { notificationToken: "note-1" })
        const engine = yield* Activities
        const notifier = yield* Notifier
        const notified = () => dev.hits.filter((hit) => hit.path === "/3/device/note-1").length

        // The end reached its Live Activity.
        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        yield* devices.setActivityToken(phone, keyOf(phone, "download", "movie:tmdb:1"), "act-1")
        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(notified()).toBe(0)

        // Swiped away: its user doesn't want to hear about it.
        yield* notifier.send(yield* engine.handle(ev.grabbed("s", severance)))
        yield* devices.setActivityToken(phone, keyOf(phone, "download", "series:tvdb:2"), "act-2")
        yield* devices.reconcile(phone, [], () => ({ stepIndex: 1, paused: null }))
        yield* notifier.send(yield* engine.handle(ev.available(severance)))
        expect(notified()).toBe(0)

        // The release left the client before its import: not ready.
        yield* notifier.send(yield* engine.handle(ev.grabbed("x", alien)))
        yield* notifier.send(yield* engine.handle({ type: "download.removed", downloadId: "x" }))
        expect(notified()).toBe(0)

        // This iPhone turned its download flow off.
        yield* (yield* FlowStore).save(phone, { ...download, enabled: false })
        yield* notifier.send(yield* engine.handle(ev.grabbed("y", heat)))
        yield* notifier.send(yield* engine.handle(ev.available(heat)))
        expect(notified()).toBe(0)
      })
    ))

  it.live("forgets a token APNs says is gone", () =>
    Effect.gen(function*() {
      const dev = yield* fakeApns
      const apns = yield* makeApns(
        { keyPem: Redacted.make(keyPem), keyId: "K", teamId: "T", topic: "com.mathieuletyrant.quai" },
        { development: dev.url, production: dev.url }
      )
      yield* Effect.gen(function*() {
        yield* Effect.flatMap(makeFakeHome(), (home) => home.connect)
        yield* pairPhone("Old iPhone", "development", "dead-token")
        const engine = yield* Activities
        yield* (yield* Notifier).send(yield* engine.handle(ev.added()))
        expect(dev.hits).toHaveLength(1)
        expect(yield* (yield* Devices).startRecipients).toEqual([])
      }).pipe(Effect.provide(onHome(apns)))
    }).pipe(Effect.scoped))

  it.effect("tries a push APNs never answers once more on a new connection, then gives up and reconnects for the next one", () =>
    Effect.gen(function*() {
      const dev = yield* fakeApns
      const apns = yield* makeApns(
        { keyPem: Redacted.make(keyPem), keyId: "K", teamId: "T", topic: "com.mathieuletyrant.quai" },
        { development: dev.url, production: dev.url }
      )
      const push = (deviceToken: string) =>
        apns.send({ environment: "development", deviceToken, body: {}, priority: 10 })
      const stuck = yield* Effect.forkChild(push("silent-token"))
      yield* untilReal(() => dev.hits.length === 1)
      yield* TestClock.adjust("10 seconds")
      // The first connection is dropped and the push sent again on a second one.
      yield* untilReal(() => dev.hits.length === 2)
      expect(dev.connections()).toBe(2)
      expect(stuck.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust("10 seconds")
      const error = yield* Effect.flip(Fiber.join(stuck))
      expect(error.reason).toBe("no answer within 10 s")
      yield* push("live-token")
      expect(dev.hits).toHaveLength(3)
      expect(dev.connections()).toBe(3)
    }).pipe(Effect.scoped))

  it.effect("opens a new connection for a push after 5 idle minutes, and reuses a busy one", () =>
    Effect.gen(function*() {
      const dev = yield* fakeApns
      const apns = yield* makeApns(
        { keyPem: Redacted.make(keyPem), keyId: "K", teamId: "T", topic: "com.mathieuletyrant.quai" },
        { development: dev.url, production: dev.url }
      )
      const push = apns.send({ environment: "development", deviceToken: "live-token", body: {}, priority: 10 })
      yield* push
      yield* TestClock.adjust("4 minutes")
      yield* push
      expect(dev.connections()).toBe(1)
      yield* TestClock.adjust("5 minutes")
      yield* push
      expect(dev.hits).toHaveLength(3)
      expect(dev.connections()).toBe(2)
    }).pipe(Effect.scoped))
})

/** Waits, in real time, for the fake server to see what a forked send did. */
const untilReal = (done: () => boolean): Effect.Effect<void> =>
  done() ? Effect.void : Effect.callback<void>((resume) => void setTimeout(() => resume(Effect.void), 5)).pipe(
    Effect.andThen(() => untilReal(done))
  )
