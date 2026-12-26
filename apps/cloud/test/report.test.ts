import { describe, expect, it } from "@effect/vitest"
import { DeviceAuth, isSaid, journalId, maxJournalPage, QuaiApi, said } from "@quai/api"
import { englishPart, maxLogLineLength, recordLogs, redact, redacted } from "@quai/domain/Logs.ts"
import { PublicAccess } from "@quai/domain/PublicAccess.ts"
import { Cause, Effect, Exit, Layer, Option } from "effect"
import { HttpClientRequest } from "effect/http"
import { HttpApiMiddleware, HttpApiTest } from "effect/http-api"
import { makeFakeHome } from "./fakeHome.ts"
import { testAppWith } from "./testApp.ts"

const noPublicAccess = Layer.succeed(PublicAccess, PublicAccess.make(Option.none(), []))

const logged = [
  { at: 1_000, level: "Info", text: "linked as home 0123" },
  { at: 2_000, level: "Warn", text: "Radarr: no answer" }
]

/** The routes on a Quai Home that logged `logged`; none: a server that keeps no logs. */
const appWith = (recentLogs?: typeof logged) =>
  testAppWith(noPublicAccess, undefined, undefined, {
    version: "3.42.0",
    startedAt: 0,
    ...(recentLogs === undefined ? {} : { recentLogs: Effect.succeed(recentLogs) })
  })

/** A fake Quai Home connected with these journal lines, and the report route as a paired iPhone and as no one. */
const pairedReport = (kinds: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    const home = yield* makeFakeHome()
    home.journal.push(...kinds.map((kind, index) => ({
      id: journalId(10_000 + index, "h", index),
      at: 10_000 + index,
      level: "info" as const,
      source: "home" as const,
      kind,
      text: kind
    })))
    yield* home.connect
    const qr = yield* (yield* HttpApiTest.groups(QuaiApi, ["console"])).console.createPairingCode({
      payload: { serverUrls: [] }
    })
    const { token } = yield* (yield* HttpApiTest.groups(QuaiApi, ["devices"])).devices.pair({
      payload: { name: "iPhone", apnsEnvironment: "development", pushToStartToken: "pts-1", code: qr.code }
    })
    const anonymous = (yield* HttpApiTest.groups(QuaiApi, ["report"])).report
    const phone = (yield* HttpApiTest.groups(QuaiApi, ["report"]).pipe(
      Effect.provide(
        HttpApiMiddleware.layerClient(
          DeviceAuth,
          ({ request, next }) => next(HttpClientRequest.bearerToken(request, token))
        )
      )
    )).report
    return { anonymous, phone }
  })

describe("a report's part from Quai Home", () => {
  it.effect("says its version, its logs and the journal's lines of every kind, to a paired iPhone only", () =>
    Effect.gen(function*() {
      const { anonymous, phone } = yield* pairedReport(["webhook.received", "media.grabbed", "push.refused"])
      expect(Exit.isFailure(yield* Effect.exit(anonymous.homeReport()))).toBe(true)

      const report = yield* phone.homeReport()
      expect(report.version).toBe("3.42.0")
      expect(report.logs).toEqual(logged)
      // Quai's plumbing too, which the app's journal leaves out: newest first.
      expect(report.journal.map((entry) => entry.kind).slice(0, 3)).toEqual([
        "push.refused",
        "media.grabbed",
        "webhook.received"
      ])
    }).pipe(Effect.provide(appWith(logged))))

  it.effect("has no logs from a server that keeps none, and at most its share of the journal", () =>
    Effect.gen(function*() {
      const kinds = Array.from({ length: maxJournalPage + 5 }, (_, index) => `kind.${index}`)
      const report = yield* (yield* pairedReport(kinds)).phone.homeReport()
      expect(report.logs).toEqual([])
      expect(report.journal).toHaveLength(maxJournalPage)
      expect(report.journal[0]!.kind).toBe(`kind.${maxJournalPage + 4}`)
    }).pipe(Effect.provide(appWith())))
})

describe("Quai Home's logs, kept for a report", () => {
  it("are in English, whatever they hold: a text of Quai Home's, an error with one, a value with one", () => {
    const refused = said({ en: "Radarr refused it", fr: "Radarr l'a refusé" })
    expect(englishPart(`not sent: ${refused}`)).toBe("not sent: Radarr refused it")
    expect(englishPart({ message: refused, status: 502 })).toEqual({ message: "Radarr refused it", status: 502 })
    const printed = String(englishPart(new Error(refused)))
    expect(printed).toContain("Error: Radarr refused it")
    expect(isSaid(printed)).toBe(false)
    // What holds none is printed as it was, not a copy of it.
    const plain = { status: 502 }
    expect(englishPart(plain)).toBe(plain)

    const recorder = recordLogs(2)
    recorder.logger.log({
      message: ["not sent", { message: refused }],
      cause: Cause.fail(new Error(refused)),
      logLevel: "Warn",
      date: new Date(5_000),
      fiber: undefined as never
    })
    const line = recorder.lines()[0]!.text
    expect(line).toContain("not sent {\"message\":\"Radarr refused it\"}")
    expect(isSaid(line)).toBe(false)
  })

  it("keeps the last lines, oldest first, with the cause and its stack; a huge line is cut", () => {
    const recorder = recordLogs(2)
    const log = (message: unknown, cause: Cause.Cause<unknown> = Cause.empty) =>
      recorder.logger.log({ message, cause, logLevel: "Warn", date: new Date(5_000), fiber: undefined as never })
    log(["first"])
    log(["second", { status: 502 }])
    log(["third"], Cause.fail(new Error("socket hang up")))
    const lines = recorder.lines()
    expect(lines.map((line) => line.text.split("\n")[0])).toEqual(["second {\"status\":502}", "third"])
    expect(lines[1]!.text).toContain("socket hang up")
    expect(lines[1]).toMatchObject({ at: 5_000, level: "Warn" })

    log(["x".repeat(maxLogLineLength * 2)])
    expect(recorder.lines()[1]!.text).toHaveLength(maxLogLineLength + 1)
  })

  it("takes out each secret it is given, wherever it is, and what looks like one", () => {
    const text = [
      "GET http://radarr:7878/api/v3/movie?apikey=0123456789abcdef&page=2",
      "webhook http://home:8788/webhooks/sonarr?token=t0k3n",
      "proxy http://user:p4ss@gluetun:8000",
      "Authorization: Bearer abc.def-123",
      "header X-Api-Key: 9f9f9f9f9f",
      "key s3cr3t-key said twice: s3cr3t-key"
    ].join("\n")
    const out = redact(text, ["s3cr3t-key", "abc", ""])
    for (const secret of ["0123456789abcdef", "t0k3n", "p4ss", "abc.def-123", "9f9f9f9f9f", "s3cr3t-key"]) {
      expect(out).not.toContain(secret)
    }
    expect(out).toContain(`apikey=${redacted}&page=2`)
    expect(out).toContain(`http://${redacted}@gluetun:8000`)
    // A password may hold an `@`: the login runs to the last one before the host.
    expect(redact("qBittorrent at http://admin:p@ss@word@qbittorrent:8080/api and mail@example.com", []))
      .toBe(`qBittorrent at http://${redacted}@qbittorrent:8080/api and mail@example.com`)
    // A secret of 3 characters would take out parts of words: left.
    expect(redact("a tabcd", ["abc"])).toBe("a tabcd")
    expect(redact("nothing to hide", [])).toBe("nothing to hide")
  })
})
