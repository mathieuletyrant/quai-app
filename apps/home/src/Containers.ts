import { type HomeProtocol, say } from "@quai/api"
import { HomeError } from "@quai/domain/home/HomeLink.ts"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { hostname } from "node:os"
import { configuredServices, type Endpoints, HomeConfig } from "./Config.ts"
import { ServiceSettings } from "./ServiceSettings.ts"

type HomeService = HomeProtocol.HomeService

/** A container as Docker lists it (`GET /containers/json`): only what names it. */
const Listed = Schema.Struct({
  Id: Schema.optionalKey(Schema.String),
  /** `container:<id>` for one that goes out through another's network. */
  HostConfig: Schema.optionalKey(Schema.Struct({ NetworkMode: Schema.optionalKey(Schema.String) })),
  /** Each with a leading slash. */
  Names: Schema.Array(Schema.String),
  Labels: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.String))),
  NetworkSettings: Schema.optionalKey(Schema.Struct({
    Networks: Schema.optionalKey(Schema.NullOr(Schema.Record(
      Schema.String,
      Schema.Struct({
        IPAddress: Schema.optionalKey(Schema.String),
        Aliases: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String)))
      })
    )))
  }))
})
type Listed = typeof Listed.Type
const decodeListed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Listed)))
const decodeReason = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ message: Schema.String })))

const nameOf = (container: Listed) => (container.Names[0] ?? "").replace(/^\//, "")

/**
 * Every host a container answers to on Docker's networks, in lower case as a URL's host is: its
 * name, its aliases and its addresses there, and the name of its Compose service, which Compose
 * makes an alias of.
 */
const hostsOf = (container: Listed): ReadonlyArray<string> =>
  [
    ...container.Names.map((name) => name.replace(/^\//, "")),
    ...Object.values(container.NetworkSettings?.Networks ?? {}).flatMap((network) => [
      ...(network.Aliases ?? []),
      ...(network.IPAddress === undefined || network.IPAddress === "" ? [] : [network.IPAddress])
    ]),
    ...(container.Labels?.["com.docker.compose.service"] === undefined
      ? []
      : [container.Labels["com.docker.compose.service"]])
  ].map((host) => host.toLowerCase())

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

/** Whether `named` is this container: its id, the start of it (as its own hostname is), or one of its names. */
const isCalled = (container: Listed, named: string) =>
  named !== "" &&
  ((container.Id?.startsWith(named) ?? false) || container.Names.some((name) => name.replace(/^\//, "") === named))

/**
 * The containers another goes out through (a VPN's, for the download client behind it), which that
 * other names by id or by name: restarted, the other loses its network.
 */
const lending = (listed: ReadonlyArray<Listed>): ReadonlyArray<Listed> => {
  const lenders = listed.flatMap((container) =>
    /^container:(.+)$/.exec(container.HostConfig?.NetworkMode ?? "")?.[1] ?? []
  )
  return listed.filter((container) => lenders.some((lender) => isCalled(container, lender)))
}

/**
 * Each service's container (GLOSSARY), by its name: the one container its address's host names.
 * None for a host two containers answer to, none for a container two services' addresses name,
 * none for one another container goes out through (restarting it would cut the other), and never
 * Quai Home's `own`, named by its hostname.
 */
export const containersOf = (
  endpoints: Endpoints,
  listed: ReadonlyArray<Listed>,
  own = ""
): ReadonlyMap<HomeService, string> => {
  const kept = [...lending(listed), ...listed.filter((container) => isCalled(container, own))]
  const named = configuredServices(endpoints).flatMap((service): ReadonlyArray<readonly [HomeService, string]> => {
    const host = hostOf(endpoints[service]!.url)
    const answering = listed.filter((container) => host !== undefined && hostsOf(container).includes(host))
    return answering.length === 1 && !kept.includes(answering[0]!) ? [[service, nameOf(answering[0]!)]] : []
  })
  return new Map(named.filter(([, name]) => named.filter(([, other]) => other === name).length === 1))
}

/** Docker as the console's Services page shows it. */
export type DockerState =
  | { readonly _tag: "NotSet" }
  | { readonly _tag: "NotAnswering"; readonly reason: string }
  | { readonly _tag: "Answering"; readonly containers: ReadonlyMap<HomeService, string> }

/** Docker's list is quick; a silent Docker mustn't hold the Services screen. */
const listTimeoutMs = 3000
/**
 * Docker gives a container 10 seconds to stop by itself before it kills it, then starts it. Under
 * the minute the app's request has: Docker's own word reaches the iPhone, not a timeout on the way.
 */
const restartTimeoutMs = 40_000
/** A refusal is a sentence: more than this is a page (a proxy's), not a reason. */
const longestReason = 200
/** What Docker listed, or that it didn't answer, is kept this long: the Services screen asks at every read. */
const keptFor = "20 seconds"

const failed = (message: string) => new HomeError({ reason: "failed", message })

/**
 * Docker, asked at `QUAI_DOCKER_URL` (a socket proxy, never the socket itself) for two things: the
 * containers, to find each service's, and one of them restarted. Not set: no container is found.
 */
export class Containers extends Context.Service<Containers, {
  readonly state: Effect.Effect<DockerState>
  /** The services whose container was found. */
  readonly found: Effect.Effect<ReadonlyArray<HomeService>>
  /** Restarts a service's container and waits for Docker to be done; fails with Docker's reason. */
  readonly restart: (service: HomeService) => Effect.Effect<void, HomeError>
}>()("quai-home/Containers") {
  static readonly layer = Layer.effect(
    Containers,
    Effect.gen(function*() {
      const { dockerUrl } = yield* HomeConfig
      const settings = yield* ServiceSettings
      const client = yield* HttpClient.HttpClient

      /** Docker's answer to `request`, or why there's none: its own words when it refuses. */
      const ask = (request: HttpClientRequest.HttpClientRequest, timeoutMs: number) =>
        Effect.gen(function*() {
          const response = yield* client.execute(request)
          const body = yield* response.text
          if (response.status < 400) return body
          // Gone since it was listed: said without its name, which stays in Quai Home.
          if (response.status === 404) return yield* failed(say("docker.noContainer"))
          const reason = Option.match(decodeReason(body), {
            onNone: () => body.trim() === "" ? `HTTP ${response.status}` : body.trim(),
            onSome: (said) => said.message
          })
          return yield* failed(reason.slice(0, longestReason))
        }).pipe(
          Effect.timeout(timeoutMs),
          Effect.catchTag("TimeoutError", () => failed(say("calls.timedOut"))),
          Effect.catchTag("HttpClientError", () => failed(say("serviceAuth.unreachable")))
        )

      const read = (url: string): Effect.Effect<DockerState> =>
        // Every container, a stopped one too: the one of a service that doesn't answer may have exited.
        ask(HttpClientRequest.get(`${url}/containers/json?all=true`), listTimeoutMs).pipe(
          Effect.flatMap((body) =>
            Option.match(decodeListed(body), {
              onNone: () => Effect.fail(failed(say("calls.unreadable"))),
              onSome: (listed) => Effect.succeed(listed)
            })
          ),
          Effect.flatMap((listed) =>
            Effect.map(
              settings.current,
              (endpoints): DockerState => ({
                _tag: "Answering",
                containers: containersOf(endpoints, listed, hostname())
              })
            )
          ),
          Effect.catchTag(
            "HomeError",
            (error) => Effect.succeed<DockerState>({ _tag: "NotAnswering", reason: error.message })
          )
        )

      const state = dockerUrl === null
        ? Effect.succeed<DockerState>({ _tag: "NotSet" })
        : yield* Effect.cachedWithTTL(read(dockerUrl), keptFor)

      return {
        state,
        found: Effect.map(state, (docker) => docker._tag === "Answering" ? [...docker.containers.keys()] : []),
        restart: (service) =>
          Effect.gen(function*() {
            const docker = yield* state
            const name = docker._tag === "Answering" ? docker.containers.get(service) : undefined
            if (dockerUrl === null || name === undefined) {
              return yield* failed(docker._tag === "NotAnswering" ? docker.reason : say("docker.noContainer"))
            }
            yield* ask(
              HttpClientRequest.post(`${dockerUrl}/containers/${encodeURIComponent(name)}/restart`),
              restartTimeoutMs
            )
          })
      }
    })
  )
}
