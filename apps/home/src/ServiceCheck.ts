import { type HomeProtocol, journalSourceNames, say, type ServiceCheck, takesLogin } from "@quai/api"
import { BazarrStatus, bazarrStatusRead } from "@quai/domain/integrations/bazarr.ts"
import { probes } from "@quai/domain/integrations/health.ts"
import { versionRead as jellyfinVersionRead } from "@quai/domain/integrations/jellyfin.ts"
import { xmlRpcAnswer } from "@quai/domain/integrations/xmlRpc.ts"
import { Effect, Option, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { ServiceAuth } from "./ServiceAuth.ts"

/**
 * What the Services page reads to check a service: a route that needs the key (a public one would
 * answer even with a wrong key), and that says nothing secret.
 */
export const checkPaths: Record<HomeProtocol.HomeService, string | { readonly path: string; readonly body: unknown }> =
  {
    radarr: "/api/v3/system/status",
    sonarr: "/api/v3/system/status",
    prowlarr: "/api/v1/system/status",
    qbittorrent: "/api/v2/app/version",
    // Its RPC reads by POST: its version, which needs its login.
    transmission: probes.transmission as { readonly path: string; readonly body: unknown },
    deluge: probes.deluge as { readonly path: string; readonly body: unknown },
    rtorrent: probes.rtorrent as { readonly path: string; readonly body: unknown },
    // Its JSON-RPC reads by POST: its version, which needs its login.
    nzbget: probes.nzbget as { readonly path: string; readonly body: unknown },
    // Its queue, a job at most: its version, which needs the key (its `mode=version` answers without).
    sabnzbd: "/api?mode=queue&limit=1&output=json",
    jellyfin: "/System/Info",
    // The server's own description: its version, which needs the token.
    plex: "/",
    // Its build, which only an administrator reads: Quai reads Silo with an administrator's key.
    silo: "/api/v2/admin/system/build",
    reclaimerr: "/api/v1/system",
    // Its status, as JSON though it says `text/html`: its version.
    maintainerr: "/api/app/status",
    seerr: "/api/v1/auth/me",
    cleanuparr: "/api/jobs/QueueCleaner",
    // Its VPN's status: refused (401) unless its role allows the route with this key.
    gluetun: "/v1/vpn/status",
    bazarr: bazarrStatusRead.path,
    // Its version, by its RPC, which needs the token.
    spotarr: probes.spotarr as { readonly path: string; readonly body: unknown }
  }

const decodeVersion = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ version: Schema.String })))

/** Transmission's `session-get`: "4.0.5 (a6fe2a64aa)", its build left out. */
const decodeRpcVersion = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ arguments: Schema.Struct({ version: Schema.String }) }))
)

/** Plex's `/`: "1.41.3.9314-a0bfb8370", its build left out. */
const decodePlexVersion = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ MediaContainer: Schema.Struct({ version: Schema.String }) }))
)

/** Jellyfin's `/System/Info` says its version as its public route does: `Version`, with a capital. */
const decodeJellyfinVersion = Schema.decodeUnknownOption(Schema.fromJsonString(jellyfinVersionRead.schema))

/** Silo's build: it has no release yet, its images are tagged by it (`build-2069`). */
const decodeSiloBuild = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ build_number: Schema.Number }))
)

const decodeResultVersion = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ result: Schema.String }))
)

/** SABnzbd's queue: its version with it. */
const decodeQueueVersion = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ queue: Schema.Struct({ version: Schema.String }) }))
)

const decodeBazarrVersion = Schema.decodeUnknownOption(Schema.fromJsonString(BazarrStatus))

/** The version a 2xx answer says, each service its own way; none when it says none Quai reads. */
const versionOf = (service: HomeProtocol.HomeService, body: string): Option.Option<string> => {
  switch (service) {
    // qBittorrent answers its version as plain text: "v5.1.2".
    case "qbittorrent":
      return Option.some(body.trim()).pipe(Option.filter((text) => /^v?\d[\w.-]*$/.test(text)))
    case "transmission":
      return Option.map(decodeRpcVersion(body), (decoded) => decoded.arguments.version.split(" ")[0]!)
    // Deluge's JSON-RPC, and NZBGet's: `result` is the version.
    case "deluge":
    case "nzbget":
      return Option.map(decodeResultVersion(body), (decoded) => decoded.result)
    case "rtorrent":
      return Option.filter(xmlRpcAnswer(body), (version) => typeof version === "string") as Option.Option<string>
    case "sabnzbd":
      return Option.map(decodeQueueVersion(body), (decoded) => decoded.queue.version)
    case "plex":
      return Option.map(decodePlexVersion(body), (decoded) => decoded.MediaContainer.version.split("-")[0]!)
    case "jellyfin":
      return decodeJellyfinVersion(body)
    case "silo":
      return decodeSiloBuild(body).pipe(
        Option.filter((decoded) => decoded.build_number > 0),
        Option.map((decoded) => `build-${decoded.build_number}`)
      )
    case "bazarr":
      return Option.map(decodeBazarrVersion(body), (decoded) => decoded.data.bazarr_version)
    default:
      return Option.map(decodeVersion(body), (decoded) => decoded.version)
  }
}

/** What an answer means: reached (with its version when it says one), the key refused, or another failure. */
export const verdict = (service: HomeProtocol.HomeService, status: number, body: string): ServiceCheck => {
  const name = journalSourceNames[service]
  if (status === 401 || status === 403) {
    const message = takesLogin(service)
      ? say("serviceCheck.loginRefused", { service: name, status })
      : say("serviceCheck.keyRefused", { service: name, status })
    return { outcome: "refused", message }
  }
  if (status < 200 || status >= 300) {
    return {
      outcome: "failed",
      message: say("serviceCheck.answered", { service: name, status })
    }
  }
  return Option.match(Option.map(versionOf(service, body), (raw) => raw.replace(/^v/, "")), {
    onNone: () => ({ outcome: "ok", message: say("serviceCheck.reached", { service: name }) }),
    onSome: (versionNumber) => ({ outcome: "ok", message: `${name} ${versionNumber}`, version: versionNumber })
  })
}

/** A scope a key may lack, the call that needs it, and what Quai can't do without it (a said text). */
export interface ScopeCheck {
  readonly path: string
  readonly scope: string
  readonly without: string
}

/**
 * Reclaimerr's key may lack a scope Quai reads with: its event feed (`events:read`), which tells what
 * it deleted, and its deletion task (`tasks:read`), which tells when. The other reads work without
 * them, so the check says it rather than fails.
 */
export const scopePaths: Partial<Record<HomeProtocol.HomeService, ReadonlyArray<ScopeCheck>>> = {
  reclaimerr: [
    {
      path: "/api/v1/events?limit=1",
      scope: "events:read",
      without: say("serviceCheck.withoutEvents")
    },
    {
      path: "/api/v1/tasks/delete_cleanup_candidates",
      scope: "tasks:read",
      without: say("serviceCheck.withoutTasks")
    }
  ]
}

/** A check that passed, with what a scope Reclaimerr refused (HTTP 401 or 403) leaves out. */
export const withScope = (check: ServiceCheck, scope: ScopeCheck, status: number): ServiceCheck =>
  check.outcome === "ok" && (status === 401 || status === 403)
    ? {
      ...check,
      message: say("serviceCheck.scopeLacking", { check: check.message, scope: scope.scope, without: scope.without })
    }
    : check

/** Reaches the service with its address and key as they are now. Never fails: what went wrong is the check's outcome. */
export const checkService = (service: HomeProtocol.HomeService) =>
  Effect.flatMap(reachService(service), (check) => {
    const scopes = scopePaths[service] ?? []
    if (scopes.length === 0 || check.outcome !== "ok") return Effect.succeed(check)
    return Effect.reduce(scopes, () => check, (checked: ServiceCheck, scope) =>
      Effect.gen(function*() {
        const auth = yield* ServiceAuth
        const response = yield* auth.execute(service, HttpClientRequest.get(scope.path))
        return withScope(checked, scope, response.status)
      }).pipe(Effect.timeout("10 seconds"), Effect.orElseSucceed(() => checked)))
  })

const reachService = (service: HomeProtocol.HomeService) =>
  Effect.gen(function*() {
    const auth = yield* ServiceAuth
    const check = checkPaths[service]
    const request = typeof check === "string"
      ? HttpClientRequest.get(check)
      : typeof check.body === "string"
      ? HttpClientRequest.bodyText(HttpClientRequest.post(check.path), check.body, "text/xml")
      : HttpClientRequest.bodyJsonUnsafe(HttpClientRequest.post(check.path), check.body)
    return yield* auth.execute(service, request).pipe(
      Effect.flatMap((response) => Effect.map(response.text, (body) => verdict(service, response.status, body))),
      Effect.timeout("10 seconds"),
      Effect.catch((error): Effect.Effect<ServiceCheck> => {
        const name = journalSourceNames[service]
        // Anything but a `ServiceError` is the request itself failing: no answer either.
        const why = error._tag === "ServiceError" ? error.why : "unreachable"
        return Effect.succeed(
          why !== "unreachable"
            ? {
              outcome: why === "notConfigured" ? "failed" : "refused",
              message: say("serviceCheck.failed", { service: name, message: error.message })
            }
            : {
              outcome: "unreachable",
              message: say("serviceCheck.noAnswer", { service: name })
            }
        )
      })
    )
  })
