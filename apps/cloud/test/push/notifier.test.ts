import { describe, expect, it } from "@effect/vitest"
import { type DeviceId, inLanguage, isSaid } from "@quai/api"
import { Activities } from "@quai/domain/flows/Activities.ts"
import { FlowStore } from "@quai/domain/flows/FlowStore.ts"
import { ownedFlowId } from "@quai/domain/flows/Owned.ts"
import { testScript } from "@quai/domain/flows/TestScript.ts"
import { Devices, type OpenedChannel } from "@quai/domain/home/Devices.ts"
import { HomeDocuments } from "@quai/domain/home/HomeLink.ts"
import { Integrations } from "@quai/domain/integrations/Integration.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Apns, ApnsError } from "@quai/domain/push/Apns.ts"
import { Channels, isDue } from "@quai/domain/push/Channels.ts"
import { activityNote, heldEndsKey, Notifier, type Reach, refusedPushText } from "@quai/domain/push/Notifier.ts"
import { Effect, Fiber, Layer, Option, Redacted } from "effect"
import { TestClock } from "effect/testing"
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto"
import { makeApns } from "../../src/push/ApnsClient.ts"
import { cloud, makeFakeHome, settle } from "../fakeHome.ts"
import { download, ev } from "../flows/helpers.ts"
import { type ApnsHit, fakeApns } from "./fakeApns.ts"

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
const tv = { kind: "playback" as const, key: "playback:s1:i1", title: "Dune", player: "TV Salon" }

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

/**
 * What APNs got, in order, in a few words: `open` and `close <channel>` for channels, `start <token>
 * on <channel>`, `update <channel>` and `end <channel>` for Live Activities, `notify <token>`.
 */
const said = (hits: ReadonlyArray<ApnsHit>) =>
  hits.map((hit) => {
    if (hit.path.endsWith("/channels")) {
      return hit.headers[":method"] === "POST" ? "open" : `close ${String(hit.headers["apns-channel-id"])}`
    }
    if (hit.path.includes("/broadcasts/")) return `${hit.body.aps.event} ${String(hit.headers["apns-channel-id"])}`
    const token = hit.path.split("/").pop()
    return hit.headers["apns-push-type"] === "alert"
      ? `notify ${token}`
      : `${hit.body.aps.event} ${token} on ${hit.body.aps["input-push-channel"]}`
  })

const journalTexts = Effect.map(
  Effect.flatMap(Effect.service(Journal), (journal) => journal.since(undefined)),
  (tail) => tail.entries.map((entry) => inLanguage(entry.text, "en"))
)

describe("push to APNs", () => {
  it.effect("writes each iPhone's Live Activity in its own language: its steps, and what the start shows", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        yield* pairPhone("Mathieu", "development", "pts-mathieu")
        const julie = yield* pairPhone("Julie", "development", "pts-julie")
        yield* (yield* Devices).update(julie, { language: "fr-FR" })
        const engine = yield* Activities
        const notifier = yield* Notifier

        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.grabbed()))
        const startOf = (token: string) => dev.hits.find((hit) => hit.path.endsWith(token))!.body.aps
        const labels = (aps: { attributes: { steps: ReadonlyArray<{ label: string }> } }) =>
          aps.attributes.steps.map((step) => step.label)
        expect(labels(startOf("pts-mathieu"))).toEqual(["Searching", "Downloading", "Importing", "Ready to watch"])
        expect(startOf("pts-mathieu").alert).toEqual({ title: "Dune", body: "Searching" })
        expect(labels(startOf("pts-julie"))).toEqual(["Recherche", "Téléchargement", "Import", "Prêt à regarder"])
        expect(startOf("pts-julie").alert).toEqual({ title: "Dune", body: "Recherche" })
        // Nothing Apple got holds a text in both languages: the updates on each channel neither.
        expect(dev.hits.some((hit) => isSaid(JSON.stringify(hit.body)))).toBe(false)
      })
    ))

  it.effect("starts on a channel of its own, through each iPhone's push-to-start token; updates and the end are broadcast on it", () =>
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

        yield* notifier.send(yield* engine.handle(ev.added()))
        expect(said(dev.hits)).toEqual(["open", "start pts-mathieu on ch-1"])
        expect(said(prod.hits)).toEqual(["open", "start pts-julie on ch-1"])

        const [open, start] = dev.hits
        expect(open!.path).toBe("/1/apps/com.mathieuletyrant.quai/channels")
        expect(open!.body).toEqual({ "message-storage-policy": 1, "push-type": "LiveActivity" })
        expect(start!.headers["apns-push-type"]).toBe("liveactivity")
        expect(start!.headers["apns-topic"]).toBe("com.mathieuletyrant.quai.push-type.liveactivity")
        expect(start!.headers["apns-priority"]).toBe("10")
        expect(start!.body.aps).toMatchObject({
          event: "start",
          "attributes-type": "QuaiActivityAttributes",
          attributes: {
            key: keyOf(mathieu, "download", "movie:tmdb:1"),
            flowId: "download",
            title: "Dune",
            color: "#FFC230"
          },
          "input-push-channel": "ch-1",
          "content-state": { step: 0, tone: "active" },
          alert: { title: "Dune", body: "Searching" }
        })

        // The provider token is a valid ES256 JWT from our key.
        const [header, claims, signature] = String(start!.headers["authorization"]).replace("bearer ", "").split(".")
        expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY123" })
        expect(JSON.parse(Buffer.from(claims!, "base64url").toString()).iss).toBe("TEAM456")
        expect(verify("sha256", Buffer.from(`${header}.${claims}`), {
          key: createPublicKey(privateKey),
          dsaEncoding: "ieee-p1363"
        }, Buffer.from(signature!, "base64url"))).toBe(true)

        // The update needs nothing from the iPhone: it goes on the channel the Live Activity started on.
        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        const update = dev.hits[2]!
        expect(update.path).toBe("/4/broadcasts/apps/com.mathieuletyrant.quai")
        expect(update.headers["apns-channel-id"]).toBe("ch-1")
        expect(update.headers["apns-push-type"]).toBe("liveactivity")
        expect(update.body.aps).toMatchObject({ event: "update", "content-state": { step: 1 } })
        expect(said(prod.hits)).toEqual(["open", "start pts-julie on ch-1", "update ch-1"])

        // Progress goes at high priority too: low priority let iOS hold updates back.
        yield* TestClock.adjust("30 seconds")
        yield* notifier.send(yield* engine.handle(ev.progress(0.5, "h")))
        expect(dev.hits[3]!.headers["apns-priority"]).toBe("10")

        yield* notifier.send(yield* engine.handle(ev.available()))
        const end = dev.hits[4]!
        expect(said([end])).toEqual(["end ch-1"])
        expect(end.body.aps["dismissal-date"] - end.body.aps.timestamp).toBe(15 * 60)

        // The channel closes once the Live Activity is off the screen, the flow's linger later.
        const channels = yield* Channels
        yield* TestClock.adjust("14 minutes")
        yield* channels.sweep
        expect(dev.hits).toHaveLength(5)
        yield* TestClock.adjust("1 minute")
        yield* channels.sweep
        expect(said(dev.hits.slice(5))).toEqual(["close ch-1"])
        expect(dev.channels.size).toBe(0)
        expect(yield* (yield* Devices).channels).toEqual([])
      }).pipe(Effect.provide(onHome(apns)))
    }).pipe(Effect.scoped))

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
        expect(said(dev.hits)).toEqual(["open", "start pts-mathieu on ch-1"])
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
        dev.channels.add("old")
        yield* (yield* Devices).openedChannel(phone, "download|movie:tmdb:1", "old")
        expect(dev.hits).toEqual([])

        // The iPhone's own flow takes the title over; the old Live Activity ends, quietly.
        yield* notifier.send(yield* engine.tick())
        expect(said(dev.hits)).toEqual(["end old"])
        expect([...(yield* engine.snapshot).activities.keys()]).toEqual([keyOf(phone, "download", "movie:tmdb:1")])
      })
    ))

  // 2026-12-01: an episode imported minutes after its grab, before the iPhone had reported the Live
  // Activity's token: the end fell back to the ready notification, and the token, once it came,
  // brought the Live Activity to "Ready to watch" too. On its channel, the end needs no token.
  it.effect("a Live Activity that started gets its end on its channel, however soon: no ready notification beside it", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const phone = yield* pairPhone("Mathieu", "development", "pts-1")
        yield* (yield* Devices).update(phone, { notificationToken: "note-1" })
        const engine = yield* Activities
        const notifier = yield* Notifier

        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        yield* TestClock.adjust("34 seconds")
        yield* notifier.send(yield* engine.handle(ev.imported()))
        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(said(dev.hits)).toEqual(["open", "start pts-1 on ch-1", "update ch-1", "end ch-1"])
        expect(yield* journalTexts).toContain("Download: Dune ended, “Ready to watch” · pushed to 1 iPhone")
      })
    ))

  it.effect("a broadcast on a channel APNs no longer knows forgets it: the download, once ready, is notified", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const phone = yield* pairPhone("Mathieu", "development", "pts-1")
        yield* (yield* Devices).update(phone, { notificationToken: "note-1" })
        const engine = yield* Activities
        const notifier = yield* Notifier

        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        dev.channels.clear()
        yield* notifier.send(yield* engine.handle(ev.imported()))
        expect(yield* (yield* Devices).channels).toEqual([])
        expect(yield* journalTexts).toContain(
          "Apple refused the push to Mathieu: ChannelNotRegistered (its channel is gone: dropped)"
        )

        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(said(dev.hits.slice(3))).toEqual(["notify note-1"])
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
        expect(said(dev.hits)).toEqual(["open", "start pts-awake on ch-1"])
        yield* notifier.send(yield* engine.handle(ev.imported()))
        yield* notifier.send(yield* engine.handle(ev.available()))

        expect(said(dev.hits.slice(2)).sort()).toEqual(["end ch-1", "notify note-quiet", "update ch-1"])
        const ready = dev.hits.find((hit) => hit.path === "/3/device/note-quiet")
        expect(ready!.headers["apns-push-type"]).toBe("alert")
        expect(ready!.body.aps).toMatchObject({
          alert: { title: "Dune", body: "Ready to watch" },
          "thread-id": "ready.download"
        })
        // Each iPhone's flow is its own activity, journaled on its own.
        expect(yield* journalTexts).toEqual(expect.arrayContaining([
          "Download: Dune started, “Downloading” · pushed to 1 iPhone",
          "Download: Dune started, “Downloading” · 1 iPhone quiet",
          "Download: Dune ended, “Ready to watch” · pushed to 1 iPhone",
          "Download: Dune ended, “Ready to watch” · 1 iPhone notified it's ready"
        ]))

        // Quiet is for downloads: a playback still shows.
        const before = dev.hits.length
        yield* notifier.send(yield* engine.handle({ type: "playback.started", subject: tv, values: { paused: false } }))
        const started = said(dev.hits.slice(before)).filter((what) => what.startsWith("start"))
        expect(started.map((what) => what.split(" ")[1]).sort()).toEqual(["pts-awake", "pts-quiet"])

        // A flow test shows on a quiet iPhone: its user asked for it.
        yield* notifier.sendTo(quiet, [{ _tag: "Start", activity: testActivityOf(quiet) }])
        expect(said(dev.hits).at(-1)).toMatch(/^start pts-quiet on ch-\d$/)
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
        yield* devices.update(phone, { quiet: true })
        yield* notifier.send(yield* engine.handle(ev.imported()))
        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(said(dev.hits)).toEqual(["open", "start pts-1 on ch-1", "update ch-1", "end ch-1"])
      })
    ))

  // Whatever kept the Live Activity from starting, the download being ready still reaches the iPhone.
  it.effect("a download ready on an iPhone where its Live Activity never started is notified", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const phone = yield* pairPhone("Mathieu", "development", "dead-1")
        const devices = yield* Devices
        yield* devices.update(phone, { notificationToken: "note-1" })
        const engine = yield* Activities
        const notifier = yield* Notifier

        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        yield* notifier.send(yield* engine.handle(ev.available()))
        // Apple refused the start: its channel closes at once, and nothing is left open.
        expect(said(dev.hits)).toEqual(["open", "start dead-1 on ch-1", "close ch-1", "notify note-1"])
        expect(dev.channels.size).toBe(0)
        expect(yield* devices.channels).toEqual([])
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
        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(notified()).toBe(0)

        // Swiped away: its user doesn't want to hear about it.
        yield* notifier.send(yield* engine.handle(ev.grabbed("s", severance)))
        yield* TestClock.adjust("1 minute")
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
        expect(said(dev.hits)).toEqual(["open", "start dead-token on ch-1", "close ch-1"])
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

describe("channels", () => {
  const opened = (over: Partial<OpenedChannel> = {}): OpenedChannel => ({
    deviceId: "phone" as DeviceId,
    apnsEnvironment: "development",
    channelId: "ch-1",
    activityKey: "download|movie:tmdb:1",
    openedAt: 0,
    closesAt: null,
    ...over
  })

  it("one is due once its Live Activity is over, or older than any Live Activity can be", () => {
    expect(isDue(opened(), 0)).toBe(false)
    expect(isDue(opened({ closesAt: 1_000 }), 999)).toBe(false)
    expect(isDue(opened({ closesAt: 1_000 }), 1_000)).toBe(true)
    expect(isDue(opened(), 12 * 60 * 60_000 - 1)).toBe(false)
    expect(isDue(opened(), 12 * 60 * 60_000)).toBe(true)
  })

  it.effect("one whose end never came closes after 12 hours", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        yield* pairPhone("Mathieu", "development", "pts-1")
        const channels = yield* Channels
        yield* (yield* Notifier).send(yield* (yield* Activities).handle(ev.grabbed("h")))
        yield* TestClock.adjust("11 hours")
        yield* channels.sweep
        expect(dev.channels.size).toBe(1)
        yield* TestClock.adjust("1 hour")
        yield* channels.sweep
        expect(said(dev.hits).at(-1)).toBe("close ch-1")
        expect(yield* (yield* Devices).channels).toEqual([])
      })
    ))

  it.effect("swiped away, its channel closes; one that started under a minute ago isn't taken for swiped away", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const phone = yield* pairPhone("Mathieu", "development", "pts-1")
        const devices = yield* Devices
        const channels = yield* Channels
        yield* (yield* Notifier).send(yield* (yield* Activities).handle(ev.grabbed("h")))
        const swiped = () => ({ stepIndex: 1, paused: null })

        // Apple took the start a moment ago: the iPhone may not show it yet.
        yield* TestClock.adjust("59 seconds")
        yield* devices.reconcile(phone, [], swiped)
        expect((yield* devices.targets(keyOf(phone, "download", "movie:tmdb:1")))[0]).toMatchObject({
          channel: "ch-1",
          dismissed: null
        })

        yield* TestClock.adjust("1 second")
        yield* devices.reconcile(phone, [], swiped)
        expect((yield* devices.targets(keyOf(phone, "download", "movie:tmdb:1")))[0]).toMatchObject({
          channel: null,
          dismissed: { stepIndex: 1, paused: null }
        })
        yield* channels.sweep
        expect(said(dev.hits).at(-1)).toBe("close ch-1")
      })
    ))

  it.effect("an iPhone unpaired has its channels closed", () =>
    withApns((dev) =>
      Effect.gen(function*() {
        const phone = yield* pairPhone("Mathieu", "development", "pts-1")
        yield* pairPhone("Julie", "development", "pts-2")
        yield* (yield* Notifier).send(yield* (yield* Activities).handle(ev.grabbed("h")))
        expect(dev.channels.size).toBe(2)
        yield* (yield* Channels).closeAllOf(phone)
        expect(dev.channels.size).toBe(1)
        expect((yield* (yield* Devices).channels).map((channel) => channel.deviceId)).not.toContain(phone)
      })
    ))

  it.effect("one Apple took a start on, but that the home couldn't keep, is closed at once", () =>
    Effect.gen(function*() {
      const closes: Array<string> = []
      const apns: Apns["Service"] = {
        configured: Effect.succeed(true),
        settings: { configured: true, topic: "com.mathieuletyrant.quai" },
        send: () => Effect.void,
        broadcast: () => Effect.void,
        openChannel: () => Effect.succeed("ch-1"),
        closeChannel: (_environment, channelId) => Effect.sync(() => void closes.push(channelId))
      }
      yield* Effect.gen(function*() {
        const home = yield* makeFakeHome()
        yield* home.connect
        yield* pairPhone("Mathieu", "development", "pts-1")
        const [target] = yield* (yield* Devices).targets("download|movie:tmdb:1")
        // The home goes offline while the start is on its way: the channel can't be written down.
        const started = yield* Effect.exit(
          (yield* Channels).startOn(target!, "download|movie:tmdb:1", () => home.disconnect)
        )
        expect(started._tag).toBe("Failure")
        expect(closes).toEqual(["ch-1"])
      }).pipe(Effect.provide(onHome(apns)))
    }))

  it.effect("APNs opening a channel is tried once: one opened unanswered would never be closed", () =>
    Effect.gen(function*() {
      const dev = yield* fakeApns
      // The fake leaves "/silent" paths unanswered: this topic puts the channels' path there.
      const apns = yield* makeApns(
        { keyPem: Redacted.make(keyPem), keyId: "K", teamId: "T", topic: "silent.app" },
        { development: dev.url, production: dev.url }
      )
      const opening = yield* Effect.forkChild(Effect.flip(apns.openChannel("development")))
      yield* untilReal(() => dev.hits.length === 1)
      yield* TestClock.adjust("10 seconds")
      expect((yield* Fiber.join(opening)).reason).toBe("no answer within 10 s")
      expect(dev.hits).toHaveLength(1)
    }).pipe(Effect.scoped))

  it.effect("one APNs didn't close is tried again at the next sweep", () =>
    Effect.gen(function*() {
      const closes: Array<string> = []
      let refuse = true
      const apns: Apns["Service"] = {
        configured: Effect.succeed(true),
        settings: { configured: true, topic: "com.mathieuletyrant.quai" },
        send: () => Effect.void,
        broadcast: () => Effect.void,
        openChannel: () => Effect.succeed("ch-1"),
        closeChannel: (_environment, channelId) =>
          Effect.suspend(() => {
            closes.push(channelId)
            return refuse
              ? Effect.fail(new ApnsError({ status: 500, reason: "InternalServerError", tokenGone: false }))
              : Effect.void
          })
      }
      yield* Effect.gen(function*() {
        yield* Effect.flatMap(makeFakeHome(), (home) => home.connect)
        const phone = yield* pairPhone("Mathieu", "development", "pts-1")
        const devices = yield* Devices
        const channels = yield* Channels
        yield* devices.openedChannel(phone, "download|movie:tmdb:1", "ch-1")
        yield* devices.closeChannel(phone, "download|movie:tmdb:1", 0)
        yield* channels.sweep
        expect(yield* devices.channels).toHaveLength(1)
        refuse = false
        yield* channels.sweep
        expect(closes).toEqual(["ch-1", "ch-1"])
        expect(yield* devices.channels).toEqual([])
      }).pipe(Effect.provide(onHome(apns)))
    }))
})

/** Waits, in real time, for the fake server to see what a forked send did. */
const untilReal = (done: () => boolean): Effect.Effect<void> =>
  // eslint-disable-next-line no-restricted-globals -- the fake APNs server answers in real time, not on TestClock
  done() ? Effect.void : Effect.callback<void>((resume) => void setTimeout(() => resume(Effect.void), 5)).pipe(
    Effect.andThen(() => untilReal(done))
  )

describe("Apple asks to slow down (TooManyRequests)", () => {
  /** An APNs whose broadcasts Apple refuses with TooManyRequests while `busy()`; each broadcast lands in `sent`. */
  const busyApns = (sent: Array<string>, busy: () => boolean): Apns["Service"] => ({
    configured: Effect.succeed(true),
    settings: { configured: true, topic: "com.mathieuletyrant.quai" },
    send: () => Effect.void,
    broadcast: (request) =>
      Effect.suspend(() => {
        const aps = (request.body as { aps: { event: string; "content-state": { step: number } } }).aps
        sent.push(`${aps.event}:${aps["content-state"].step}`)
        return busy()
          ? Effect.fail(new ApnsError({ status: 429, reason: "TooManyRequests", tokenGone: false }))
          : Effect.void
      }),
    openChannel: () => Effect.succeed("ch-1"),
    closeChannel: () => Effect.void
  })

  /** Runs `body` on a connected fake home with one paired iPhone, pushing through `apns`. */
  const onBusyHome = <A, E, R>(apns: Apns["Service"], body: Effect.Effect<A, E, R>) =>
    Effect.gen(function*() {
      yield* Effect.flatMap(makeFakeHome(), (home) => home.connect)
      yield* pairPhone("Mathieu", "development", "pts-1")
      return yield* body
    }).pipe(Effect.provide(onHome(apns)))

  it.effect("an end Apple refused goes once its wait is over, after the update held meanwhile is replaced by it", () => {
    const sent: Array<string> = []
    let busy = false
    return onBusyHome(
      busyApns(sent, () => busy),
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        busy = true
        yield* notifier.send(yield* engine.handle(ev.imported()))
        // Held: not even tried while Apple waits.
        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(sent).toEqual(["update:1", "update:2"])
        expect(yield* journalTexts).toContain(
          "Download: Dune ended, “Ready to watch” · held back for 1 iPhone: Apple asked to slow down"
        )

        busy = false
        yield* TestClock.adjust("29 seconds")
        yield* notifier.retryHeld
        expect(sent).toEqual(["update:1", "update:2"])
        yield* TestClock.adjust("1 second")
        yield* notifier.retryHeld
        expect(sent).toEqual(["update:1", "update:2", "end:3"])
        // Sent: nothing left to send again.
        yield* TestClock.adjust("10 minutes")
        yield* notifier.retryHeld
        expect(sent).toHaveLength(3)
      })
    )
  })

  const waits = ["30 seconds", "1 minute", "2 minutes", "4 minutes", "5 minutes"] as const

  it.effect("waits twice as long after each refusal, and drops an update after the sixth", () => {
    const sent: Array<string> = []
    return onBusyHome(
      busyApns(sent, () => true),
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        for (const wait of waits) {
          yield* TestClock.adjust(wait)
          yield* notifier.retryHeld
        }
        expect(sent).toHaveLength(6)
        yield* TestClock.adjust("1 hour")
        yield* notifier.retryHeld
        expect(sent).toHaveLength(6)
      })
    )
  })

  it.effect("an end is tried until Apple takes it, however often refused, and the journal says the refusal once", () => {
    const sent: Array<string> = []
    let refusal: ApnsError | null = new ApnsError({ status: 429, reason: "TooManyRequests", tokenGone: false })
    const apns: Apns["Service"] = {
      ...busyApns(sent, () => false),
      broadcast: () =>
        Effect.suspend(() => {
          sent.push("end")
          return refusal === null ? Effect.void : Effect.fail(refusal)
        })
    }
    return onBusyHome(
      apns,
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.available()))
        for (const wait of [...waits, "5 minutes", "5 minutes"] as const) {
          yield* TestClock.adjust(wait)
          yield* notifier.retryHeld
        }
        expect(sent).toHaveLength(8)
        // Apple out of reach meanwhile: still kept.
        refusal = ApnsError.unsent("no answer")
        yield* TestClock.adjust("5 minutes")
        yield* notifier.retryHeld
        expect((yield* journalTexts).filter((text) => text.includes("refused"))).toHaveLength(1)
        refusal = null
        yield* TestClock.adjust("5 minutes")
        yield* notifier.retryHeld
        yield* TestClock.adjust("1 hour")
        yield* notifier.retryHeld
        expect(sent).toHaveLength(10)
      })
    )
  })

  it.effect("an end Apple took after its linger keeps its channel for an hour: an offline iPhone still gets it", () => {
    let busy = true
    return onBusyHome(
      busyApns([], () => busy),
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        const channels = yield* Channels
        const devices = yield* Devices
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.available()))
        busy = false
        yield* TestClock.adjust("20 minutes")
        yield* notifier.retryHeld
        yield* TestClock.adjust("59 minutes")
        yield* channels.sweep
        expect(yield* devices.channels).toHaveLength(1)
        yield* TestClock.adjust("1 minute")
        yield* channels.sweep
        expect(yield* devices.channels).toEqual([])
      })
    )
  })

  for (const isUpdateRefused of [false, true]) {
    it.effect(`an end that comes while a held update is sent again, ${isUpdateRefused ? "refused" : "taken"} late, still goes`, () => {
      const sent: Array<string> = []
      let slowAnswer = false
      let busy = true
      const apns: Apns["Service"] = {
        ...busyApns(sent, () => busy),
        broadcast: (request) => {
          const answer = busyApns(sent, () => busy).broadcast(request)
          if (!slowAnswer) return answer
          slowAnswer = false
          return Effect.andThen(
            Effect.sleep("5 seconds"),
            isUpdateRefused
              ? Effect.fail(new ApnsError({ status: 429, reason: "TooManyRequests", tokenGone: false }))
              : Effect.void
          )
        }
      }
      return onBusyHome(
        apns,
        Effect.gen(function*() {
          const engine = yield* Activities
          const notifier = yield* Notifier
          yield* notifier.send(yield* engine.handle(ev.added()))
          yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
          yield* TestClock.adjust("30 seconds")
          slowAnswer = true
          const retry = yield* Effect.forkChild(notifier.retryHeld)
          yield* settle
          const end = yield* Effect.forkChild(Effect.flatMap(engine.handle(ev.available()), notifier.send))
          yield* settle
          yield* TestClock.adjust("5 seconds")
          yield* Fiber.join(retry)
          yield* Fiber.join(end)
          busy = false
          yield* TestClock.adjust("5 minutes")
          yield* notifier.retryHeld
          expect(sent.at(-1)).toBe("end:3")
          yield* TestClock.adjust("1 hour")
          yield* notifier.retryHeld
          expect(sent.filter((push) => push === "end:3")).toHaveLength(isUpdateRefused ? 1 : 2)
        })
      )
    })
  }

  it.effect("a title grabbed again over an end refused many times has its own six tries", () => {
    const sent: Array<string> = []
    return onBusyHome(
      busyApns(sent, () => true),
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.available()))
        for (const wait of [...waits, "5 minutes"] as const) {
          yield* TestClock.adjust(wait)
          yield* notifier.retryHeld
        }
        sent.length = 0
        yield* notifier.send(yield* engine.handle(ev.grabbed("again")))
        for (let tries = 0; tries < 8; tries++) {
          yield* TestClock.adjust("5 minutes")
          yield* notifier.retryHeld
        }
        expect(sent).toEqual(Array.from({ length: 5 }, () => "update:1"))
      })
    )
  })

  it.effect("held ends that can't be read back are left out, and the pushes go on", () => {
    const sent: Array<string> = []
    return onBusyHome(
      busyApns(sent, () => false),
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        yield* (yield* HomeDocuments).put(heldEndsKey, [null, 3, { delivery: { _tag: "End" } }])
        yield* notifier.retryHeld
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(sent).toEqual(["end:3"])
      })
    )
  })

  it.effect("an end Apple refused still goes after Quai Home restarted, once", () => {
    const sent: Array<string> = []
    let busy = true
    const apns = busyApns(sent, () => busy)
    return onBusyHome(
      apns,
      Effect.gen(function*() {
        const engine = yield* Activities
        const documents = yield* HomeDocuments
        yield* (yield* Notifier).send(yield* engine.handle(ev.added()))
        yield* (yield* Notifier).send(yield* engine.handle(ev.available()))
        expect(sent).toEqual(["end:3"])

        busy = false
        const restarted = Effect.flatMap(Notifier, (notifier) =>
          Effect.gen(function*() {
            yield* notifier.retryHeld
            expect(sent).toEqual(["end:3"])
            yield* TestClock.adjust("30 seconds")
            yield* notifier.retryHeld
            yield* TestClock.adjust("10 minutes")
            yield* notifier.retryHeld
          })).pipe(Effect.provide(Layer.fresh(Notifier.layer).pipe(Layer.provide(Layer.succeed(Apns, apns)))))
        yield* restarted
        expect(sent).toEqual(["end:3", "end:3"])
        expect(yield* documents.get(heldEndsKey)).toEqual(Option.some([]))
      })
    )
  })

  it.effect("once refused, a Live Activity's progress goes every 5 min at most; its steps still go at once", () => {
    const sent: Array<string> = []
    let busy = false
    return onBusyHome(
      busyApns(sent, () => busy),
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        const progress = (value: number) => Effect.flatMap(engine.handle(ev.progress(value, "h")), notifier.send)
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        busy = true
        yield* TestClock.adjust("5 seconds")
        yield* progress(0.01)
        busy = false
        yield* TestClock.adjust("30 seconds")
        yield* notifier.retryHeld
        expect(sent).toHaveLength(3)
        // Accepted again: the next ones wait for 5 min since, the newest going then.
        yield* TestClock.adjust("2 minutes")
        yield* progress(0.05)
        yield* TestClock.adjust("2 minutes")
        yield* progress(0.09)
        yield* notifier.retryHeld
        expect(sent).toHaveLength(3)
        yield* TestClock.adjust("1 minute")
        yield* notifier.retryHeld
        expect(sent).toHaveLength(4)
        yield* TestClock.adjust("2 minutes")
        yield* progress(0.2)
        expect(sent).toHaveLength(4)
        yield* progress(1)
        yield* notifier.send(yield* engine.handle(ev.available()))
        expect(sent.slice(4)).toEqual(["update:2", "end:3"])
      })
    )
  })

  it.effect("a progress is low priority between two tens of percent, unless it takes the place of what isn't", () => {
    const priorities: Array<number> = []
    let busy = false
    const apns: Apns["Service"] = {
      ...busyApns([], () => false),
      broadcast: (request) =>
        Effect.suspend(() => {
          priorities.push(request.priority)
          return busy
            ? Effect.fail(new ApnsError({ status: 429, reason: "TooManyRequests", tokenGone: false }))
            : Effect.void
        })
    }
    return onBusyHome(
      apns,
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        const progress = (value: number) =>
          Effect.andThen(
            TestClock.adjust("2 minutes"),
            Effect.flatMap(engine.handle(ev.progress(value, "h")), notifier.send)
          )
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        yield* progress(0.01)
        yield* progress(0.05)
        yield* progress(0.12)
        yield* progress(0.15)
        expect(priorities).toEqual([10, 10, 5, 10, 5])
        // The ten Apple refused is told by the reading after it.
        busy = true
        yield* progress(0.2)
        busy = false
        yield* progress(0.22)
        expect(priorities.slice(5)).toEqual([10, 10])
      })
    )
  })

  it.effect("a push sent normally once the wait is over clears what was held", () => {
    const sent: Array<string> = []
    let busy = false
    return onBusyHome(
      busyApns(sent, () => busy),
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        yield* notifier.send(yield* engine.handle(ev.added()))
        busy = true
        yield* notifier.send(yield* engine.handle(ev.grabbed("h")))
        busy = false
        yield* TestClock.adjust("30 seconds")
        yield* notifier.send(yield* engine.handle(ev.imported()))
        yield* notifier.retryHeld
        expect(sent).toEqual(["update:1", "update:2"])
      })
    )
  })

  it.effect("a held end keeps its channel, even on a flow with no linger: it closes an hour after Apple took the end", () => {
    const sent: Array<string> = []
    let busy = false
    return onBusyHome(
      busyApns(sent, () => busy),
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        const devices = yield* Devices
        const channels = yield* Channels
        yield* notifier.send(yield* engine.handle({ type: "playback.started", subject: tv, values: { paused: false } }))
        busy = true
        yield* notifier.send(yield* engine.handle({ type: "playback.stopped", subject: tv }))
        yield* channels.sweep
        expect((yield* devices.channels).map((channel) => channel.closesAt)).toEqual([null])

        busy = false
        yield* TestClock.adjust("30 seconds")
        yield* notifier.retryHeld
        expect(sent).toEqual(["end:0", "end:0"])
        yield* TestClock.adjust("1 hour")
        yield* channels.sweep
        expect(yield* devices.channels).toEqual([])
      })
    )
  })

  it.effect("an end Apple still refuses after 12 hours, longer than any Live Activity, is given up and its channel closed", () => {
    const sent: Array<string> = []
    return onBusyHome(
      busyApns(sent, () => true),
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        const devices = yield* Devices
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.available()))
        yield* TestClock.adjust("11 hours")
        yield* notifier.retryHeld
        expect((yield* devices.channels).map((channel) => channel.closesAt)).toEqual([null])
        yield* TestClock.adjust("1 hour")
        yield* notifier.retryHeld
        expect((yield* devices.channels).map((channel) => channel.closesAt !== null)).toEqual([true])
      })
    )
  })

  it.effect("a start Apple refused for sending too much isn't held", () => {
    const starts: Array<string> = []
    const apns: Apns["Service"] = {
      ...busyApns([], () => false),
      send: (request) =>
        Effect.suspend(() => {
          starts.push(request.deviceToken)
          return Effect.fail(new ApnsError({ status: 429, reason: "TooManyRequests", tokenGone: false }))
        })
    }
    return onBusyHome(
      apns,
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* TestClock.adjust("10 minutes")
        yield* notifier.retryHeld
        expect(starts).toEqual(["pts-1"])
      })
    )
  })

  it.effect("another refusal holds nothing", () => {
    const sent: Array<string> = []
    const apns: Apns["Service"] = {
      ...busyApns(sent, () => false),
      broadcast: (request) =>
        Effect.suspend(() => {
          sent.push(String(request.channelId))
          return Effect.fail(new ApnsError({ status: 500, reason: "InternalServerError", tokenGone: false }))
        })
    }
    return onBusyHome(
      apns,
      Effect.gen(function*() {
        const engine = yield* Activities
        const notifier = yield* Notifier
        yield* notifier.send(yield* engine.handle(ev.added()))
        yield* notifier.send(yield* engine.handle(ev.available()))
        yield* TestClock.adjust("10 minutes")
        yield* notifier.retryHeld
        expect(sent).toEqual(["ch-1"])
      })
    )
  })
})

describe("what the journal says of an activity's change", () => {
  const push = (tag: "Start" | "Update" | "End", stepIndex: number) => ({
    _tag: tag,
    activity: { ...testScript(download, 0, "t")[0]!.push.activity, title: "Dune", stepIndex }
  })
  const french = (tag: "Start" | "Update" | "End", stepIndex: number, previous: number | undefined, reach: Reach) =>
    inLanguage(activityNote(push(tag, stepIndex), download, previous, reach)?.text ?? "", "fr")
  const pushed = (count: number): Reach => ({ configured: true, pushed: count })

  it("reads in French: the flow and its step by their French names, in French quotes", () => {
    expect(french("Start", 0, undefined, pushed(1)))
      .toBe("Téléchargement\u00a0: Dune a commencé, «\u00a0Recherche\u00a0» · envoyé à 1 iPhone")
    expect(french("Update", 1, 0, pushed(1)))
      .toBe("Téléchargement\u00a0: Dune en est à «\u00a0Téléchargement\u00a0» · envoyé à 1 iPhone")
    expect(french("End", 3, 2, pushed(1)))
      .toBe("Téléchargement\u00a0: Dune a pris fin, «\u00a0Prêt à regarder\u00a0» · envoyé à 1 iPhone")
    // A progress within its step changes numbers only: no line, in any language.
    expect(activityNote(push("Update", 1), download, 1, pushed(1))).toBeNull()
  })

  it("counts the iPhones as each language does: none, one, several", () => {
    const where = (reach: Reach, language: "en" | "fr") =>
      inLanguage(activityNote(push("Start", 0), download, undefined, reach)!.text, language).split(" · ").slice(1)
    expect(where(pushed(0), "fr")).toEqual(["aucun iPhone à qui l'envoyer"])
    expect(where(pushed(0), "en")).toEqual(["no iPhone to push to"])
    expect(where(pushed(1), "fr")).toEqual(["envoyé à 1 iPhone"])
    expect(where(pushed(2), "fr")).toEqual(["envoyé à 2 iPhones"])
    expect(where(pushed(2), "en")).toEqual(["pushed to 2 iPhones"])
    expect(where({ configured: true, pushed: 0, quiet: 1, notified: 1, held: 1 }, "fr")).toEqual([
      "1 iPhone silencieux",
      "1 iPhone prévenu que c'est prêt",
      "retenu pour 1 iPhone\u00a0: Apple a demandé de ralentir"
    ])
    expect(where({ configured: true, pushed: 0, quiet: 2, notified: 2, held: 2 }, "fr")).toEqual([
      "2 iPhones silencieux",
      "2 iPhones prévenus que c'est prêt",
      "retenu pour 2 iPhones\u00a0: Apple a demandé de ralentir"
    ])
    expect(where({ configured: true, pushed: 0, quiet: 2, notified: 2, held: 2 }, "en")).toEqual([
      "2 iPhones quiet",
      "2 iPhones notified it's ready",
      "held back for 2 iPhones: Apple asked to slow down"
    ])
    expect(where({ configured: false, pushed: 0 }, "fr")).toEqual(["non envoyé\u00a0: aucune clé APNs"])
    expect(where({ configured: false, pushed: 0 }, "en")).toEqual(["not pushed: no APNs key"])
  })

  it("a push Apple refused reads in French, Apple's own word as it came, with what was dropped", () => {
    const gone = new ApnsError({ status: 410, reason: "Unregistered", tokenGone: true })
    const busy = new ApnsError({ status: 429, reason: "TooManyRequests", tokenGone: false })
    expect(inLanguage(refusedPushText("Julie", "Start", gone), "fr"))
      .toBe("Apple a refusé le push vers Julie\u00a0: Unregistered (son jeton n'existe plus\u00a0: oublié)")
    expect(inLanguage(refusedPushText("Julie", "End", gone), "fr"))
      .toBe("Apple a refusé le push vers Julie\u00a0: Unregistered (son canal n'existe plus\u00a0: oublié)")
    expect(inLanguage(refusedPushText("Julie", "Update", busy), "fr"))
      .toBe("Apple a refusé le push vers Julie\u00a0: TooManyRequests")
    expect(inLanguage(refusedPushText("Julie", "Update", busy), "en"))
      .toBe("Apple refused the push to Julie: TooManyRequests")
  })
})
