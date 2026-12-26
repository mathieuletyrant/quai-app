import { HomeProtocol, inLanguage, languageOf } from "@quai/api"
import * as DeviceToken from "@quai/domain/home/DeviceToken.ts"
import { offlineMessage, toOffline } from "@quai/domain/home/HomeLink.ts"
import { ServerInfo } from "@quai/domain/Version.ts"
import { Clock, Config, Context, Effect, Layer, Option } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { type AppRelay, type AppRelayResponse, HomeLinks } from "./HomeLinks.ts"
import { type Refusal, updateMessage } from "./Refusals.ts"

type HomeHttp = Effect.Effect<HttpServerResponse.HttpServerResponse, never, HttpServerRequest.HttpServerRequest>

const bearerOf = (request: HttpServerRequest.HttpServerRequest): Option.Option<string> => {
  const header = request.headers["authorization"]
  if (header === undefined || !/^bearer /i.test(header)) return Option.none()
  const token = header.slice("bearer ".length).trim()
  return token === "" ? Option.none() : Option.some(token)
}

const pathOf = (url: string) => url.split("?")[0]!

/** The code of a pairing request (`POST /api/devices`), if its body has one. */
const pairingCodeOf = (request: HttpServerRequest.HttpServerRequest): Effect.Effect<Option.Option<string>> =>
  request.method !== "POST" || pathOf(request.url) !== "/api/devices"
    ? Effect.succeed(Option.none())
    : request.json.pipe(
      Effect.map((body) => {
        const code = typeof body === "object" && body !== null ? (body as Record<string, unknown>).code : undefined
        return typeof code === "string" ? Option.some(code) : Option.none()
      }),
      Effect.orElseSucceed(() => Option.none())
    )

/** The `relayedHeaders` of a request, as the home gets them. */
const relayedHeadersOf = (request: HttpServerRequest.HttpServerRequest): Record<string, string> =>
  Object.fromEntries(HomeProtocol.relayedHeaders.flatMap((name) => {
    const value = request.headers[name]
    return value === undefined ? [] : [[name, value]]
  }))

/**
 * A text of the Cloud's own in the language the app asks for (`Accept-Language`). The Cloud's router reads no answer
 * (a home's goes on as it is), so each of its own is read here, where it is built.
 */
const inLanguageOf = (request: HttpServerRequest.HttpServerRequest, text: string) =>
  inLanguage(text, languageOf(request.headers["accept-language"]))

/** What the app is told when its home didn't answer: the API's own `HomeOffline`, 503, in the app's language. */
const homeOffline = (message: string): HomeHttp =>
  Effect.map(
    HttpServerRequest.HttpServerRequest,
    (request) =>
      HttpServerResponse.jsonUnsafe({ _tag: "HomeOffline", message: inLanguageOf(request, message) }, { status: 503 })
  )

/**
 * What the app is told while Quai Cloud refuses its home for its protocol: the API's
 * `UpdateRequired`, 503, saying which side to update. An app from before it shows the message.
 */
const updateRequired = (refusal: Refusal, cloudVersion: string): HomeHttp =>
  Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
    HttpServerResponse.jsonUnsafe({
      _tag: "UpdateRequired",
      message: inLanguageOf(request, updateMessage(refusal, cloudVersion)),
      outdated: refusal.outdated
    }, { status: 503 }))

/**
 * What a browser is told of every answer a home made: it is data, never a page. A home chooses its
 * answer's type and body, and any Quai Home may link to a Cloud: without these, one could have its
 * own page and scripts shown at the Cloud's address. The app reads neither header.
 */
export const neverAPage = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox"
} as const

/**
 * What the home answered, as the app gets it. A body the home compressed goes on as it is: the app
 * asked for it (`accept-encoding` is relayed), and the Cloud never reads it.
 */
const answered = (answer: AppRelayResponse) => {
  if (answer.body === "") return HttpServerResponse.empty({ status: answer.status, headers: neverAPage })
  const contentType = answer.contentType ?? "application/json"
  return answer.encoding === "gzip"
    ? HttpServerResponse.uint8Array(Buffer.from(answer.body, "base64"), {
      status: answer.status,
      contentType,
      headers: { ...neverAPage, "content-encoding": "gzip", vary: "accept-encoding" }
    })
    : HttpServerResponse.text(answer.body, { status: answer.status, contentType, headers: neverAPage })
}

/**
 * The app's request, passed to its home and answered with what it answered. The Cloud reads the
 * path, to relay the API's routes only, and nothing else.
 */
export const relayed = (relay: AppRelay): HomeHttp =>
  Effect.gen(function*() {
    const request = yield* HttpServerRequest.HttpServerRequest
    if (!HomeProtocol.isAppPath(request.url)) return HttpServerResponse.empty({ status: 404 })
    const body = request.method === "GET" || request.method === "HEAD"
      ? ""
      : yield* Effect.orElseSucceed(request.text, () => "")
    return yield* relay({
      method: request.method,
      path: request.url,
      headers: relayedHeadersOf(request),
      ...(body === "" ? {} : { body })
    }).pipe(
      Effect.map(answered),
      Effect.catchTag("HomeError", (error) => homeOffline(toOffline(error).message))
    )
  })

/**
 * Where each request of the app goes: to the home it is for, relayed (`relayed`). An iPhone's by
 * its token's home id, a pairing by the home that said its code is open. A token from before
 * several homes goes to the one home `QUAI_HOME_ID` pins. A request that names no home (no token,
 * no pairing code) reaches none, not even the only one connected: a home hears only from who holds
 * something of its own. With no home to send it to, the app is told its home is offline (503), or
 * to update when the Cloud refused its home for its protocol; the Cloud's own health
 * (`/api/health` naming no home) answers here.
 */
export class Homes extends Context.Service<Homes, {
  /** The routes that answer this request. */
  readonly appFor: (request: HttpServerRequest.HttpServerRequest) => Effect.Effect<HomeHttp>
}>()("quai/Homes") {
  static readonly make = Effect.gen(function*() {
    const links = yield* HomeLinks
    const info = yield* ServerInfo
    const pinned = yield* Config.option(Config.String("QUAI_HOME_ID")).pipe(Effect.orDie)
    const legacyHomeId = Option.flatMap(pinned, (ids) => {
      const parsed = ids.split(",").map((id) => id.trim().toLowerCase()).filter((id) => id !== "")
      return parsed.length === 1 ? Option.some(parsed[0]!) : Option.none()
    })

    const offline: HomeHttp = homeOffline(offlineMessage)
    const notFound: HomeHttp = Effect.succeed(HttpServerResponse.empty({ status: 404 }))

    /** The Cloud's own health: it is up, whatever home is connected. */
    const health: HomeHttp = Effect.map(Clock.currentTimeMillis, (now) =>
      HttpServerResponse.jsonUnsafe({
        status: "ok",
        version: info.version,
        uptimeSeconds: Math.max(0, Math.floor((now - info.startedAt) / 1000))
      }))

    const relayedTo = (relay: Option.Option<AppRelay>) =>
      Option.match(relay, { onNone: () => offline, onSome: relayed })

    /** A legacy token goes only to the one home explicitly pinned, never to an arbitrary connected home. */
    const legacyHome = Effect.gen(function*() {
      if (Option.isNone(legacyHomeId)) return Option.none<AppRelay>()
      const homes = yield* links.homeIds
      if (homes.length !== 1 || homes[0] !== legacyHomeId.value) return Option.none<AppRelay>()
      return yield* links.relayOf(legacyHomeId.value)
    })

    /** A pairing goes only to the home that announced the code's hash; an unknown code goes nowhere. */
    const pairingHome = (code: string) =>
      Effect.gen(function*() {
        const announced = yield* links.pairingHome(code)
        return Option.isSome(announced) ? yield* links.relayOf(announced.value) : Option.none<AppRelay>()
      })

    const appFor = (request: HttpServerRequest.HttpServerRequest): Effect.Effect<HomeHttp> =>
      Effect.gen(function*() {
        // The console is Quai Home's alone: nothing but the API's routes is answered here.
        if (!HomeProtocol.isAppPath(request.url)) return notFound
        const token = bearerOf(request)
        if (Option.isSome(token)) {
          const named = DeviceToken.homeOf(token.value)
          if (Option.isNone(named)) return relayedTo(yield* legacyHome)
          const relay = yield* links.relayOf(named.value)
          if (Option.isSome(relay)) return relayed(relay.value)
          const outdated = yield* links.outdatedOf(named.value)
          return Option.isSome(outdated) ? updateRequired(outdated.value, info.version) : offline
        }
        const code = yield* pairingCodeOf(request)
        if (Option.isSome(code)) return relayedTo(yield* pairingHome(code.value))
        if (request.method === "GET" && pathOf(request.url) === "/api/health") return health
        return offline
      })

    return { appFor } satisfies Homes["Service"]
  })

  static readonly layer = Layer.effect(Homes, Homes.make)
}

/** What isn't Quai Home's WebSocket goes to the home it is for. The console only through Quai Home. */
export const HomesRoute = HttpRouter.use((router) =>
  Effect.gen(function*() {
    const homes = yield* Homes
    yield* router.add(
      "*",
      "/*",
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const http = yield* homes.appFor(request)
        return yield* http
      })
    )
  })
)
