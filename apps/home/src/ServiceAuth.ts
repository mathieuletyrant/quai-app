import { type HomeProtocol, type InstanceId, say, serviceOf } from "@quai/api"
import { nameIn } from "@quai/domain/home/Instances.ts"
import { jsonRpcBody } from "@quai/domain/integrations/jsonRpc.ts"
import type { AccessHeader } from "@quai/domain/PublicAccess.ts"
import { Context, Effect, Layer, Option, Redacted, Ref, Schema, Semaphore } from "effect"
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http"
import { configuredServices, endpointAt, type LoginEndpoint } from "./Config.ts"
import { ServiceError } from "./Errors.ts"
import { ServiceSettings } from "./ServiceSettings.ts"

type HomeService = HomeProtocol.HomeService

/** Why a service gave no answer, as the console, the journal and the app say it. */
const unreachable = say("serviceAuth.unreachable")
const notConfigured = say("serviceAuth.notConfigured")
const noPassword = say("serviceAuth.noPassword")

/** The session cookies of the services that open one: qBittorrent's is `SID` up to 4, `QBT_SID_<port>` since 5. */
const sessionCookiePatterns = {
  qbittorrent: /(?:^|[;,]\s*)((?:QBT_)?SID(?:_\d+)?=[^;]+)/,
  deluge: /(?:^|[;,]\s*)(_session_id=[^;]+)/
}

/** The session cookie a login's answer sets, as it is sent back. Set-Cookie may come as one string or several. */
export const sessionCookie = (
  service: keyof typeof sessionCookiePatterns,
  setCookie: string | ReadonlyArray<string> | undefined
): string | null => {
  const setCookieLines = setCookie === undefined ? [] : typeof setCookie === "string" ? [setCookie] : setCookie
  for (const setCookieLine of setCookieLines) {
    const match = setCookieLine.match(sessionCookiePatterns[service])
    if (match !== null) return match[1]!
  }
  return null
}

/**
 * Sends requests to the services with their credentials. The keys stay here: the cloud only
 * names a service and a path.
 */
export class ServiceAuth extends Context.Service<ServiceAuth, {
  /** The services with a URL (and key where needed), now. */
  readonly configured: Effect.Effect<ReadonlyArray<InstanceId>>
  /** An instance's name now, as the journal and the checks say it. */
  readonly nameOf: (id: InstanceId) => Effect.Effect<string>
  /**
   * Sends `request`, whose URL is a path on the service (query included), with the service's
   * credentials as they are now. qBittorrent: a 403 logs in (one login at a time) and retries once.
   * Transmission: a 409 gives its session id, and the request goes again with it.
   */
  readonly execute: (
    id: InstanceId,
    request: HttpClientRequest.HttpClientRequest
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse, ServiceError>
}>()("quai-home/ServiceAuth") {
  static readonly layer = Layer.effect(
    ServiceAuth,
    Effect.gen(function*() {
      const settings = yield* ServiceSettings
      const plain = yield* HttpClient.HttpClient
      // qBittorrent's sessions, one per instance, for the address and login it was opened with: a new one
      // from the Services page opens a new session.
      const qbSessions = new Map<InstanceId, { readonly login: string; readonly send: Send }>()
      const qbittorrentFor = (
        id: InstanceId,
        endpoint: LoginEndpoint,
        accessHeaders: ReadonlyArray<AccessHeader> | undefined
      ) =>
        Effect.gen(function*() {
          const login = JSON.stringify([
            endpoint.url,
            endpoint.username,
            endpoint.password === null ? null : Redacted.value(endpoint.password),
            (accessHeaders ?? []).map((header) => [header.name, Redacted.value(header.value)])
          ])
          const openSession = qbSessions.get(id)
          if (openSession !== undefined && openSession.login === login) return openSession.send
          // qBittorrent logs in and is called through the same client: its access headers go on both.
          const send = yield* qbittorrentSession(id, withAccessHeaders(plain, accessHeaders), endpoint)
          qbSessions.set(id, { login, send })
          return send
        })

      // Transmission's session id, by the address it was given at: Transmission changes it now and then.
      const transmissionIds = new Map<string, string>()

      // Deluge's Web UI session cookie, by the address it was opened at.
      const delugeCookies = new Map<string, string>()

      return {
        configured: Effect.map(settings.current, configuredServices),
        nameOf: (id) => Effect.map(settings.instances, (instances) => nameIn({ instances }, id)),
        execute: (id, request) =>
          Effect.flatMap(Effect.all([settings.current, settings.accessHeaders]), ([endpoints, accessHeaders]) => {
            const service = serviceOf(id)
            const endpoint = endpointAt(endpoints, id)
            if (endpoint === null) {
              return Effect.fail(new ServiceError({ service: id, message: notConfigured, why: "notConfigured" }))
            }
            const client = withAccessHeaders(plain, accessHeaders[id])
            const send: Send = (ready) =>
              client.execute(ready).pipe(
                Effect.mapError((cause) =>
                  new ServiceError({ service: id, message: unreachable, why: "unreachable", cause })
                )
              )
            if ("apiKey" in endpoint) {
              const key = Redacted.value(endpoint.apiKey)
              return send(request.pipe(
                HttpClientRequest.prependUrl(endpoint.url),
                service === "sabnzbd" ? withFormKey(key) : withKey(service, key)
              ))
            }
            switch (service) {
              case "rtorrent":
                return send(request.pipe(atRpcAddress(endpoint.url), withLogin(endpoint)))
              case "deluge":
                return delugeExchange(endpoint, delugeCookies, send)(request)
              case "transmission":
                return transmissionExchange(endpoint, transmissionIds, send)(request)
              case "qbittorrent":
                return Effect.flatMap(qbittorrentFor(id, endpoint, accessHeaders[id]), (session) => session(request))
              default:
                return send(request.pipe(HttpClientRequest.prependUrl(endpoint.url), withLogin(endpoint)))
            }
          })
      }
    })
  )

  /** On the environment's services only: for tests. */
  static readonly fromConfig = ServiceAuth.layer.pipe(Layer.provide(ServiceSettings.fromConfig))
}

/** A header the request already carries is kept: the service's own key is never replaced. */
const withAccessHeaders = (client: HttpClient.HttpClient, headers: ReadonlyArray<AccessHeader> | undefined) =>
  headers === undefined || headers.length === 0
    ? client
    : HttpClient.mapRequest(client, (request) =>
      headers.reduce(
        (sent, header) =>
          sent.headers[header.name.toLowerCase()] === undefined
            ? HttpClientRequest.setHeader(sent, header.name, Redacted.value(header.value))
            : sent,
        request
      ))

/**
 * qBittorrent's cookie session: logs in when a call gets 403, then retries it once. qBittorrent
 * bans an address after a few failed logins in a row, so logins go one at a time (calls that got
 * a 403 meanwhile reuse the new cookie), and a wrong username or password stops them until the
 * login changes (a new one from the Services page opens a new session) or Quai Home restarts.
 */
const qbittorrentSession = (id: InstanceId, client: HttpClient.HttpClient, config: LoginEndpoint) =>
  Effect.gen(function*() {
    const cookie = yield* Ref.make<string | null>(null)
    const wrongCredentials = yield* Ref.make<ServiceError | null>(null)
    const lock = yield* Semaphore.make(1)
    const error = (message: string, cause?: unknown) => new ServiceError({ service: id, message, cause })

    const attemptLogin = Effect.gen(function*() {
      if (config.username === null || config.password === null) {
        return yield* Effect.fail(error(noPassword))
      }
      const response = yield* client.execute(
        HttpClientRequest.post(`${config.url}/api/v2/auth/login`).pipe(
          HttpClientRequest.setHeader("Referer", config.url),
          HttpClientRequest.bodyUrlParams({ username: config.username, password: Redacted.value(config.password) })
        )
      ).pipe(Effect.mapError((cause) => error(say("serviceAuth.loginFailed"), cause)))
      if (response.status === 403) {
        return yield* Effect.fail(
          error(say("serviceAuth.loginBanned"))
        )
      }
      const session = sessionCookie("qbittorrent", response.headers["set-cookie"])
      if (session === null) {
        const body = yield* Effect.orElseSucceed(response.text, () => "")
        if (body.trim() === "Fails.") {
          const refused = error(
            say("serviceAuth.wrongCredentials")
          )
          yield* Ref.set(wrongCredentials, refused)
          yield* Effect.logWarning(`${id}: wrong username or password, no more logins until the login changes`)
          return yield* Effect.fail(refused)
        }
        return yield* Effect.fail(error(say("serviceAuth.loginRefused", { status: response.status })))
      }
      yield* Ref.set(cookie, session)
    })

    /** `stale` is the cookie the 403 came with: if another call replaced it meanwhile, that one is used. */
    const login = (stale: string | null) =>
      Semaphore.withPermits(lock, 1)(Effect.gen(function*() {
        const refused = yield* Ref.get(wrongCredentials)
        if (refused !== null) return yield* Effect.fail(refused)
        if ((yield* Ref.get(cookie)) !== stale) return
        yield* attemptLogin
      }))

    const send = (request: HttpClientRequest.HttpClientRequest, session: string | null) =>
      client.execute(request.pipe(
        HttpClientRequest.prependUrl(config.url),
        session === null ? (unchanged) => unchanged : HttpClientRequest.setHeader("Cookie", session)
      )).pipe(
        Effect.mapError((cause) => new ServiceError({ service: id, message: unreachable, why: "unreachable", cause }))
      )

    return (request: HttpClientRequest.HttpClientRequest) =>
      Effect.gen(function*() {
        // A 403 means the session expired (or never existed): log in once and retry.
        const session = yield* Ref.get(cookie)
        const firstResponse = yield* send(request, session)
        if (firstResponse.status !== 403) return firstResponse
        yield* login(session)
        return yield* send(request, yield* Ref.get(cookie))
      })
  })

type Send = (
  request: HttpClientRequest.HttpClientRequest
) => Effect.Effect<HttpClientResponse.HttpClientResponse, ServiceError>

/** A request with the service's key, where that service reads it. */
const withKey = (service: HomeService, key: string) => {
  if (service === "jellyfin") return HttpClientRequest.setHeader("Authorization", `MediaBrowser Token="${key}"`)
  // Plex answers XML unless asked for JSON.
  if (service === "plex") return HttpClientRequest.setHeaders({ "X-Plex-Token": key, Accept: "application/json" })
  if (service === "reclaimerr" || service === "silo" || service === "spotarr") {
    return HttpClientRequest.bearerToken(key)
  }
  return HttpClientRequest.setHeader("X-Api-Key", key)
}

/**
 * A request with SABnzbd's key. It reads it as a parameter only, no header: sent in a form, by POST
 * (which it takes for every question), the key is in no address, so in no log, its own included.
 */
const withFormKey = (key: string) => (request: HttpClientRequest.HttpClientRequest) =>
  HttpClientRequest.bodyUrlParams(HttpClientRequest.setMethod(request, "POST"), { apikey: key })

/** Whether an address names a path of its own, past the root. One Quai can't read names none. */
const namesPath = (address: string) => URL.canParse(address) && new URL(address).pathname !== "/"

/**
 * Where a download client's RPC is asked, when where it is served is a setting of its own:
 * rTorrent's XML-RPC (`/RPC2` unless the web server in front of it says otherwise: a seedbox's
 * `/xmlrpc`, ruTorrent's `/plugins/httprpc/action.php`), Transmission's (`rpc-url`). An address
 * that names a path is asked as it is; one that names none, at the path Quai asks by default.
 */
const atRpcAddress = (address: string) => (request: HttpClientRequest.HttpClientRequest) =>
  namesPath(address) ? HttpClientRequest.setUrl(request, address) : HttpClientRequest.prependUrl(request, address)

/** A request with the service's login as Basic auth, when it has a password; as it is otherwise. */
const withLogin = (endpoint: LoginEndpoint) => (request: HttpClientRequest.HttpClientRequest) =>
  endpoint.password === null
    ? request
    : HttpClientRequest.basicAuth(request, endpoint.username ?? "", Redacted.value(endpoint.password))

/** What Deluge's Web UI answers, a 200 whatever it thinks: its `result`, or the `error` that refuses the call. */
const DelugeAnswer = Schema.fromJsonString(Schema.Struct({
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.NullOr(Schema.Struct({ code: Schema.optional(Schema.Number) })))
}))
const delugeAnswer = Schema.decodeUnknownOption(DelugeAnswer)

/** How long a call to Deluge may stay unanswered before Quai Home asks its Web UI whether it still has its daemon. */
export const delugeHangMs = 3000

/**
 * Deluge's Web UI: a session cookie, got with its password, and a daemon it must be connected to.
 * It answers 200 to everything: `error.code` 1 is a call without a session (Quai Home logs in and
 * sends it again), 2 an unknown method, which every daemon one is while the Web UI has never been
 * connected to its daemon, session or not. Once it has lost its daemon (a daemon restarted), it
 * leaves those calls unanswered instead. Either way Quai Home has it connect to the first daemon it
 * knows, and sends the call again. Once each at most: what is still refused is answered as it is.
 */
export const delugeExchange =
  (endpoint: LoginEndpoint, cookies: Map<string, string>, send: Send) =>
  (request: HttpClientRequest.HttpClientRequest) => {
    const error = (message: string) => new ServiceError({ service: "deluge", message })
    const post = (body: unknown) => HttpClientRequest.bodyJsonUnsafe(HttpClientRequest.post("/json"), body)
    const attempt = (ask: HttpClientRequest.HttpClientRequest) => {
      const cookie = cookies.get(endpoint.url)
      return send(ask.pipe(
        HttpClientRequest.prependUrl(endpoint.url),
        cookie === undefined ? (unchanged) => unchanged : HttpClientRequest.setHeader("Cookie", cookie)
      ))
    }
    /** A call's answer with what it holds, when it can be read. */
    const asked = (ask: HttpClientRequest.HttpClientRequest) =>
      Effect.flatMap(attempt(ask), (response) =>
        Effect.map(Effect.orElseSucceed(response.text, () => ""), (text) => ({
          response,
          answer: Option.getOrUndefined(delugeAnswer(text))
        })))

    const login = Effect.gen(function*() {
      if (endpoint.password === null) return yield* Effect.fail(error(noPassword))
      const { answer, response } = yield* asked(post(jsonRpcBody("auth.login", [Redacted.value(endpoint.password)])))
      const cookie = sessionCookie("deluge", response.headers["set-cookie"])
      if (answer?.result !== true || cookie === null) {
        return yield* Effect.fail(error(say("serviceAuth.wrongPassword")))
      }
      cookies.set(endpoint.url, cookie)
    })

    /** A call, sent again once logged in when the Web UI refused it for want of a session. */
    const inSession = (ask: HttpClientRequest.HttpClientRequest) =>
      Effect.flatMap(
        asked(ask),
        (firstAnswer) =>
          firstAnswer.answer?.error?.code === 1 ? Effect.flatMap(login, () => asked(ask)) : Effect.succeed(firstAnswer)
      )

    /** Has the Web UI connect to its daemon: the first it knows, as its own page offers. */
    const connect = Effect.gen(function*() {
      const hosts = (yield* inSession(post(jsonRpcBody("web.get_hosts", [])))).answer?.result
      const host = Array.isArray(hosts) && Array.isArray(hosts[0]) ? hosts[0][0] : undefined
      if (typeof host !== "string") {
        return yield* Effect.fail(error(say("serviceAuth.noDaemon")))
      }
      yield* asked(post(jsonRpcBody("web.connect", [host])))
    })

    return Effect.gen(function*() {
      const firstAnswer = yield* Effect.timeoutOption(inSession(request), delugeHangMs)
      if (Option.isSome(firstAnswer) && firstAnswer.value.answer?.error?.code !== 2) return firstAnswer.value.response
      if (Option.isNone(firstAnswer)) {
        const hasDaemon = (yield* inSession(post(jsonRpcBody("web.connected", [])))).answer?.result
        if (hasDaemon !== false) return yield* Effect.fail(error(say("serviceAuth.timedOut")))
      }
      yield* connect
      return (yield* inSession(request)).response
    })
  }

/** The header Transmission's RPC wants on every request, and gives in the 409 that refuses one without it. */
export const transmissionSessionHeader = "x-transmission-session-id"

/**
 * Transmission's RPC: its login as Basic auth when it has one (wrong, it answers 401, which the
 * caller reads), and its session id, against forged requests: a request without the current one is
 * answered 409 with it, and goes again once. Nothing to log in to, so nothing bans Quai Home.
 */
export const transmissionExchange = (
  endpoint: LoginEndpoint,
  sessionIds: Map<string, string>,
  send: Send
) =>
(request: HttpClientRequest.HttpClientRequest) => {
  const attempt = (sessionId: string | undefined) =>
    send(request.pipe(
      atRpcAddress(endpoint.url),
      withLogin(endpoint),
      sessionId === undefined
        ? (unchanged) => unchanged
        : HttpClientRequest.setHeader(transmissionSessionHeader, sessionId)
    ))
  return Effect.flatMap(attempt(sessionIds.get(endpoint.url)), (firstResponse) => {
    const newSessionId = firstResponse.headers[transmissionSessionHeader]
    if (firstResponse.status !== 409 || newSessionId === undefined) return Effect.succeed(firstResponse)
    sessionIds.set(endpoint.url, newSessionId)
    return attempt(newSessionId)
  })
}
