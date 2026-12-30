import type { ApnsEnvironment, PushSettings } from "@quai/api"
import { Apns, ApnsError, type ApnsRequest, type BroadcastRequest } from "@quai/domain/push/Apns.ts"
import { Clock, Config, Effect, Layer, Option, Redacted, Ref, type Scope } from "effect"
import { existsSync, readFileSync } from "node:fs"
import * as http2 from "node:http2"
import { signApnsJwt } from "./ApnsJwt.ts"

export const apnsHosts: Record<ApnsEnvironment, string> = {
  development: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com"
}

/** Where channels are opened and closed: APNs' channel management servers. */
export const apnsChannelHosts: Record<ApnsEnvironment, string> = {
  development: "https://api-manage-broadcast.sandbox.push.apple.com:2195",
  production: "https://api-manage-broadcast.push.apple.com:2196"
}

export interface ApnsCredentials {
  readonly keyPem: Redacted.Redacted<string>
  readonly keyId: string
  readonly teamId: string
  /** The app's bundle id: notifications go to it, Live Activity pushes to `<topic>.push-type.liveactivity`. */
  readonly topic: string
}

/** Refresh the provider token every 50 minutes (APNs rejects tokens older than an hour). */
const jwtLifetimeMs = 50 * 60_000

/**
 * What a channel keeps for an iPhone that is offline when a push is broadcast: the most recent
 * message, so an end still reaches it when it's back.
 */
const mostRecentMessageStored = 1

/**
 * How long one push may wait for APNs' answer. The Hub handles events one at a time, so a send
 * that never ends would freeze every flow behind it.
 */
export const sendTimeoutMs = 10_000

/**
 * A connection idle for this long is closed before the next push rather than reused: a network
 * between Quai and Apple may forget an idle connection without a word, and the next push then waits
 * on a dead one (2026-11-23: a Start lost this way, so the Live Activity never appeared).
 */
export const idleMs = 5 * 60_000

const timeoutReason = `no answer within ${sendTimeoutMs / 1000} s`

/** The iOS app's bundle id when `QUAI_APNS_TOPIC` isn't set. */
export const defaultTopic = "com.mathieuletyrant.quai"

/**
 * The Apple push key is Quai Cloud's own configuration, never home data: `QUAI_APNS_KEY_FILE` (or
 * `QUAI_APNS_KEY`, the .p8 text), `QUAI_APNS_KEY_ID`, `QUAI_APNS_TEAM_ID` and `QUAI_APNS_TOPIC`.
 * A key file that isn't there yet means "no pushes", not a crash.
 */
export const credentialsFromEnvironment = Effect.gen(function*() {
  const topic = yield* Config.String("QUAI_APNS_TOPIC").pipe(Config.withDefault(defaultTopic))
  const file = yield* Config.option(Config.String("QUAI_APNS_KEY_FILE"))
  const inline = yield* Config.option(Config.Redacted("QUAI_APNS_KEY"))
  const keyId = yield* Config.option(Config.String("QUAI_APNS_KEY_ID"))
  const teamId = yield* Config.option(Config.String("QUAI_APNS_TEAM_ID"))
  const keyPem = Option.isSome(inline)
    ? Option.some(inline.value)
    : Option.flatMap(
      file,
      (path) => existsSync(path) ? Option.some(Redacted.make(readFileSync(path, "utf8"))) : Option.none()
    )
  const credentials: ApnsCredentials | null = Option.isSome(keyPem) && Option.isSome(keyId) && Option.isSome(teamId)
    ? { keyPem: keyPem.value, keyId: keyId.value, teamId: teamId.value, topic }
    : null
  return { credentials, topic }
})

/**
 * Quai Cloud's pushes to APNs, with this key (none: nothing is pushed). `hosts` and `channelHosts`
 * are overridable so tests can point them at a local fake.
 */
export const makeApns = (
  credentials: ApnsCredentials | null,
  hosts: Record<ApnsEnvironment, string> = apnsHosts,
  topic = defaultTopic,
  channelHosts: Record<ApnsEnvironment, string> = hosts === apnsHosts ? apnsChannelHosts : hosts
): Effect.Effect<Apns["Service"], never, Scope.Scope> =>
  Effect.gen(function*() {
    const client = yield* makeClient(credentials, { push: hosts, channels: channelHosts })
    const settings: PushSettings = credentials === null
      ? { configured: false, topic }
      : { configured: true, keyId: credentials.keyId, teamId: credentials.teamId, topic: credentials.topic }
    return { configured: Effect.succeed(credentials !== null), settings, ...client }
  })

/** The key from the environment. */
export const ApnsLive = Layer.effect(
  Apns,
  Effect.gen(function*() {
    const { credentials, topic } = yield* credentialsFromEnvironment.pipe(Effect.orDie)
    yield* Effect.logInfo(
      credentials === null ? "No APNs key: Live Activities won't be pushed" : `APNs key ${credentials.keyId}`
    )
    return yield* makeApns(credentials, apnsHosts, topic)
  })
)

/** Which APNs servers a call goes to: pushes and broadcasts, or channel management. */
type Server = "push" | "channels"

/** One HTTP/2 request to APNs. */
interface Call {
  readonly environment: ApnsEnvironment
  readonly server: Server
  readonly method: "POST" | "DELETE"
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  readonly body?: string
}

/** APNs took it: its answer's headers (a new channel's id comes in one). */
type Answer = http2.IncomingHttpHeaders

type Client = Pick<Apns["Service"], "send" | "broadcast" | "openChannel" | "closeChannel">

const notConfigured = () => Effect.fail(ApnsError.unsent("APNs key not configured"))

/** One HTTP/2 session per APNs server, opened on first use and reopened when it drops; closed with the scope. */
const makeClient = (
  credentials: ApnsCredentials | null,
  hosts: Record<Server, Record<ApnsEnvironment, string>>
): Effect.Effect<Client, never, Scope.Scope> =>
  Effect.gen(function*() {
    if (credentials === null) {
      return { send: notConfigured, broadcast: notConfigured, openChannel: notConfigured, closeChannel: notConfigured }
    }
    const sessions = new Map<string, http2.ClientHttp2Session>()
    /** When each session last sent a push, epoch milliseconds. */
    const lastUsed = new Map<http2.ClientHttp2Session, number>()
    const jwt = yield* Ref.make<{ token: string; issuedAt: number } | null>(null)
    yield* Effect.addFinalizer(() => Effect.sync(() => sessions.forEach((connection) => connection.close())))

    const session = (url: string, now: number) => {
      const existingSession = sessions.get(url)
      if (existingSession !== undefined && !existingSession.closed && !existingSession.destroyed) {
        if (now - (lastUsed.get(existingSession) ?? now) < idleMs) {
          lastUsed.set(existingSession, now)
          return existingSession
        }
        sessions.delete(url)
        lastUsed.delete(existingSession)
        existingSession.close()
      }
      const createdSession = http2.connect(url)
      // Only while it is the current one: a session dropped after a timeout may close after its successor opened.
      const forget = () => {
        lastUsed.delete(createdSession)
        if (sessions.get(url) === createdSession) sessions.delete(url)
      }
      createdSession.on("error", forget)
      createdSession.on("close", forget)
      createdSession.on("goaway", forget)
      // Don't keep the process alive just for an idle push connection.
      createdSession.unref()
      sessions.set(url, createdSession)
      lastUsed.set(createdSession, now)
      return createdSession
    }

    const providerToken = Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const currentToken = yield* Ref.get(jwt)
      if (currentToken !== null && now - currentToken.issuedAt < jwtLifetimeMs) return currentToken.token
      const token = signApnsJwt({
        keyPem: Redacted.value(credentials.keyPem),
        keyId: credentials.keyId,
        teamId: credentials.teamId,
        issuedAt: now
      })
      yield* Ref.set(jwt, { token, issuedAt: now })
      return token
    })

    /** One try: an answer, an error, or no answer within `sendTimeoutMs` (the connection is dropped). */
    const attempt = (call: Call) =>
      Effect.gen(function*() {
        const token = yield* providerToken
        const now = yield* Clock.currentTimeMillis
        const url = hosts[call.server][call.environment]
        let openedSession: http2.ClientHttp2Session | undefined
        return yield* Effect.callback<Answer, ApnsError>((resume) => {
          let stream: http2.ClientHttp2Stream
          try {
            openedSession = session(url, now)
            stream = openedSession.request({
              ":method": call.method,
              ":path": call.path,
              authorization: `bearer ${token}`,
              ...call.headers,
              ...(call.body === undefined ? {} : { "content-type": "application/json" })
            })
          } catch (cause) {
            resume(Effect.fail(ApnsError.unsent(String(cause))))
            return
          }
          let answerHeaders: Answer = {}
          let responseBody = ""
          stream.setEncoding("utf8")
          stream.on("response", (headers) => (answerHeaders = headers))
          stream.on("data", (chunk: string) => (responseBody += chunk))
          stream.on(
            "error",
            (cause) => resume(Effect.fail(ApnsError.unsent(String(cause))))
          )
          stream.on("end", () => {
            const status = Number(answerHeaders[":status"])
            if (status >= 200 && status < 300) return resume(Effect.succeed(answerHeaders))
            const reason = parseReason(responseBody)
            resume(Effect.fail(new ApnsError({ status, reason, tokenGone: isTokenGone(status, reason) })))
          })
          stream.end(call.body)
          return Effect.sync(() => stream.close(http2.constants.NGHTTP2_CANCEL))
        }).pipe(
          Effect.timeoutOrElse({
            duration: sendTimeoutMs,
            // A connection that stopped answering: drop it, the next send opens a new one.
            orElse: () =>
              Effect.gen(function*() {
                if (openedSession !== undefined) {
                  if (sessions.get(url) === openedSession) sessions.delete(url)
                  openedSession.destroy()
                }
                if (openedSession !== undefined) lastUsed.delete(openedSession)
                yield* Effect.logWarning(
                  `APNs ${call.environment} didn't answer within ${sendTimeoutMs / 1000} s: reconnecting`
                )
                return yield* Effect.fail(ApnsError.unsent(timeoutReason))
              })
          })
        )
      })

    /**
     * A call that got no answer is tried once more, on a new connection: a dead connection most
     * likely never carried it, and a lost Start means no Live Activity at all.
     */
    const call = (request: Call) =>
      attempt(request).pipe(
        Effect.catchTag("ApnsError", (error) => error.reason === timeoutReason ? attempt(request) : Effect.fail(error))
      )

    const expiration = Effect.map(Clock.currentTimeMillis, (now) => String(Math.floor(now / 1000) + 3600))
    const channelsPath = `/1/apps/${credentials.topic}/channels`

    return {
      send: (request: ApnsRequest) =>
        Effect.gen(function*() {
          yield* call({
            environment: request.environment,
            server: "push",
            method: "POST",
            path: `/3/device/${request.deviceToken}`,
            headers: {
              "apns-push-type": request.pushType ?? "liveactivity",
              "apns-topic": request.pushType === "alert"
                ? credentials.topic
                : `${credentials.topic}.push-type.liveactivity`,
              "apns-priority": String(request.priority),
              "apns-expiration": yield* expiration
            },
            body: JSON.stringify(request.body)
          })
        }),
      broadcast: (request: BroadcastRequest) =>
        Effect.gen(function*() {
          yield* call({
            environment: request.environment,
            server: "push",
            method: "POST",
            path: `/4/broadcasts/apps/${credentials.topic}`,
            headers: {
              "apns-channel-id": request.channelId,
              "apns-push-type": "liveactivity",
              "apns-priority": String(request.priority),
              "apns-expiration": yield* expiration
            },
            body: JSON.stringify(request.body)
          })
        }),
      openChannel: (environment: ApnsEnvironment) =>
        Effect.gen(function*() {
          // Tried once: one opened by an attempt that got no answer would be lost, never closed.
          const answer = yield* attempt({
            environment,
            server: "channels",
            method: "POST",
            path: channelsPath,
            headers: {},
            body: JSON.stringify({ "message-storage-policy": mostRecentMessageStored, "push-type": "LiveActivity" })
          })
          const channelId = answer["apns-channel-id"]
          if (typeof channelId !== "string" || channelId === "") {
            return yield* Effect.fail(
              ApnsError.unsent("APNs opened no channel")
            )
          }
          return channelId
        }),
      closeChannel: (environment: ApnsEnvironment, channelId: string) =>
        Effect.asVoid(call({
          environment,
          server: "channels",
          method: "DELETE",
          path: channelsPath,
          headers: { "apns-channel-id": channelId }
        }))
    }
  })

const parseReason = (body: string) => {
  try {
    return (JSON.parse(body) as { reason?: string }).reason ?? "Unknown"
  } catch {
    return body || "Unknown"
  }
}

/**
 * The token, or the channel, is gone for good.
 * https://developer.apple.com/documentation/usernotifications/handling-error-responses-from-apns
 */
const isTokenGone = (status: number, reason: string) =>
  status === 410 || reason === "BadDeviceToken" || reason === "Unregistered" ||
  reason === "DeviceTokenNotForTopic" || reason === "ChannelNotRegistered"
