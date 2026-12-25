import { describe, expect, it } from "@effect/vitest"
import type { Watch } from "@quai/domain/home/HomeLink.ts"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { Calls } from "../src/Calls.ts"
import { Watches, type WatchEvent } from "../src/Watches.ts"

/** What the fake services answer, by path (and body, for a read by POST); `null` fails the call. */
let answers: Record<string, string | null> = {}
const polls: Array<string> = []
const fakeCalls = Layer.succeed(Calls, {
  run: (call) =>
    Effect.sync(() => {
      const asked = call.body === undefined ? call.path : `${call.method} ${call.path} ${JSON.stringify(call.body)}`
      polls.push(asked)
      const body = answers[asked]
      return body === null || body === undefined
        ? { _tag: "Failed" as const, reason: "unreachable" }
        : { _tag: "Answered" as const, status: 200, body }
    })
})

const withWatcher = <A, E>(
  test: (
    watcher: Effect.Success<ReturnType<Watches["Service"]["make"]>>,
    sent: Array<WatchEvent>
  ) => Effect.Effect<A, E>
) =>
  Effect.gen(function*() {
    answers = {}
    polls.length = 0
    const sent: Array<WatchEvent> = []
    const watcher = yield* (yield* Watches).make((event) => Effect.sync(() => void sent.push(event)))
    return yield* test(watcher, sent)
  }).pipe(Effect.scoped, Effect.provide(Watches.layer.pipe(Layer.provide(fakeCalls))))

const sessions: Watch = { id: "w1", service: "jellyfin", path: "/Sessions", everySeconds: 15 }
const torrents: Watch = {
  id: "w2",
  service: "qbittorrent",
  path: "/api/v2/torrents/info?hashes=a",
  everySeconds: 5
}
const snapshot = (watchId: string, body: string) => ({ _tag: "Snapshot", watchId, status: 200, body })

const after = (seconds: number) => TestClock.adjust(`${seconds} seconds`)

describe("watches", () => {
  it.effect("polls right away then every period, and sends a snapshot only when it changed", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        answers["/Sessions"] = "[]"
        yield* watcher.set([sessions])
        yield* after(0)
        expect(polls).toEqual(["/Sessions"])
        expect(sent).toEqual([snapshot("w1", "[]")])

        yield* after(14)
        expect(polls).toHaveLength(1)
        yield* after(1)
        expect(polls).toHaveLength(2)
        expect(sent).toHaveLength(1)

        answers["/Sessions"] = "[{\"Id\":\"s\"}]"
        yield* after(15)
        expect(sent).toEqual([snapshot("w1", "[]"), snapshot("w1", "[{\"Id\":\"s\"}]")])
      })
    ))

  it.effect("watches of the same GET at the same pace are one poll, each told what changed for it", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        const latest = "/Items?IncludeItemTypes=Movie"
        answers[latest] = "[]"
        const dune: Watch = { id: "find:dune", service: "jellyfin", path: latest, everySeconds: 15 }
        const alien: Watch = { ...dune, id: "find:alien" }
        const slower: Watch = { ...dune, id: "find:slower", everySeconds: 60 }
        yield* watcher.set([dune, alien, slower])
        yield* after(0)
        // One poll for the two at 15 s, one for the one at 60 s.
        expect(polls).toEqual([latest, latest])
        expect(sent).toEqual([snapshot("find:dune", "[]"), snapshot("find:alien", "[]"), snapshot("find:slower", "[]")])
        yield* after(15)
        expect(polls).toHaveLength(3)

        // A new title waits too: it hears the answer as it is, the others nothing new.
        sent.length = 0
        const blade: Watch = { ...dune, id: "find:blade" }
        yield* watcher.set([dune, alien, blade])
        yield* after(0)
        expect(sent).toEqual([snapshot("find:blade", "[]")])

        sent.length = 0
        answers[latest] = null
        yield* after(15)
        yield* after(15)
        expect(sent).toEqual([
          { _tag: "WatchFailed", watchId: "find:dune", reason: "unreachable" },
          { _tag: "WatchFailed", watchId: "find:alien", reason: "unreachable" },
          { _tag: "WatchFailed", watchId: "find:blade", reason: "unreachable" }
        ])
      })
    ))

  it.effect("refuses a watch outside its period range, and polls the others", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        answers["/api/v2/torrents/info?hashes=a"] = "[]"
        yield* watcher.set([
          { id: "too-fast", service: "jellyfin", path: "/Sessions", everySeconds: 1 },
          { id: "too-slow", service: "jellyfin", path: "/Sessions", everySeconds: 3601 },
          torrents
        ])
        yield* after(0)
        expect(sent).toEqual([
          { _tag: "WatchFailed", watchId: "too-fast", reason: "period out of range" },
          { _tag: "WatchFailed", watchId: "too-slow", reason: "period out of range" },
          snapshot("w2", "[]")
        ])
        expect(polls).toEqual(["/api/v2/torrents/info?hashes=a"])
      })
    ))

  it.effect("a Share's watch, every 3 seconds, is in range: Spotarr is asked by POST, as it reads", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        const share: Watch = {
          id: "spotarr:share:shr_1",
          service: "spotarr",
          path: "/api/spotarr.v1.SpotarrService/GetShare",
          body: { id: "shr_1" },
          everySeconds: 3
        }
        const asked = `POST ${share.path} {"id":"shr_1"}`
        answers[asked] = "{}"
        yield* watcher.set([share])
        yield* after(0)
        expect(sent).toEqual([snapshot(share.id, "{}")])
        yield* after(3)
        expect(polls).toEqual([asked, asked])
      })
    ))

  it.effect("setting the watches replaces the whole set; a watch kept as it was isn't sent again", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        answers["/Sessions"] = "[]"
        answers["/api/v2/torrents/info?hashes=a"] = "[]"
        yield* watcher.set([sessions, torrents])
        yield* after(0)
        expect(sent).toHaveLength(2)

        yield* watcher.set([torrents])
        yield* after(0)
        expect(sent).toHaveLength(2)
        polls.length = 0
        yield* after(15)
        expect(polls.every((path) => path !== "/Sessions")).toBe(true)
        expect(polls.length).toBe(3)
      })
    ))

  it.effect("a watch added is read at once, and those that stay keep their pace", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        answers["/Sessions"] = "[]"
        answers["/api/v2/torrents/info?hashes=a"] = "[]"
        yield* watcher.set([sessions])
        yield* after(10)
        polls.length = 0

        yield* watcher.set([sessions, torrents])
        yield* after(0)
        expect(polls).toEqual([torrents.path])
        expect(sent).toHaveLength(2)

        // 15 s after its own start, not after the list was set.
        yield* after(4)
        expect(polls).not.toContain(sessions.path)
        yield* after(1)
        expect(polls.filter((path) => path === sessions.path)).toHaveLength(1)
      })
    ))

  it.effect("a watch that leaves a poll others share is told nothing more; the poll goes on", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        answers["/Sessions"] = "[]"
        const other: Watch = { ...sessions, id: "other" }
        yield* watcher.set([sessions, other])
        yield* after(0)
        sent.length = 0
        polls.length = 0
        yield* watcher.set([other])
        yield* after(0)
        expect(polls).toEqual([])
        answers["/Sessions"] = "[1]"
        yield* after(15)
        expect(polls).toEqual(["/Sessions"])
        expect(sent).toEqual([snapshot("other", "[1]")])
      })
    ))

  it.effect("reads again at once the watches of the services asked, or all of them", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        answers["/Sessions"] = "[]"
        answers["/api/v2/torrents/info?hashes=a"] = "[]"
        yield* watcher.set([sessions, torrents])
        yield* after(1)
        polls.length = 0
        yield* watcher.set([sessions, torrents], ["qbittorrent"])
        yield* after(0)
        expect(polls).toEqual([torrents.path])
        polls.length = 0
        yield* watcher.set([sessions, torrents], "all")
        yield* after(0)
        expect([...polls].sort()).toEqual([sessions.path, torrents.path].sort())
        // Unchanged: read, not sent.
        expect(sent).toHaveLength(2)
      })
    ))

  it.effect("a failure is told once, even when another watch is added meanwhile", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        answers["/Sessions"] = null
        yield* watcher.set([sessions])
        yield* after(0)
        yield* watcher.set([sessions, torrents])
        yield* after(15)
        expect(sent.filter((event) => event.watchId === sessions.id)).toHaveLength(1)
      })
    ))

  it.effect("a failing watch reports once per failure streak and keeps polling", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        answers["/Sessions"] = "[]"
        yield* watcher.set([sessions])
        yield* after(0)
        answers["/Sessions"] = null
        yield* after(15)
        yield* after(15)
        yield* after(15)
        expect(sent).toEqual([snapshot("w1", "[]"), { _tag: "WatchFailed", watchId: "w1", reason: "unreachable" }])

        // Back with the same body: the domain hears it recovered.
        answers["/Sessions"] = "[]"
        yield* after(15)
        expect(sent.at(-1)).toEqual(snapshot("w1", "[]"))

        answers["/Sessions"] = null
        yield* after(15)
        expect(sent.filter((event) => event._tag === "WatchFailed")).toHaveLength(2)
        expect(polls).toHaveLength(6)
      })
    ))

  it.effect("a body of text (rTorrent's XML) is polled the same: one poll per question", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        const rpc = (id: string, body: string): Watch => ({
          id,
          service: "rtorrent",
          path: "/RPC2",
          body,
          everySeconds: 60
        })
        answers["POST /RPC2 \"<a/>\""] = "<one/>"
        answers["POST /RPC2 \"<b/>\""] = "<two/>"
        yield* watcher.set([rpc("torrents", "<a/>"), rpc("speeds", "<b/>"), rpc("tile", "<b/>")])
        yield* after(0)
        expect(polls).toHaveLength(2)
        expect(sent).toHaveLength(3)
        expect(sent).toContainEqual(snapshot("torrents", "<one/>"))
      })
    ))

  it.effect("a watch with a body is polled by POST (Transmission's RPC): one poll per question, on the same path", () =>
    withWatcher((watcher, sent) =>
      Effect.gen(function*() {
        const rpc = (id: string, method: string): Watch => ({
          id,
          service: "transmission",
          path: "/transmission/rpc",
          body: { method },
          everySeconds: 60
        })
        const stats = "POST /transmission/rpc {\"method\":\"session-stats\"}"
        const port = "POST /transmission/rpc {\"method\":\"port-test\"}"
        answers[stats] = "{\"result\":\"success\"}"
        answers[port] = "{\"arguments\":{\"port-is-open\":true}}"
        yield* watcher.set([
          rpc("speeds", "session-stats"),
          rpc("connection", "port-test"),
          rpc("tile", "session-stats")
        ])
        yield* after(0)
        expect([...polls].sort()).toEqual([port, stats].sort())
        expect(sent).toHaveLength(3)
        expect(sent).toContainEqual(snapshot("connection", answers[port]))
        // The same id asking something else is another watch: its next answer goes out, even unchanged.
        answers[port] = answers[stats]
        yield* watcher.set([rpc("speeds", "port-test")])
        yield* after(0)
        expect(sent.at(-1)).toEqual(snapshot("speeds", answers[stats]))
      })
    ))
})
