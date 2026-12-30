import {
  ConsoleSession,
  consoleSession,
  type DockerSetup,
  HomeConsoleApi,
  type HomeOverview,
  HomeProtocol,
  type InstanceId
} from "@quai/api"
import { isConsolePath } from "@quai/domain/home/HomeLink.ts"
import { homeUpdate } from "@quai/domain/Version.ts"
import { Effect, Layer, Option, Redacted } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { CloudSeen } from "./CloudSeen.ts"
import { cloudAppUrl, HomeConfig } from "./Config.ts"
import { ConsoleAuth, sessionMs } from "./ConsoleAuth.ts"
import { Containers } from "./Containers.ts"
import { HomeKey } from "./HomeKey.ts"
import { Link } from "./Link.ts"
import { LocalHome } from "./LocalHome.ts"
import { homeOpenApi } from "./OpenApiDocument.ts"
import { ServiceAuth } from "./ServiceAuth.ts"
import { checkService } from "./ServiceCheck.ts"
import { ServiceSettings } from "./ServiceSettings.ts"
import { TrackerAccounts } from "./TrackerAccounts.ts"
import { homeVersion } from "./Version.ts"

const cookieName = "quai_session"

/** The session cookie: plain HTTP on the LAN is the usual case, so not `Secure`. */
const cookieOptions = { httpOnly: true, secure: false, sameSite: "strict", path: "/" } as const

const sessionOf = (request: HttpServerRequest.HttpServerRequest) => request.cookies[cookieName]

/** `/home-api` and `/console-api` need a session: 401 without one. */
export const ConsoleSessionLive = Layer.effect(
  ConsoleSession,
  Effect.gen(function*() {
    const auth = yield* ConsoleAuth
    return {
      cookie: (httpEffect, { credential }) =>
        Effect.gen(function*() {
          if ((yield* auth.access(Redacted.value(credential))) !== "signedIn") {
            return yield* Effect.fail(new HttpApiError.Unauthorized())
          }
          return yield* httpEffect
        })
    }
  })
)

const SessionHandlers = HttpApiBuilder.group(HomeConsoleApi, "session", (handlers) =>
  Effect.gen(function*() {
    const auth = yield* ConsoleAuth
    return handlers
      .handle("access", () =>
        Effect.gen(function*() {
          const request = yield* HttpServerRequest.HttpServerRequest
          return { state: yield* auth.access(sessionOf(request)) }
        }))
      .handle("signIn", ({ payload }) =>
        Effect.flatMap(auth.signIn(payload.password), ({ token }) =>
          HttpApiBuilder.securitySetCookie(consoleSession, token, { ...cookieOptions, maxAge: `${sessionMs} millis` })))
      .handle("signOut", () =>
        HttpApiBuilder.securitySetCookie(consoleSession, "", { ...cookieOptions, maxAge: 0 }))
  }))

const HomeHandlers = HttpApiBuilder.group(HomeConsoleApi, "home", (handlers) =>
  Effect.gen(function*() {
    const config = yield* HomeConfig
    const key = yield* HomeKey
    const link = yield* Link
    const cloudSeen = yield* CloudSeen
    const appUrl = cloudAppUrl(config)
    return handlers
      .handle("overview", () =>
        Effect.gen(function*() {
          const previous = yield* cloudSeen.previous
          const linked = yield* link.linked
          const welcomed = link.welcome()
          const update = homeUpdate(homeVersion, welcomed?.version)
          const { linkedSince, lastDrop, refused, attempts } = link.diagnostics()
          return {
            homeId: key.homeId,
            version: homeVersion,
            protocol: HomeProtocol.protocolVersion,
            ...(Option.isSome(update) ? { update: update.value } : {}),
            cloud: {
              configured: config.cloudUrl !== null,
              linked,
              ...(linked && welcomed !== null ? { version: welcomed.version } : {}),
              ...(appUrl === null ? {} : { url: appUrl }),
              ...Option.match(previous, { onNone: () => ({}), onSome: (previousUrl) => ({ previousUrl }) }),
              ...(linked && linkedSince !== undefined ? { linkedSince } : {}),
              ...(lastDrop === undefined ? {} : { lastDrop }),
              ...(refused === undefined ? {} : { refused }),
              attempts
            },
            ...(config.consolePublicUrl === null ? {} : { consolePublicUrl: config.consolePublicUrl })
          } satisfies HomeOverview
        }))
      .handle("acknowledgeCloud", () => cloudSeen.acknowledge)
  }))

/** A store that can't be written is a defect: logged, then a 500. */
const storeFailed = (error: { readonly message: string }) =>
  Effect.andThen(Effect.logWarning(error.message), Effect.die(error))

const ServicesHandlers = HttpApiBuilder.group(HomeConsoleApi, "services", (handlers) =>
  Effect.gen(function*() {
    const settings = yield* ServiceSettings
    const auth = yield* ServiceAuth
    const containers = yield* Containers
    const check = (service: InstanceId) => Effect.provideService(checkService(service), ServiceAuth, auth)
    return handlers
      .handle("list", () => settings.list)
      .handle("docker", () =>
        Effect.map(containers.state, (docker): DockerSetup =>
          docker._tag === "NotSet"
            ? { state: "notSet", services: [] }
            : docker._tag === "NotAnswering"
            ? { state: "notAnswering", reason: docker.reason, services: [] }
            : { state: "answering", services: [...docker.containers.keys()] }))
      .handle("save", ({ params, payload }) =>
        Effect.gen(function*() {
          yield* settings.save(params.service, payload).pipe(Effect.catchTag("StoreError", storeFailed))
          const setup = (yield* settings.list).find((entry) => entry.id === params.service)!
          return { setup, check: yield* check(params.service) }
        }))
      .handle(
        "remove",
        ({ params }) => settings.remove(params.service).pipe(Effect.catchTag("StoreError", storeFailed))
      )
      .handle("saveWeb", ({ params, payload }) =>
        Effect.gen(function*() {
          yield* settings.saveWeb(params.service, payload).pipe(Effect.catchTag("StoreError", storeFailed))
          return (yield* settings.list).find((entry) => entry.id === params.service)!
        }))
      .handle("saveInstance", ({ params, payload }) =>
        Effect.gen(function*() {
          yield* settings.saveInstance(params.service, payload).pipe(Effect.catchTag("StoreError", storeFailed))
          return (yield* settings.list).find((entry) => entry.id === params.service)!
        }))
      .handle("check", ({ params }) => check(params.service))
  }))

const TrackersHandlers = HttpApiBuilder.group(HomeConsoleApi, "trackers", (handlers) =>
  Effect.gen(function*() {
    const accounts = yield* TrackerAccounts
    return handlers
      .handle("list", () => accounts.setups)
      .handle("save", ({ params, payload }) =>
        Effect.andThen(
          accounts.save(params.tracker, payload.secret).pipe(Effect.catchTag("StoreError", storeFailed)),
          accounts.check(params.tracker)
        ))
      .handle(
        "remove",
        ({ params }) => accounts.remove(params.tracker).pipe(Effect.catchTag("StoreError", storeFailed))
      )
      .handle("check", ({ params }) => accounts.check(params.tracker))
  }))

/** Quai Home's own console routes, `/home-api`. */
export const HomeApiLive = HttpApiBuilder.layer(HomeConsoleApi).pipe(
  Layer.provide([SessionHandlers, HomeHandlers, ServicesHandlers, TrackersHandlers]),
  Layer.provide(ConsoleSessionLive)
)

/**
 * The rest of the console, `/console-api` and `/api/health`: the domain's routes, which Quai Home
 * runs (`LocalHome.console`), with the console's session checked here.
 */
export const ConsoleRelayLive = HttpRouter.use((router) =>
  Effect.gen(function*() {
    const auth = yield* ConsoleAuth
    const local = yield* LocalHome
    const relay = Effect.gen(function*() {
      const request = yield* HttpServerRequest.HttpServerRequest
      if ((yield* auth.access(sessionOf(request))) !== "signedIn") {
        return HttpServerResponse.jsonUnsafe({ _tag: "Unauthorized" }, { status: 401 })
      }
      const method = request.method
      if (method !== "GET" && method !== "POST" && method !== "PUT" && method !== "DELETE") {
        return HttpServerResponse.empty({ status: 405 })
      }
      if (!isConsolePath(request.url)) return HttpServerResponse.empty({ status: 404 })
      const body = method === "GET" ? "" : yield* Effect.orElseSucceed(request.text, () => "")
      const languages = request.headers["accept-language"]
      const answer = yield* local.console({
        method,
        path: request.url,
        ...(body === "" ? {} : { body }),
        ...(languages === undefined ? {} : { headers: { "accept-language": languages } })
      })
      return answer.body === ""
        ? HttpServerResponse.empty({ status: answer.status })
        : HttpServerResponse.text(answer.body, {
          status: answer.status,
          contentType: answer.contentType ?? "application/json"
        })
    })
    yield* router.add("*", "/console-api/*", relay)
    yield* router.add("*", "/api/health", relay)
  })
)

/** Where the console reads what Quai Home answers. */
export const openApiPath = "/home-api/openapi.json"

/**
 * `GET /home-api/openapi.json`: everything Quai Home answers, as one OpenAPI document
 * (`homeOpenApi`), for whoever is signed in to the console.
 */
export const OpenApiLive = HttpRouter.use((router) =>
  Effect.gen(function*() {
    const auth = yield* ConsoleAuth
    const document = homeOpenApi(homeVersion)
    yield* router.add(
      "GET",
      openApiPath,
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        return (yield* auth.access(sessionOf(request))) === "signedIn"
          ? HttpServerResponse.jsonUnsafe(document)
          : HttpServerResponse.jsonUnsafe({ _tag: "Unauthorized" }, { status: 401 })
      })
    )
  })
)

/** The built console, when `QUAI_CONSOLE_DIR` is set (it is in the image). */
export const ConsoleFilesLive = Layer.unwrap(
  Effect.gen(function*() {
    const { consoleDir } = yield* HomeConfig
    return consoleDir === null ? Layer.empty : HttpStaticServer.layer({ root: consoleDir, spa: true })
  })
)
