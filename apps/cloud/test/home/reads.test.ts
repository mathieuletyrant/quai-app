import { describe, expect, it } from "@effect/vitest"
import { HomeOffline, inLanguage, isSaid } from "@quai/api"
import { offlineMessage } from "@quai/domain/home/HomeLink.ts"
import {
  answerKeptMs,
  HomeReads,
  makeKeptGets,
  movingAnswerKeptMs,
  ReadSince,
  slowAnswerKeptMs
} from "@quai/domain/home/HomeReads.ts"
import { isPull } from "@quai/domain/http/DeviceAuth.ts"
import { xmlRpcAnswer, xmlRpcCall } from "@quai/domain/integrations/xmlRpc.ts"
import { Journal } from "@quai/domain/journal/Journal.ts"
import { Effect, Fiber, Layer, Logger, Option, Schema, SchemaGetter } from "effect"
import { TestClock } from "effect/testing"
import { type Answer, makeFakeHome, recordedHome, type Recording, settle, testLink } from "../fakeHome.ts"

const Status = Schema.Struct({ version: Schema.String })
const status = { service: "radarr", path: "/api/v3/system/status?secret=x", schema: Status } as const
const route = "radarr GET /api/v3/system/status"

const logs: Array<string> = []
const captured = Logger.layer([Logger.make(({ logLevel, message }) => {
  if (logLevel === "Warn") logs.push((Array.isArray(message) ? message : [message]).map(String).join(" "))
})])
const reads = HomeReads.layer.pipe(
  Layer.provideMerge(Journal.layer),
  Layer.provideMerge(testLink),
  Layer.provideMerge(captured)
)

/** A home whose status route answers `answer`. */
const homeAnswering = (answer: Exclude<Recording, string>) =>
  Effect.gen(function*() {
    logs.length = 0
    const home = yield* makeFakeHome({
      services: ["radarr", "sonarr"],
      answer: recordedHome({ [route]: answer })
    })
    yield* home.connect
    return home
  })

describe("HomeReads.read", () => {
  it.effect("is the decoded body of a 2xx answer", () =>
    Effect.gen(function*() {
      yield* homeAnswering({ json: { version: "5.2" } })
      expect(yield* (yield* HomeReads).read(status)).toEqual(Option.some({ version: "5.2" }))
      expect(logs).toEqual([])
    }).pipe(Effect.provide(reads)))

  it.effect("an answer Quai can't read: the journal says so in each language, the log in English alone", () =>
    Effect.gen(function*() {
      yield* homeAnswering({ body: "<html>The Godfather</html>" })
      expect(yield* (yield* HomeReads).read(status)).toEqual(Option.none())
      const [line] = (yield* (yield* Journal).since(undefined)).entries
      expect(inLanguage(line!.text, "en"))
        .toBe("Radarr didn't answer Quai: an answer Quai can't read (/api/v3/system/status)")
      expect(inLanguage(line!.text, "fr"))
        .toBe("Radarr n'a pas répondu à Quai\u00a0: une réponse que Quai ne sait pas lire (/api/v3/system/status)")
      expect(logs).toStrictEqual(["radarr /api/v3/system/status: an answer Quai can't read"])
      expect(logs.some(isSaid)).toBe(false)
    }).pipe(Effect.provide(reads)))

  const nones: ReadonlyArray<readonly [string, Answer, string]> = [
    ["a 404", { status: 404, body: "Not Found" }, "radarr /api/v3/system/status: HTTP 404"],
    [
      "a 500",
      { status: 500, json: { message: "Database is locked, The Godfather" } },
      "radarr /api/v3/system/status: HTTP 500"
    ],
    [
      "a body that isn't JSON",
      { body: "<html>The Godfather</html>" },
      "radarr /api/v3/system/status: an answer Quai can't read"
    ],
    [
      "a body of another shape",
      { json: { title: "The Godfather" } },
      "radarr /api/v3/system/status: an answer Quai can't read"
    ],
    [
      "a call Quai Home couldn't make",
      { failed: "radarr is unreachable" },
      "radarr /api/v3/system/status: radarr is unreachable"
    ]
  ]
  for (const [what, answer, log] of nones) {
    it.effect(`is None on ${what}, logged once with the service and path, never the body`, () =>
      Effect.gen(function*() {
        yield* homeAnswering(answer)
        expect(yield* (yield* HomeReads).read(status)).toEqual(Option.none())
        expect(logs).toEqual([log])
      }).pipe(Effect.provide(reads)))
  }

  it.effect("is None when Quai Home doesn't answer in time", () =>
    Effect.gen(function*() {
      yield* homeAnswering({ silent: true })
      const read = yield* Effect.forkChild((yield* HomeReads).read(status))
      yield* settle
      yield* TestClock.adjust("15 seconds")
      expect(yield* Fiber.join(read)).toEqual(Option.none())
      expect(logs).toEqual(["radarr /api/v3/system/status: Quai Home didn't answer in time"])
    }).pipe(Effect.provide(reads)))

  it.effect("a 404 can mean something: what the read says it is", () =>
    Effect.gen(function*() {
      yield* homeAnswering({ status: 404, json: { message: "Not found" } })
      expect(yield* (yield* HomeReads).read({ ...status, notFound: { version: "gone" } })).toEqual(
        Option.some({ version: "gone" })
      )
    }).pipe(Effect.provide(reads)))

  it.effect("fails HomeOffline when Quai Home drops during the read, or isn't there", () =>
    Effect.gen(function*() {
      const offline = new HomeOffline({ message: offlineMessage })
      yield* homeAnswering({ drop: true })
      const homeReads = yield* HomeReads
      expect(yield* Effect.flip(homeReads.read(status))).toEqual(offline)
      expect(yield* Effect.flip(homeReads.read(status))).toEqual(offline)
      expect(yield* Effect.flip(homeReads.all({ status }))).toEqual(offline)
    }).pipe(Effect.provide(reads)))
})

describe("HomeReads.read, of a service that doesn't answer JSON", () => {
  const Version = Schema.String
  const version = {
    service: "rtorrent",
    path: "/RPC2",
    body: xmlRpcCall("system.client_version", []),
    parse: xmlRpcAnswer,
    schema: Version
  } as const
  const answering = (answer: Answer) =>
    Effect.gen(function*() {
      logs.length = 0
      const home = yield* makeFakeHome({
        services: ["rtorrent"],
        answer: recordedHome({ "rtorrent POST /RPC2": answer })
      })
      yield* home.connect
      return home
    })
  const xml = (value: string) =>
    `<methodResponse><params><param><value>${value}</value></param></params></methodResponse>`

  it.effect("is what the read parses its body as, its question POSTed as the text it is", () =>
    Effect.gen(function*() {
      const home = yield* answering({ body: xml("<string>0.9.8</string>") })
      expect(yield* (yield* HomeReads).read(version)).toEqual(Option.some("0.9.8"))
      expect(home.calls).toMatchObject([{ service: "rtorrent", method: "POST", path: "/RPC2", body: version.body }])
    }).pipe(Effect.provide(reads)))

  it.effect("is None on a body the read can't parse, or one that doesn't fit: an answer Quai can't read", () =>
    Effect.gen(function*() {
      yield* answering({ body: "<html>502</html>" })
      expect(yield* (yield* HomeReads).read(version)).toEqual(Option.none())
      expect(logs).toEqual(["rtorrent /RPC2: an answer Quai can't read"])
      yield* answering({ body: xml("<i8>7</i8>") })
      expect(yield* (yield* HomeReads).read(version)).toEqual(Option.none())
    }).pipe(Effect.provide(reads)))
})

describe("HomeReads, the same GET read again", () => {
  /** The GETs of the status route the home was asked. */
  const statusCalls = (home: { readonly calls: ReadonlyArray<{ readonly path: string }> }) =>
    home.calls.filter((call) => call.path === status.path).length

  it.effect("read at once, it's one call that answers every read", () =>
    Effect.gen(function*() {
      const home = yield* homeAnswering({ json: { version: "5.2" } })
      const homeReads = yield* HomeReads
      const values = yield* Effect.all([homeReads.read(status), homeReads.read(status), homeReads.read(status)], {
        concurrency: "unbounded"
      })
      expect(values).toEqual([
        Option.some({ version: "5.2" }),
        Option.some({ version: "5.2" }),
        Option.some({ version: "5.2" })
      ])
      expect(statusCalls(home)).toBe(1)
    }).pipe(Effect.provide(reads)))

  it.effect("its body is decoded once per answer and schema, whoever reads it: a library's is megabytes", () =>
    Effect.gen(function*() {
      let decodes = 0
      const Counted = Schema.String.pipe(Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((version: string) => {
          decodes++
          return version
        }),
        encode: SchemaGetter.passthrough()
      }))
      const counted = { ...status, schema: Schema.Struct({ version: Counted }) }
      let version = "5.2"
      yield* homeAnswering(() => ({ json: { version } }))
      const homeReads = yield* HomeReads
      const first = yield* homeReads.read(counted)
      const [second] = yield* Effect.all([homeReads.read(counted), homeReads.read(counted)], {
        concurrency: "unbounded"
      })
      expect(decodes).toBe(1)
      // The same value, not a copy: what is built on it once (an index) serves every reader.
      expect(second).toBe(first)
      // Another schema on the same answer is decoded too, once.
      expect(yield* homeReads.read(status)).toEqual(Option.some({ version: "5.2" }))
      expect(yield* homeReads.read(status)).toEqual(Option.some({ version: "5.2" }))
      // A new answer is decoded again.
      version = "5.3"
      yield* TestClock.adjust(answerKeptMs)
      expect(yield* homeReads.read(counted)).toEqual(Option.some({ version: "5.3" }))
      expect(decodes).toBe(2)
    }).pipe(Effect.provide(reads)))

  it.effect("its 2xx answer serves the reads for a few seconds, then it's asked again", () =>
    Effect.gen(function*() {
      let version = "5.2"
      const home = yield* homeAnswering(() => ({ json: { version } }))
      const homeReads = yield* HomeReads
      expect(yield* homeReads.read(status)).toEqual(Option.some({ version: "5.2" }))
      version = "5.3"
      yield* TestClock.adjust(answerKeptMs - 1)
      expect(yield* homeReads.read(status)).toEqual(Option.some({ version: "5.2" }))
      expect(statusCalls(home)).toBe(1)
      yield* TestClock.adjust(1)
      expect(yield* homeReads.read(status)).toEqual(Option.some({ version: "5.3" }))
      expect(statusCalls(home)).toBe(2)
    }).pipe(Effect.provide(reads)))

  it.effect("a pull reads anew what is kept, once for its whole request, and whoever reads next gets its answer", () =>
    Effect.gen(function*() {
      let version = 1
      const home = yield* homeAnswering(() => ({ json: { version: String(version) } }))
      const homeReads = yield* HomeReads
      expect(yield* homeReads.read(status)).toEqual(Option.some({ version: "1" }))
      version = 2
      // Not a pull: the answer kept.
      expect(yield* homeReads.read(status)).toEqual(Option.some({ version: "1" }))
      const pulled = Effect.provideService(
        Effect.all([homeReads.read(status), homeReads.read(status)]),
        ReadSince,
        yield* homeReads.readSoFar
      )
      expect(yield* pulled).toEqual([Option.some({ version: "2" }), Option.some({ version: "2" })])
      expect(statusCalls(home)).toBe(2)
      version = 3
      expect(yield* homeReads.read(status)).toEqual(Option.some({ version: "2" }))
      expect(statusCalls(home)).toBe(2)
    }).pipe(Effect.provide(reads)))

  it.effect("another query is another GET", () =>
    Effect.gen(function*() {
      const home = yield* homeAnswering({ json: { version: "5.2" } })
      const homeReads = yield* HomeReads
      yield* homeReads.read(status)
      yield* homeReads.read({ ...status, path: "/api/v3/system/status?secret=y" })
      expect(home.calls).toHaveLength(2)
    }).pipe(Effect.provide(reads)))

  const unkept: ReadonlyArray<readonly [string, Answer]> = [
    ["a 500", { status: 500, body: "" }],
    ["a 404", { status: 404, body: "" }],
    ["a call Quai Home couldn't make", { failed: "radarr is unreachable" }]
  ]
  for (const [what, answer] of unkept) {
    it.effect(`${what} isn't kept: the next read asks again`, () =>
      Effect.gen(function*() {
        const home = yield* homeAnswering(answer)
        const homeReads = yield* HomeReads
        yield* homeReads.read(status)
        yield* homeReads.read(status)
        expect(statusCalls(home)).toBe(2)
      }).pipe(Effect.provide(reads)))
  }

  it.effect("Quai Home gone isn't kept: back, it's asked again", () =>
    Effect.gen(function*() {
      let answer: Answer = { drop: true }
      const home = yield* homeAnswering(() => answer)
      const homeReads = yield* HomeReads
      expect((yield* Effect.flip(homeReads.read(status)))._tag).toBe("HomeOffline")
      answer = { json: { version: "5.2" } }
      yield* home.connect
      expect(yield* homeReads.read(status)).toEqual(Option.some({ version: "5.2" }))
    }).pipe(Effect.provide(reads)))

  it.effect("serves every reader for as long as its read says: a few seconds for what moves, 10 minutes for a library", () =>
    Effect.gen(function*() {
      let version = "5.2"
      const home = yield* homeAnswering(() => ({ json: { version } }))
      const homeReads = yield* HomeReads
      const moving = { ...status, path: `${status.path}&moving`, keptMs: movingAnswerKeptMs }
      const slow = { ...status, path: `${status.path}&slow`, keptMs: slowAnswerKeptMs }
      const asked = (read: { readonly path: string }) => home.calls.filter((call) => call.path === read.path).length
      yield* homeReads.all({ moving, slow })
      version = "5.3"
      yield* TestClock.adjust(movingAnswerKeptMs - 1)
      expect(yield* homeReads.read(moving)).toEqual(Option.some({ version: "5.2" }))
      yield* TestClock.adjust(1)
      expect(yield* homeReads.read(moving)).toEqual(Option.some({ version: "5.3" }))
      expect(asked(moving)).toBe(2)
      yield* TestClock.adjust(slowAnswerKeptMs - movingAnswerKeptMs - 1)
      expect(yield* homeReads.read(slow)).toEqual(Option.some({ version: "5.2" }))
      expect(asked(slow)).toBe(1)
      yield* TestClock.adjust(1)
      expect(yield* homeReads.read(slow)).toEqual(Option.some({ version: "5.3" }))
      expect(asked(slow)).toBe(2)
    }).pipe(Effect.provide(reads)))

  it.effect("an answer kept says nothing of the service now: one that stopped answering isn't said to answer again", () =>
    Effect.gen(function*() {
      let down = false
      yield* homeAnswering(() => down ? { status: 500, body: "" } : { json: { version: "5.2" } })
      const homeReads = yield* HomeReads
      const library = { ...status, path: `${status.path}&library`, keptMs: slowAnswerKeptMs }
      yield* homeReads.read(library)
      down = true
      expect(yield* homeReads.read(status)).toEqual(Option.none())
      // Served from what is kept: Radarr still doesn't answer.
      expect(yield* homeReads.read(library)).toEqual(Option.some({ version: "5.2" }))
      const kinds = (yield* (yield* Journal).since(undefined)).entries.map((entry) => entry.kind)
      expect(kinds.filter((kind) => kind.startsWith("service."))).toEqual(["service.unavailable"])
    }).pipe(Effect.provide(reads)))

  it.effect("forgets a service's answers when it says something changed, and only that service's", () =>
    Effect.gen(function*() {
      const home = yield* makeFakeHome({
        services: ["radarr", "sonarr"],
        answer: () => ({ json: { version: "5" } })
      })
      yield* home.connect
      const homeReads = yield* HomeReads
      const sonarr = { ...status, service: "sonarr" } as const
      yield* homeReads.all({ radarr: status, sonarr })
      yield* homeReads.forget("radarr")
      yield* homeReads.all({ radarr: status, sonarr })
      expect(home.calls.map((call) => call.service)).toEqual(["radarr", "sonarr", "radarr"])
    }).pipe(Effect.provide(reads)))

  it.effect("a write forgets what was kept: what it changed is read again", () =>
    Effect.gen(function*() {
      const home = yield* homeAnswering({ json: { version: "5.2" } })
      const homeReads = yield* HomeReads
      yield* homeReads.read(status)
      const grab = {
        service: "radarr",
        method: "POST",
        path: "/api/v3/release",
        body: { guid: "g", indexerId: 1 }
      } as const
      yield* Effect.ignore(homeReads.write(grab, (message) => message))
      yield* homeReads.read(status)
      expect(statusCalls(home)).toBe(2)
    }).pipe(Effect.provide(reads)))

  it.effect("counts the writes to each service it didn't refuse: a GET, a webhook or a refused write isn't one", () =>
    Effect.gen(function*() {
      let refuses = false
      yield* makeFakeHome({
        services: ["radarr", "sonarr"],
        answer: () => refuses ? { status: 404, body: "Not Found" } : { json: { version: "5.2" } }
      }).pipe(Effect.flatMap((home) => home.connect))
      const homeReads = yield* HomeReads
      const written = Effect.all([
        homeReads.writtenSoFar(),
        homeReads.writtenSoFar(["radarr"]),
        homeReads.writtenSoFar(["sonarr"])
      ])
      const grab = { service: "radarr", method: "POST", path: "/api/v3/release", body: { guid: "g" } } as const
      yield* homeReads.read(status)
      yield* homeReads.write({ service: "radarr", method: "GET", path: status.path }, (message) => message)
      yield* homeReads.forget("radarr")
      refuses = true
      yield* Effect.flip(homeReads.write(grab, (message) => message))
      expect(yield* written).toEqual([0, 0, 0])
      refuses = false
      yield* homeReads.write(grab, (message) => message)
      expect(yield* written).toEqual([1, 1, 0])
      yield* homeReads.write({ ...grab, service: "sonarr" }, (message) => message)
      expect(yield* written).toEqual([2, 1, 1])
    }).pipe(Effect.provide(reads)))

  it.effect("a GET that must succeed changes nothing: what was kept still serves", () =>
    Effect.gen(function*() {
      const home = yield* homeAnswering({ json: { version: "5.2" } })
      const homeReads = yield* HomeReads
      yield* homeReads.read(status)
      const search = { service: "radarr", method: "GET", path: "/api/v3/release?movieId=48" } as const
      yield* Effect.ignore(homeReads.write(search, (message) => message))
      yield* homeReads.read(status)
      expect(statusCalls(home)).toBe(1)
    }).pipe(Effect.provide(reads)))

  it.effect("a read given up leaves the call to the others", () =>
    Effect.gen(function*() {
      const home = yield* homeAnswering({ silent: true })
      const homeReads = yield* HomeReads
      const given = yield* Effect.forkChild(homeReads.read(status))
      const waiting = yield* Effect.forkChild(homeReads.read(status))
      yield* settle
      yield* Fiber.interrupt(given)
      yield* TestClock.adjust("15 seconds")
      expect(yield* Fiber.join(waiting)).toEqual(Option.none())
      expect(logs).toEqual(["radarr /api/v3/system/status: Quai Home didn't answer in time"])
      expect(statusCalls(home)).toBe(1)
    }).pipe(Effect.provide(reads)))
})

describe("HomeReads.all", () => {
  it.effect("skips what isn't asked or isn't reached; unavailable: the services reached that didn't answer", () =>
    Effect.gen(function*() {
      logs.length = 0
      const home = yield* makeFakeHome({
        services: ["radarr", "sonarr"],
        answer: recordedHome({
          [route]: { json: { version: "5" } },
          "radarr GET /api/v3/diskspace": { status: 500 },
          "sonarr GET /api/v3/system/status": { failed: "unreachable" }
        })
      })
      yield* home.connect
      const { values, unavailable } = yield* (yield* HomeReads).all({
        radarr: status,
        radarrDisk: { service: "radarr", path: "/api/v3/diskspace", schema: Schema.Unknown },
        sonarr: { ...status, service: "sonarr" },
        jellyfin: { service: "jellyfin", path: "/System/Info/Public", schema: Schema.Unknown },
        skipped: null
      }, { optional: ["radarrDisk"] })
      expect(values).toEqual({
        radarr: Option.some({ version: "5" }),
        radarrDisk: Option.none(),
        sonarr: Option.none(),
        jellyfin: Option.none(),
        skipped: Option.none()
      })
      expect(unavailable).toEqual(["sonarr"])
      expect(home.calls.map((call) => call.service).sort()).toEqual(["radarr", "radarr", "sonarr"])
    }).pipe(Effect.provide(reads)))
})

describe("HomeReads.write", () => {
  const refused = (message: string) => ({ _tag: "Refused" as const, message })
  const grab = {
    service: "radarr",
    method: "POST",
    path: "/api/v3/release",
    body: { guid: "g", indexerId: 1 }
  } as const

  it.effect("is the body of a 2xx; otherwise refused, in the service's words or Quai Home's", () =>
    Effect.gen(function*() {
      let answer: Answer = { status: 201, body: "ok" }
      const home = yield* makeFakeHome({ answer: () => answer })
      yield* home.connect
      const write = (yield* HomeReads).write
      expect(yield* write(grab, refused)).toBe("ok")
      answer = { status: 400, json: [{ errorMessage: "Release not found" }] }
      expect(yield* Effect.flip(write(grab, refused))).toEqual(refused("Release not found"))
      answer = { status: 502, body: "" }
      expect(yield* Effect.flip(write(grab, refused))).toEqual(refused("HTTP 502"))
      answer = { failed: "radarr is not configured" }
      expect(yield* Effect.flip(write(grab, refused))).toEqual(refused("Quai Home: radarr is not configured"))
      answer = { drop: true }
      expect(yield* Effect.flip(write(grab, refused))).toEqual(new HomeOffline({ message: offlineMessage }))
    }).pipe(Effect.provide(reads)))
})

describe("a pull, where a request comes in", () => {
  it("said by `read=now` in the query, whichever list it is for; nothing else is one", () => {
    expect(isPull("/api/fixes?read=now")).toBe(true)
    expect(isPull("/api/upcoming?unavailable=since&read=now")).toBe(true)
    expect(isPull("/api/fixes")).toBe(false)
    expect(isPull("/api/fixes?read=later")).toBe(false)
    expect(isPull("/api/search?query=read%3Dnow")).toBe(false)
    // A `?` inside a value doesn't end the query.
    expect(isPull("/api/fixes?unavailable=a?b&read=now")).toBe(true)
  })
})

describe("the answers kept", () => {
  const now = 1_000_000

  it("serve a GET on its way to every reader, then its answer for as long as its read says", () => {
    const gets = makeKeptGets<string>()
    expect(gets.find("radarr", "/queue", { now })).toBeUndefined()
    const settle = gets.begin("radarr", "/queue", "answer", { now, keptMs: 5_000 })
    // On its way: however long it takes, every reader waits for this one.
    expect(gets.find("radarr", "/queue", { now: now + 90_000 })?.answer).toBe("answer")
    settle(now + 100, true)
    expect(gets.find("radarr", "/queue", { now: now + 5_099 })?.answer).toBe("answer")
    expect(gets.find("radarr", "/queue", { now: now + 5_100 })).toBeUndefined()
    // A read that says nothing is kept a minute.
    gets.begin("radarr", "/calendar", "calendar", { now })(now, true)
    expect(gets.find("radarr", "/calendar", { now: now + 59_999 })?.answer).toBe("calendar")
    expect(gets.find("radarr", "/calendar", { now: now + 60_000 })).toBeUndefined()
    // Another service, another path: another GET.
    expect(gets.find("sonarr", "/calendar", { now: now + 200 })).toBeUndefined()
    expect(gets.find("radarr", "/calendar?tmdbId=1", { now: now + 200 })).toBeUndefined()
  })

  it("forget a GET that came back with nothing to keep", () => {
    const gets = makeKeptGets<string>()
    gets.begin("radarr", "/movie", "failed", { now })(now + 100, false)
    expect(gets.find("radarr", "/movie", { now: now + 100 })).toBeUndefined()
    expect(gets.size()).toBe(0)
  })

  it("leave a newer GET alone when an older one of the same comes back late", () => {
    const gets = makeKeptGets<string>()
    const first = gets.begin("radarr", "/movie", "first", { now })
    gets.forget()
    const second = gets.begin("radarr", "/movie", "second", { now: now + 10 })
    first(now + 20, false)
    expect(gets.find("radarr", "/movie", { now: now + 20 })?.answer).toBe("second")
    second(now + 30, true)
    first(now + 40, true)
    expect(gets.find("radarr", "/movie", { now: now + 50 })?.answer).toBe("second")
  })

  it("forget one service's, or all", () => {
    const gets = makeKeptGets<string>()
    gets.begin("radarr", "/movie", "movies", { now })(now, true)
    gets.begin("radarr", "/queue", "queue", { now })(now, true)
    gets.begin("sonarr", "/series", "series", { now })(now, true)
    gets.forget("radarr")
    expect(gets.size()).toBe(1)
    expect(gets.find("sonarr", "/series", { now: now })?.answer).toBe("series")
    gets.forget()
    expect(gets.size()).toBe(0)
  })

  it("a pull takes no answer of a GET that had left by then, even one on its way; what was read since serves it", () => {
    const gets = makeKeptGets<string>()
    gets.begin("radarr", "/calendar", "calendar", { now })(now, true)
    gets.begin("radarr", "/queue", "on its way", { now })
    const pulled = gets.mark()
    gets.begin("radarr", "/movie", "read again for the pull", { now })(now, true)
    expect(gets.find("radarr", "/calendar", { now: now, since: pulled })).toBeUndefined()
    expect(gets.find("radarr", "/queue", { now: now, since: pulled })).toBeUndefined()
    expect(gets.find("radarr", "/movie", { now: now, since: pulled })?.answer).toBe("read again for the pull")
    // Whoever doesn't pull is served what is kept, as ever.
    expect(gets.find("radarr", "/calendar", { now: now })?.answer).toBe("calendar")
    expect(gets.find("radarr", "/queue", { now: now })?.answer).toBe("on its way")
  })

  it("what hardly moves stays as long as its read says, whoever reads it: a library, 10 minutes", () => {
    const gets = makeKeptGets<string>()
    gets.begin("radarr", "/movie", "movies", { now, keptMs: 600_000 })(now, true)
    gets.begin("radarr", "/queue", "queue", { now })(now, true)
    // Another GET, 5 minutes on, clears what is kept no longer: the queue goes, the library stays.
    const later = now + 5 * 60_000
    gets.begin("sonarr", "/queue", "queue", { now: later })(later, true)
    expect(gets.find("radarr", "/movie", { now: later })?.answer).toBe("movies")
    expect(gets.find("radarr", "/queue", { now: later })).toBeUndefined()
    expect(gets.size()).toBe(2)
    expect(gets.find("radarr", "/movie", { now: now + 600_000 })).toBeUndefined()
  })

  it("don't pile up: a path asked once (a history since a moment) goes when it is too old for anyone", () => {
    const gets = makeKeptGets<string>()
    for (let minute = 0; minute < 100; minute++) {
      const at = now + minute * 60_000
      gets.begin("radarr", `/history/since?date=${at}`, "grabs", { now: at })(at, true)
    }
    expect(gets.size()).toBe(1)
    // One still on its way is never dropped, however long it takes.
    gets.begin("sonarr", "/slow", "waiting", { now })
    gets.begin("radarr", "/movie", "movies", { now: now + 10 * 3_600_000 })
    expect(gets.find("sonarr", "/slow", { now: now + 10 * 3_600_000 })?.answer).toBe("waiting")
  })

  describe("a read by POST (Transmission's RPC)", () => {
    const Version = Schema.Struct({ arguments: Schema.Struct({ version: Schema.String }) })
    const rpc = (method: string) =>
      ({ service: "transmission", path: "/transmission/rpc", body: { method }, schema: Version }) as const
    const home = Effect.gen(function*() {
      const made = yield* makeFakeHome({
        services: ["transmission"],
        answer: recordedHome({
          "transmission POST /transmission/rpc": (call) => ({
            json: { arguments: { version: (call.body as { method: string }).method } }
          })
        })
      })
      yield* made.connect
      return made
    })

    it.effect("posts its body, and is kept and shared like a GET, by its path and body", () =>
      Effect.gen(function*() {
        const made = yield* home
        const homeReads = yield* HomeReads
        const [first, again, other] = yield* Effect.all([
          homeReads.read(rpc("session-get")),
          homeReads.read(rpc("session-get")),
          homeReads.read(rpc("session-stats"))
        ], { concurrency: "unbounded" })
        expect([first, again, other].map(Option.getOrThrow).map((answer) => answer.arguments.version)).toEqual([
          "session-get",
          "session-get",
          "session-stats"
        ])
        expect(made.calls).toEqual([
          { service: "transmission", method: "POST", path: "/transmission/rpc", body: { method: "session-get" } },
          { service: "transmission", method: "POST", path: "/transmission/rpc", body: { method: "session-stats" } }
        ])
        // Kept: asked again within its time, nothing leaves.
        yield* homeReads.read(rpc("session-get"))
        expect(made.calls).toHaveLength(2)
        // Forgotten with its service's answers, as a GET is.
        yield* homeReads.forget("transmission")
        yield* homeReads.read(rpc("session-get"))
        expect(made.calls).toHaveLength(3)
      }).pipe(Effect.provide(reads)))
  })
})
