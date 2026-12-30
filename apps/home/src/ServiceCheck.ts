import {
  type HomeProtocol,
  type InstanceId,
  journalSourceNames,
  say,
  type ServiceCheck,
  serviceOf,
  takesLogin
} from "@quai/api"
import { BazarrStatus, bazarrStatusRead } from "@quai/domain/integrations/bazarr.ts"
import { probes } from "@quai/domain/integrations/health.ts"
import { versionRead as jellyfinVersionRead } from "@quai/domain/integrations/jellyfin.ts"
import { xmlRpcAnswer } from "@quai/domain/integrations/xmlRpc.ts"
import { Effect, Option, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { ServiceAuth } from "./ServiceAuth.ts"

/** How the Services page checks a service: what it reads there, and the version the answer says. */
interface ServiceCheckRead {
  /** A route that needs the key (a public one would answer even with a wrong key), and that says nothing secret. */
  readonly path: string
  /** Sent by POST, as its RPC reads: text is XML, anything else JSON. Without one, a GET. */
  readonly body?: unknown
  /** The version a 2xx answer says; none when it says none Quai reads. */
  readonly readVersion: (answer: string) => Option.Option<string>
}

/** The version in a JSON answer that has this shape. */
const versionReader = <A>(answerSchema: Schema.Codec<A, unknown>, versionOf: (answer: A) => string | undefined) => {
  const decodeAnswer = Schema.decodeUnknownOption(Schema.fromJsonString(answerSchema))
  return (answer: string) => Option.flatMapNullishOr(decodeAnswer(answer), versionOf)
}

/** `{"version": "6.0.4"}`, as most services say it. */
const readVersionField = versionReader(Schema.Struct({ version: Schema.String }), (answer) => answer.version)
/** A JSON-RPC's answer to a call for its version. */
const readResultField = versionReader(Schema.Struct({ result: Schema.String }), (answer) => answer.result)

const serviceCheckReads: Record<HomeProtocol.HomeService, ServiceCheckRead> = {
  radarr: { path: "/api/v3/system/status", readVersion: readVersionField },
  sonarr: { path: "/api/v3/system/status", readVersion: readVersionField },
  prowlarr: { path: "/api/v1/system/status", readVersion: readVersionField },
  qbittorrent: {
    path: "/api/v2/app/version",
    // Plain text: "v5.1.2".
    readVersion: (answer) => Option.filter(Option.some(answer.trim()), (text) => /^v?\d[\w.-]*$/.test(text))
  },
  // `session-get`: "4.0.5 (a6fe2a64aa)", its build left out.
  transmission: {
    ...probes.transmission,
    readVersion: versionReader(
      Schema.Struct({ arguments: Schema.Struct({ version: Schema.String }) }),
      (answer) => answer.arguments.version.split(" ")[0]
    )
  },
  deluge: { ...probes.deluge, readVersion: readResultField },
  rtorrent: {
    ...probes.rtorrent,
    readVersion: (answer) => Option.filter(xmlRpcAnswer(answer), (version) => typeof version === "string")
  },
  nzbget: { ...probes.nzbget, readVersion: readResultField },
  // Its queue, a job at most: its version, which needs the key (its `mode=version` answers without).
  sabnzbd: {
    path: "/api?mode=queue&limit=1&output=json",
    readVersion: versionReader(
      Schema.Struct({ queue: Schema.Struct({ version: Schema.String }) }),
      (answer) => answer.queue.version
    )
  },
  // `Version`, with a capital, as its public route says it.
  jellyfin: {
    path: "/System/Info",
    readVersion: versionReader(jellyfinVersionRead.schema, (version) => version)
  },
  // The server's own description, which needs the token: "1.41.3.9314-a0bfb8370", its build left out.
  plex: {
    path: "/",
    readVersion: versionReader(
      Schema.Struct({ MediaContainer: Schema.Struct({ version: Schema.String }) }),
      (answer) => answer.MediaContainer.version.split("-")[0]
    )
  },
  // Its build, which only an administrator reads: Quai reads Silo with an administrator's key. It has no
  // release yet, its images are tagged by it (`build-2069`).
  silo: {
    path: "/api/v2/admin/system/build",
    readVersion: versionReader(
      Schema.Struct({ build_number: Schema.Number }),
      (answer) => answer.build_number > 0 ? `build-${answer.build_number}` : undefined
    )
  },
  reclaimerr: { path: "/api/v1/system", readVersion: readVersionField },
  // Its status, as JSON though it says `text/html`.
  maintainerr: { path: "/api/app/status", readVersion: readVersionField },
  seerr: { path: "/api/v1/auth/me", readVersion: readVersionField },
  cleanuparr: { path: "/api/jobs/QueueCleaner", readVersion: readVersionField },
  // Its VPN's status: refused (401) unless its role allows the route with this key.
  gluetun: { path: "/v1/vpn/status", readVersion: readVersionField },
  bazarr: {
    path: bazarrStatusRead.path,
    readVersion: versionReader(BazarrStatus, (answer) => answer.data.bazarr_version)
  },
  // Its RPC, which needs the token.
  spotarr: { ...probes.spotarr, readVersion: readVersionField }
}

/** What an answer means: reached (with its version when it says one), the key refused, or another failure. */
export const verdict = (
  service: HomeProtocol.HomeService,
  status: number,
  body: string,
  name = journalSourceNames[service]
): ServiceCheck => {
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
  return Option.match(
    Option.map(serviceCheckReads[service].readVersion(body), (versionText) => versionText.replace(/^v/, "")),
    {
      onNone: () => ({ outcome: "ok", message: say("serviceCheck.reached", { service: name }) }),
      onSome: (versionNumber) => ({ outcome: "ok", message: `${name} ${versionNumber}`, version: versionNumber })
    }
  )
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
export const checkService = (id: InstanceId) =>
  Effect.flatMap(reachService(id), (check) => {
    const scopes = scopePaths[serviceOf(id)] ?? []
    if (scopes.length === 0 || check.outcome !== "ok") return Effect.succeed(check)
    return Effect.reduce(scopes, () => check, (checkSoFar: ServiceCheck, scope) =>
      Effect.gen(function*() {
        const auth = yield* ServiceAuth
        const response = yield* auth.execute(id, HttpClientRequest.get(scope.path))
        return withScope(checkSoFar, scope, response.status)
      }).pipe(Effect.timeout("10 seconds"), Effect.orElseSucceed(() => checkSoFar)))
  })

const reachService = (id: InstanceId) =>
  Effect.gen(function*() {
    const auth = yield* ServiceAuth
    const service = serviceOf(id)
    const name = yield* auth.nameOf(id)
    const { body, path } = serviceCheckReads[service]
    const request = body === undefined
      ? HttpClientRequest.get(path)
      : typeof body === "string"
      ? HttpClientRequest.bodyText(HttpClientRequest.post(path), body, "text/xml")
      : HttpClientRequest.bodyJsonUnsafe(HttpClientRequest.post(path), body)
    return yield* auth.execute(id, request).pipe(
      Effect.flatMap((response) =>
        Effect.map(response.text, (answer) => verdict(service, response.status, answer, name))
      ),
      Effect.timeout("10 seconds"),
      Effect.catch((error): Effect.Effect<ServiceCheck> => {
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
