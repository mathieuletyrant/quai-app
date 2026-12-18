import { describe, expect, it } from "@effect/vitest"
import { HomeProtocol } from "@quai/api"
import { PublicAccess } from "@quai/domain/PublicAccess.ts"
import { Apns, ApnsError, type ApnsRequest } from "@quai/domain/push/Apns.ts"
import { ServerInfo } from "@quai/domain/Version.ts"
import { Effect, Layer, Option } from "effect"
import { TestClock } from "effect/testing"
import { HomeLinks } from "../../src/home/HomeLinks.ts"
import { makeOfflineNotices } from "../../src/home/OfflineNotices.ts"
import { settle } from "../fakeHome.ts"
import { memoryApns } from "../push/fakeApns.ts"
import { makeLinkedHome, otherHomeKey } from "./linkedHome.ts"

/** A Cloud whose pushes end up in `sent`. */
const cloudPushingTo = (sent: Array<ApnsRequest>, refuse?: (request: ApnsRequest) => ApnsError | undefined) =>
  HomeLinks.layer.pipe(Layer.provide(Layer.mergeAll(
    Layer.succeed(ServerInfo, { version: "test", startedAt: 0 }),
    Layer.succeed(Apns, memoryApns(sent, refuse)),
    Layer.succeed(PublicAccess, PublicAccess.make(Option.none(), []))
  )))

const titleOf = (request: ApnsRequest) =>
  (request.body as { readonly aps: { readonly alert: { readonly title: string } } }).aps.alert.title
/** "token: title", for each push sent so far, which it empties. */
const told = (sent: Array<ApnsRequest>) =>
  sent.splice(0).map((request) => `${request.deviceToken}: ${titleOf(request)}`).sort()

const offline = "Quai Home is offline"
const back = "Quai Home is back"

const wait = (duration: Parameters<typeof TestClock.adjust>[0]) => Effect.andThen(TestClock.adjust(duration), settle)

const withCloud = <A, E, R>(
  test: (sent: Array<ApnsRequest>) => Effect.Effect<A, E, R>,
  refuse?: (request: ApnsRequest) => ApnsError | undefined
) =>
  Effect.suspend(() => {
    const sent: Array<ApnsRequest> = []
    return test(sent).pipe(Effect.provide(cloudPushingTo(sent, refuse)))
  })

describe("Quai Home offline", () => {
  it.effect("tells each iPhone once after 30 minutes, then that it's back", () =>
    withCloud((sent) =>
      Effect.gen(function*() {
        const home = yield* makeLinkedHome()
        yield* home.connect
        yield* home.offlineRecipients(["a", "b"])
        yield* wait("40 minutes")
        expect(told(sent)).toEqual([])

        yield* home.disconnect
        yield* wait("29 minutes")
        expect(told(sent)).toEqual([])
        yield* wait("2 minutes")
        expect(sent[0]).toMatchObject({ pushType: "alert", environment: "production", priority: 10 })
        expect(told(sent)).toEqual([`a: ${offline}`, `b: ${offline}`])
        yield* wait("5 hours")
        expect(told(sent)).toEqual([])

        yield* home.connect
        yield* settle
        expect(told(sent)).toEqual([`a: ${back}`, `b: ${back}`])
      })
    ))

  it.effect("says nothing of a shorter drop, however many there are", () =>
    withCloud((sent) =>
      Effect.gen(function*() {
        const home = yield* makeLinkedHome()
        yield* home.connect
        yield* home.offlineRecipients(["a"])
        for (let drop = 0; drop < 4; drop++) {
          yield* home.disconnect
          yield* wait("20 minutes")
          yield* home.connect
          yield* wait("1 minute")
        }
        expect(told(sent)).toEqual([])
      })
    ))

  it.effect("each outage is told on its own, even when the home dropped before it said its iPhones again", () =>
    withCloud((sent) =>
      Effect.gen(function*() {
        const home = yield* makeLinkedHome()
        yield* home.connect
        yield* home.offlineRecipients(["a"])
        yield* home.disconnect
        yield* wait("31 minutes")
        yield* home.connect
        yield* home.disconnect
        expect(told(sent)).toEqual([`a: ${back}`, `a: ${offline}`])
        yield* wait("31 minutes")
        expect(told(sent)).toEqual([`a: ${offline}`])
      })
    ))

  it.effect("a home that drops again before its iPhones heard it's back is gone since that drop", () =>
    Effect.gen(function*() {
      const sent: Array<ApnsRequest> = []
      const notices = makeOfflineNotices(memoryApns(sent))
      notices.recipients("home", [{ environment: "production", deviceToken: "a" }])
      notices.disconnected("home", 0)
      yield* TestClock.adjust("30 minutes")
      yield* notices.sweep
      expect(told(sent)).toEqual([`a: ${offline}`])

      const tellBack = notices.connected("home")
      notices.disconnected("home", 30 * 60_000)
      yield* tellBack
      expect(told(sent)).toEqual([`a: ${back}`])
      yield* TestClock.adjust("30 minutes")
      yield* notices.sweep
      expect(told(sent)).toEqual([`a: ${offline}`])
    }))

  it.effect("says nothing of a home that is back while another's iPhones are being told", () =>
    Effect.gen(function*() {
      const sent: Array<ApnsRequest> = []
      // "other" links again while Apple answers for "home".
      const notices: ReturnType<typeof makeOfflineNotices> = makeOfflineNotices(memoryApns(sent, () => {
        Effect.runSync(notices.connected("other"))
        return undefined
      }))
      notices.recipients("home", [{ environment: "production", deviceToken: "a" }])
      notices.recipients("other", [{ environment: "production", deviceToken: "b" }])
      notices.disconnected("home", 0)
      notices.disconnected("other", 0)
      yield* TestClock.adjust("30 minutes")
      yield* notices.sweep
      expect(told(sent)).toEqual([`a: ${offline}`])
      yield* TestClock.adjust("1 hour")
      yield* notices.sweep
      expect(told(sent)).toEqual([])
    }))

  it.effect("tells the iPhones the home last said, and those of no other home", () =>
    withCloud((sent) =>
      Effect.gen(function*() {
        const home = yield* makeLinkedHome()
        yield* home.connect
        yield* home.offlineRecipients(["a", "b"])
        // b turned it off.
        yield* home.offlineRecipients(["a"])
        const other = yield* makeLinkedHome({ privateKey: otherHomeKey() })
        yield* other.connect
        yield* other.offlineRecipients(["c"])
        yield* home.disconnect
        yield* wait("31 minutes")
        expect(told(sent)).toEqual([`a: ${offline}`])
      })
    ))

  it.effect("a Quai Home from before, or with no iPhone to notify, is said offline to no one", () =>
    withCloud((sent) =>
      Effect.gen(function*() {
        const before = yield* makeLinkedHome()
        yield* before.connect
        const empty = yield* makeLinkedHome({ privateKey: otherHomeKey() })
        yield* empty.connect
        yield* empty.offlineRecipients([])
        yield* before.disconnect
        yield* empty.disconnect
        yield* wait("1 hour")
        yield* before.connect
        yield* empty.connect
        yield* settle
        expect(told(sent)).toEqual([])
      })
    ))

  it.effect("a home connecting again before its old connection closed isn't gone", () =>
    withCloud((sent) =>
      Effect.gen(function*() {
        const first = yield* makeLinkedHome()
        yield* first.connect
        yield* first.offlineRecipients(["a"])
        const again = yield* makeLinkedHome({ privateKey: first.privateKey })
        yield* again.connect
        expect(first.state.closed).toBe(true)
        yield* wait("1 hour")
        expect(told(sent)).toEqual([])
      })
    ))

  it.effect("an iPhone Apple didn't take the notification for isn't told it's back", () =>
    withCloud(
      (sent) =>
        Effect.gen(function*() {
          const home = yield* makeLinkedHome()
          yield* home.connect
          yield* home.offlineRecipients(["a", "gone"])
          yield* home.disconnect
          yield* wait("31 minutes")
          expect(told(sent)).toEqual([`a: ${offline}`, `gone: ${offline}`])
          yield* wait("10 minutes")
          expect(told(sent)).toEqual([])
          yield* home.connect
          yield* settle
          expect(told(sent)).toEqual([`a: ${back}`])
        }),
      (request) =>
        request.deviceToken === "gone"
          ? new ApnsError({ status: 410, reason: "Unregistered", tokenGone: true })
          : undefined
    ))

  it.effect("forgets a home's iPhones a day after it told them", () =>
    withCloud((sent) =>
      Effect.gen(function*() {
        const soon = yield* makeLinkedHome()
        yield* soon.connect
        yield* soon.offlineRecipients(["a"])
        const late = yield* makeLinkedHome({ privateKey: otherHomeKey() })
        yield* late.connect
        yield* late.offlineRecipients(["b"])
        yield* soon.disconnect
        yield* late.disconnect
        yield* wait("24 hours")
        told(sent)
        yield* soon.connect
        yield* settle
        expect(told(sent)).toEqual([`a: ${back}`])
        yield* wait("31 minutes")
        yield* late.connect
        yield* settle
        expect(told(sent)).toEqual([])
      })
    ))

  it.effect("holds no more iPhones of a home than the protocol allows", () =>
    withCloud((sent) =>
      Effect.gen(function*() {
        const home = yield* makeLinkedHome()
        yield* home.connect
        yield* home.offlineRecipients(
          Array.from({ length: HomeProtocol.maxOfflineRecipients + 5 }, (_, index) => `t${index}`)
        )
        yield* home.disconnect
        yield* wait("31 minutes")
        expect(sent).toHaveLength(HomeProtocol.maxOfflineRecipients)
      })
    ))
})
