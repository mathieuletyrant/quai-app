import { describe, expect, it } from "@effect/vitest"
import { redacted } from "@quai/domain/Logs.ts"
import { Effect, Layer, Redacted } from "effect"
import { join } from "node:path"
import { HomeLogs, redactedLogs, secretsOf } from "../src/HomeLogs.ts"
import { ServiceSettings } from "../src/ServiceSettings.ts"
import { configLayer, NodeFileSystem, serviceKey, tempDir, testConfig } from "./config.ts"
import { settle } from "./fakeCloud.ts"

const consolePassword = "console-secret"

/** Quai Home's logs as main.ts records them, its services as the test config sets them, but `overrides`. */
const recordingWith = (overrides: Parameters<typeof configLayer>[0] = {}) =>
  Layer.mergeAll(
    HomeLogs.layer,
    Layer.effect(ServiceSettings, Effect.flatMap(tempDir, (dir) => ServiceSettings.make(join(dir, "services.json"))))
  ).pipe(
    Layer.provideMerge(configLayer({ password: Redacted.make(consolePassword), ...overrides })),
    Layer.provide(NodeFileSystem.layer)
  )
const recording = recordingWith()

describe("Quai Home's logs", () => {
  it.effect("keeps each line it logs, oldest first, a failure with its stack", () =>
    Effect.gen(function*() {
      yield* Effect.logInfo("linked as home 0123")
      yield* Effect.logWarning("Radarr: no answer", new Error("connect ECONNREFUSED"))
      const lines = (yield* HomeLogs).lines()
      expect(lines.map((line) => line.level)).toEqual(["Info", "Warn"])
      expect(lines[0]!.text).toBe("linked as home 0123")
      expect(lines[1]!.text).toContain("Radarr: no answer Error: connect ECONNREFUSED")
      expect(lines[1]!.text).toMatch(/\n\s+at /)
    }).pipe(Effect.provide(recording)))

  it.effect("leave Quai Home without a key, a password or a token in them", () =>
    Effect.gen(function*() {
      yield* Effect.logInfo(`GET http://radarr:7878/api/v3/movie?apikey=${serviceKey}`)
      yield* Effect.logInfo("refused http://quai-home:8788/webhooks/radarr?token=abcdef123456")
      yield* Effect.logWarning(`login refused: ${consolePassword}`)
      yield* Effect.logInfo("qBittorrent at http://admin:hunter22@qbittorrent:8080")
      const text = (yield* yield* redactedLogs).map((line) => line.text).join("\n")
      for (const secret of [serviceKey, "abcdef123456", consolePassword, "hunter22"]) {
        expect(text).not.toContain(secret)
      }
      expect(text).toContain(`apikey=${redacted}`)
      expect(text).toContain(`//${redacted}@qbittorrent:8080`)
    }).pipe(Effect.scoped, Effect.provide(recording)))

  it.effect("leave out a key changed since, from the lines logged while it was held", () =>
    Effect.gen(function*() {
      const settings = yield* ServiceSettings
      const read = yield* redactedLogs
      yield* settings.save("sonarr", { url: "http://sonarr:8989", secret: "old-sonarr-key" })
      yield* settle
      yield* Effect.logInfo("GET http://sonarr:8989/api/v3/series with X-Api-Key old-sonarr-key")
      yield* settings.save("sonarr", { url: "http://sonarr:8989", secret: "new-sonarr-key" })
      yield* settle
      const text = (yield* read).map((line) => line.text).join("\n")
      expect(text).not.toContain("old-sonarr-key")
      expect(text).toContain(`X-Api-Key ${redacted}`)
    }).pipe(Effect.scoped, Effect.provide(recordingWith({ sonarr: null }))))

  it("knows every secret it holds: the services' keys and passwords, the console's password", () => {
    const secrets = secretsOf(testConfig, Redacted.make(consolePassword))
    expect(secrets).toContain(serviceKey)
    // qBittorrent logs in with a password; a client without one, or a service not set, has none.
    expect(secrets).toContain("pw")
    expect(secrets.at(-1)).toBe(consolePassword)
    expect(secretsOf({ ...testConfig, qbittorrent: { url: "http://q", username: null, password: null } }, null))
      .not.toContain("pw")
    // Every instance's, after the first too.
    const second = { url: "http://q2", username: null, password: Redacted.make("second-pw") }
    expect(secretsOf({ ...testConfig, laterInstances: { "qbittorrent-2": second } }, null)).toContain("second-pw")
    // The access headers of a service behind a proxy are secrets too.
    const accessHeaders = { radarr: [{ name: "CF-Access-Client-Secret", value: Redacted.make("s3cr3t") }] }
    expect(secretsOf(testConfig, null, accessHeaders)).toContain("s3cr3t")
  })
})
