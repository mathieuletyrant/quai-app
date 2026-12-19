import type { HomeLogLine } from "@quai/api"
import { recordLogs, redact } from "@quai/domain/Logs.ts"
import { Context, Effect, Layer, Logger, Redacted } from "effect"
import { allServices, type Endpoints, HomeConfig } from "./Config.ts"
import { ServiceSettings } from "./ServiceSettings.ts"

/** Quai Home's logs since it started, kept in memory for a report, beside what it prints. */
export class HomeLogs extends Context.Service<HomeLogs, {
  /** Oldest first, as logged: with their secrets. */
  readonly lines: () => ReadonlyArray<HomeLogLine>
}>()("quai-home/HomeLogs") {
  /** Records every line logged where it is provided, the console's logger kept. */
  static readonly layer = Layer.unwrap(Effect.sync(() => {
    const recorder = recordLogs()
    return Layer.mergeAll(
      Layer.succeed(HomeLogs, { lines: recorder.lines }),
      Logger.layer([recorder.logger], { mergeWithExisting: true })
    )
  }))
}

/** The secrets Quai Home holds, wherever they are set: each service's key or password, the console's password. */
export const secretsOf = (endpoints: Endpoints, consolePassword: Redacted.Redacted<string> | null) => {
  const secrets = allServices.flatMap((service) => {
    const endpoint = endpoints[service]
    if (endpoint === null) return []
    if ("apiKey" in endpoint) return [Redacted.value(endpoint.apiKey)]
    return endpoint.password === null ? [] : [Redacted.value(endpoint.password)]
  })
  return consolePassword === null ? secrets : [...secrets, Redacted.value(consolePassword)]
}

/** Quai Home's logs as a report carries them: each secret it holds now, and the shape of others, taken out. */
export const redactedLogs = Effect.gen(function*() {
  const logs = yield* HomeLogs
  const settings = yield* ServiceSettings
  const config = yield* HomeConfig
  return Effect.map(settings.current, (endpoints) => {
    const secrets = secretsOf(endpoints, config.password)
    return logs.lines().map((line) => ({ ...line, text: redact(line.text, secrets) }))
  })
})
