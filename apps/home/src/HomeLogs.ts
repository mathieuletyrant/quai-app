import { type HomeLogLine, instanceIds } from "@quai/api"
import { EnglishLogs, recordLogs, redact } from "@quai/domain/Logs.ts"
import { Context, Effect, Layer, Logger, PubSub, Redacted } from "effect"
import { endpointAt, type Endpoints, HomeConfig } from "./Config.ts"
import { ServiceSettings } from "./ServiceSettings.ts"

/** Quai Home's logs since it started, kept in memory for a report, beside what it prints. */
export class HomeLogs extends Context.Service<HomeLogs, {
  /** Oldest first, as logged: with their secrets. */
  readonly lines: () => ReadonlyArray<HomeLogLine>
}>()("quai-home/HomeLogs") {
  /** Records every line logged where it is provided, the console's logger kept, its lines in English. */
  static readonly layer = Layer.unwrap(Effect.sync(() => {
    const recorder = recordLogs()
    return Layer.mergeAll(
      Layer.succeed(HomeLogs, { lines: recorder.lines }),
      Logger.layer([recorder.logger], { mergeWithExisting: true }),
      EnglishLogs
    )
  }))
}

/**
 * The secrets Quai Home holds, wherever they are set: each service's key or password and its access
 * headers, the console's password.
 */
export const secretsOf = (
  endpoints: Endpoints,
  consolePassword: Redacted.Redacted<string> | null,
  accessHeaders: HomeConfig["Service"]["accessHeaders"] = {}
) => {
  const secrets = instanceIds.flatMap((service) => {
    const access = (accessHeaders[service] ?? []).map((header) => Redacted.value(header.value))
    const endpoint = endpointAt(endpoints, service)
    if (endpoint === null) return access
    if ("apiKey" in endpoint) return [Redacted.value(endpoint.apiKey), ...access]
    return endpoint.password === null ? access : [Redacted.value(endpoint.password), ...access]
  })
  return consolePassword === null ? secrets : [...secrets, Redacted.value(consolePassword)]
}

/**
 * Quai Home's logs as a report carries them: each secret it held since it started taken out (a key
 * changed since was in the lines logged before), and the shape of others.
 */
export const redactedLogs = Effect.gen(function*() {
  const logs = yield* HomeLogs
  const settings = yield* ServiceSettings
  const config = yield* HomeConfig
  const held = new Set<string>()
  const hold = Effect.map(Effect.all([settings.current, settings.accessHeaders]), ([endpoints, accessHeaders]) => {
    for (const secret of secretsOf(endpoints, config.password, accessHeaders)) held.add(secret)
  })
  const changes = yield* settings.changes
  yield* hold
  yield* Effect.forkScoped(Effect.forever(Effect.andThen(PubSub.take(changes), hold)))
  return Effect.map(hold, () => logs.lines().map((line) => ({ ...line, text: redact(line.text, [...held]) })))
})
