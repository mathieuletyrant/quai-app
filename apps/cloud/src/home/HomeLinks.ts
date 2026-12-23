import { HomeProtocol } from "@quai/api"
import * as HomeId from "@quai/api/HomeId"
import { pairingHash } from "@quai/domain/home/Devices.ts"
import { HomeError, offlineMessage } from "@quai/domain/home/HomeLink.ts"
import { PublicAccess } from "@quai/domain/PublicAccess.ts"
import { Apns, ApnsError } from "@quai/domain/push/Apns.ts"
import { ServerInfo } from "@quai/domain/Version.ts"
import { Clock, Config, Context, Deferred, Effect, Layer, Option, Random, Redacted, Ref, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { Socket } from "effect/socket"
import { createPublicKey, randomBytes, verify } from "node:crypto"
import { makeChannelLedger, maxChannelsPerHome } from "./HomeChannels.ts"
import { makeRefusalLedger, type Outdated, outdatedSide, type Refusal } from "./Refusals.ts"

type HomeMessage = HomeProtocol.HomeMessage
type CloudMessage = HomeProtocol.CloudMessage
/** Why a home is refused a channel it doesn't hold. */
const notYours = "not a channel of this home"
/** What a home asks of APNs, each answered with a `PushResponse`. */
type ApnsMessage = Extract<HomeMessage, { _tag: "PushRequest" | "BroadcastRequest" | "OpenChannel" | "CloseChannel" }>

const CloudJson = Schema.fromJsonString(HomeProtocol.CloudMessage)
const decodeHomeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(HomeProtocol.HomeMessage))

export const Timing = {
  /** The Cloud pings this often; Quai Home reconnects after 60 s without one. */
  pingMs: 20_000,
  /** This long without any message from Quai Home (its Pongs included), the link is dead. */
  silenceMs: 60_000,
  /** Hello and Proof must each come within this. */
  handshakeMs: 10_000,
  /** One log line at most in this time for the unproven connections closed to let others in. */
  evictionLogMs: 60_000,
  /** A home may ask for `pushLimit` pushes in this time; past it they are refused until it has passed. */
  pushWindowMs: 60_000,
  /** How often the Cloud closes the channels of homes gone for good. */
  abandonedSweepMs: 60 * 60_000
} as const

/** Pushes one home may ask for in `Timing.pushWindowMs`: a few iPhones following a few downloads stay far under it. */
export const pushLimit = 300

/**
 * Connections that haven't proved their key yet, at once: each may hold a message of
 * `HomeProtocol.maxMessageBytes` in memory. One more closes any one of them, so idle ones never keep a home
 * out, and a peer opening connections in a loop doesn't close every home's before its proof.
 */
export const maxUnprovenConnections = 8

/** One of the app's requests, as relayed to its home, and what the home answered. */
export type AppRelayRequest = Omit<HomeProtocol.AppRequest, "_tag" | "id">
export interface AppRelayResponse {
  readonly status: number
  readonly contentType?: string
  /** `gzip`: the body is compressed, in base64, as the home sent it. */
  readonly encoding?: "gzip"
  readonly body: string
}
/** Relays one request to a home. */
export type AppRelay = (request: AppRelayRequest) => Effect.Effect<AppRelayResponse, HomeError>

/** One live connection from a Quai Home, past its handshake. */
interface Connection {
  readonly homeId: string
  /** What its Hello said of itself. */
  readonly homeVersion: string
  readonly protocol: number
  readonly connectedAt: number
  /** When it last sent anything, its Pongs included. */
  lastHeardAt: number
  readonly send: (message: CloudMessage) => Effect.Effect<void>
  /** The app's requests relayed on this connection, waiting for the home's answer. */
  readonly relayed: Map<string, Deferred.Deferred<HomeProtocol.AppResponse, HomeError>>
  /** When each push of the last `Timing.pushWindowMs` was asked for. */
  pushedAt: Array<number>
  /** The hashes of the pairing codes the home said are open. */
  pairingHashes: ReadonlySet<string>
  /** Completed to close this connection: another one of the same home replaced it. */
  readonly replaced: Deferred.Deferred<void>
}

/** What the Hello said, for the logs and the status: nothing of it when none came. */
interface Introduced {
  readonly homeVersion: string
  readonly protocol: number
}

type HandshakeOutcome =
  | { readonly _tag: "Accepted"; readonly homeId: string; readonly introduced: Introduced }
  | {
    readonly _tag: "Refused"
    readonly reason: string
    readonly retryAfterSeconds: number
    /** Known once the home proved its key. */
    readonly homeId: string | null
    readonly introduced: Introduced
    readonly outdated: Outdated | null
  }

/** One connected home, as the Cloud's status shows it. */
export interface LinkedHomeStatus {
  readonly homeId: string
  readonly homeVersion: string
  readonly protocol: number
  readonly connectedAt: number
  readonly lastHeardAt: number
  /** The app's requests relayed to it, waiting for its answer. */
  readonly waiting: number
  /** The pushes it asked for in the last minute. */
  readonly pushesLastMinute: number
  /** The APNs channels it holds. */
  readonly channels: number
  /** The pairing codes it said are open. */
  readonly pairingCodes: number
}

/** Where every home stands, in memory: who is linked, who was turned away lately. */
export interface LinksStatus {
  readonly linked: ReadonlyArray<LinkedHomeStatus>
  readonly refused: ReadonlyArray<Refusal>
}

/** Verifies a Proof: an Ed25519 signature of `challengePayload(nonce)` by the Hello's public key. */
export const verifyProof = (publicKey: string, nonce: string, signature: string): boolean => {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" })
    if (key.asymmetricKeyType !== "ed25519") return false
    return verify(null, Buffer.from(HomeProtocol.challengePayload(nonce)), key, Buffer.from(signature, "base64"))
  } catch {
    return false
  }
}

/**
 * Every Quai Home's WebSocket to `/home`: the handshake, which proves the home's key and names the
 * home, then the relay of the app's requests to it and the pushes it asks for. The same home
 * connecting again replaces its old connection.
 */
export class HomeLinks extends Context.Service<HomeLinks, {
  /** Serves one connection from a Quai Home, until it closes. */
  readonly serve: (socket: Socket.Socket) => Effect.Effect<void>
  /** How to relay the app's requests to this home: None while it isn't connected. */
  readonly relayOf: (homeId: string) => Effect.Effect<Option.Option<AppRelay>>
  /** The connected home that said this pairing code is one of its open ones. */
  readonly pairingHome: (code: string) => Effect.Effect<Option.Option<string>>
  /** The connected homes. */
  readonly homeIds: Effect.Effect<ReadonlyArray<string>>
  /** The home's last refusal while its protocol is the reason: its app is told to update. */
  readonly outdatedOf: (homeId: string) => Effect.Effect<Option.Option<Refusal>>
  /** Every home linked, and those refused lately. */
  readonly status: Effect.Effect<LinksStatus>
}>()("quai/HomeLinks") {
  /**
   * `QUAI_HOME_ID`, when set, lists the only homes served (comma-separated): any other is refused at
   * the handshake. Quai Home logs its id (`linked as home …`). `QUAI_MAX_HOMES` caps how many are
   * connected at once.
   */
  static readonly make = Effect.gen(function*() {
    const only = yield* Config.option(Config.String("QUAI_HOME_ID")).pipe(Effect.orDie)
    const expectedHomeIds = Option.map(
      only,
      (ids) => ids.split(",").map((id) => id.trim().toLowerCase()).filter((id) => id !== "")
    )
    if (
      Option.isSome(expectedHomeIds) &&
      (expectedHomeIds.value.length === 0 || expectedHomeIds.value.some((id) => !/^[0-9a-f]{32}$/.test(id)))
    ) {
      return yield* Effect.die(new Error("QUAI_HOME_ID: a home id is 32 hex characters, as Quai Home logs it"))
    }
    const maxHomes = yield* Config.option(Config.Int("QUAI_MAX_HOMES")).pipe(Effect.orDie)
    if (Option.isSome(maxHomes) && maxHomes.value < 1) return yield* Effect.die(new Error("QUAI_MAX_HOMES: at least 1"))

    // What a home is told and given: the push key's settings and its pushes, the public access.
    const apns = yield* Apns
    const publicAccess = yield* PublicAccess
    const info = yield* ServerInfo
    const welcomeOf = (homeId: string) =>
      HomeProtocol.Welcome.make({
        homeId,
        version: info.version,
        push: { ...apns.settings, channels: true },
        publicAccess: {
          ...Option.match(publicAccess.url, { onNone: () => ({}), onSome: (url) => ({ url }) }),
          headers: publicAccess.headers.map((header) => ({
            name: header.name,
            value: Redacted.value(header.value)
          }))
        }
      })

    /** The connection of each home connected now. */
    const connections = new Map<string, Connection>()
    const requestCount = yield* Ref.make(0)
    const connectedCount = (except: string) => [...connections.keys()].filter((id) => id !== except).length

    /** Relays one of the app's requests on this connection, and waits for the home's answer. */
    const relay = (connection: Connection): AppRelay => (appRequest) =>
      Effect.gen(function*() {
        const id = `a${yield* Ref.updateAndGet(requestCount, (count) => count + 1)}`
        const answer = yield* Deferred.make<HomeProtocol.AppResponse, HomeError>()
        connection.relayed.set(id, answer)
        yield* connection.send(HomeProtocol.AppRequest.make({ ...appRequest, id }))
        const response = yield* Deferred.await(answer).pipe(
          Effect.timeoutOrElse({
            duration: HomeProtocol.appRequestTimeoutSeconds * 1000,
            orElse: () => Effect.fail(new HomeError({ reason: "timeout", message: "Quai Home didn't answer in time" }))
          }),
          Effect.ensuring(Effect.sync(() => connection.relayed.delete(id)))
        )
        return {
          status: response.status,
          body: response.body,
          ...(response.contentType === undefined ? {} : { contentType: response.contentType }),
          ...(response.encoding === undefined ? {} : { encoding: response.encoding })
        }
      })

    /** Whether this home may ask for one more push now: at most `pushLimit` in `Timing.pushWindowMs`. */
    const mayPush = (connection: Connection, now: number) => {
      connection.pushedAt = connection.pushedAt.filter((at) => now - at < Timing.pushWindowMs)
      if (connection.pushedAt.length >= pushLimit) return false
      connection.pushedAt.push(now)
      return true
    }

    const channels = makeChannelLedger()
    const refusals = makeRefusalLedger()
    const refusal = (reason: string, tokenGone = false) => new ApnsError({ status: null, reason, tokenGone })
    /** A channel APNs no longer holds is no home's any more. */
    const releasedIfGone = (channelId: string) => (error: ApnsError) =>
      Effect.sync(() => error.tokenGone && channels.released(channelId))

    /** What a home asked of APNs, done with the Cloud's key: on its own channels only, at most `maxChannelsPerHome`. */
    const apnsCall = (homeId: string, message: ApnsMessage): Effect.Effect<string | undefined, ApnsError> => {
      switch (message._tag) {
        case "PushRequest": {
          const { _tag, id, ...request } = message
          return Effect.as(apns.send(request), undefined)
        }
        case "BroadcastRequest": {
          const { _tag, id, ...request } = message
          if (!channels.claim({ homeId, channelId: request.channelId, environment: request.environment })) {
            return Effect.fail(refusal(notYours, true))
          }
          return Effect.as(apns.broadcast(request), undefined).pipe(Effect.tapError(releasedIfGone(request.channelId)))
        }
        case "OpenChannel":
          if (!channels.mayOpen(homeId)) {
            return Effect.fail(refusal(`too many channels open: at most ${maxChannelsPerHome} per home`))
          }
          return Effect.tap(
            apns.openChannel(message.environment),
            (channelId) => Effect.sync(() => channels.opened({ homeId, channelId, environment: message.environment }))
          )
        case "CloseChannel": {
          const { channelId, environment } = message
          if (!channels.claim({ homeId, channelId, environment })) return Effect.fail(refusal(notYours, true))
          return apns.closeChannel(environment, channelId).pipe(
            Effect.tap(() => Effect.sync(() => channels.released(channelId))),
            Effect.tapError(releasedIfGone(channelId)),
            Effect.as(undefined)
          )
        }
      }
    }

    /** Closes with APNs the channels of homes gone for good; one APNs didn't close is tried again next time. */
    const closeAbandoned = Effect.gen(function*() {
      if (!(yield* apns.configured)) return
      const now = yield* Clock.currentTimeMillis
      yield* Effect.forEach(
        channels.abandoned(now),
        (channel) =>
          apns.closeChannel(channel.environment, channel.channelId).pipe(
            Effect.tap(() => Effect.sync(() => channels.released(channel.channelId))),
            Effect.tapError(releasedIfGone(channel.channelId)),
            Effect.ignore
          ),
        { discard: true }
      )
    })
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(Effect.sleep(Timing.abandonedSweepMs), closeAbandoned)))

    /**
     * Does what a home asked of APNs (a push, a broadcast, a channel opened or closed) with the
     * Cloud's key, and tells it what APNs answered.
     */
    const push = (connection: Connection, message: ApnsMessage) =>
      Effect.gen(function*() {
        const { id } = message
        const refused = (reason: string) =>
          HomeProtocol.PushResponse.make({ id, error: { status: null, reason, tokenGone: false } })
        if (!(yield* apns.configured)) return refused("this Quai Cloud has no APNs key")
        if (!mayPush(connection, yield* Clock.currentTimeMillis)) {
          return refused("too many pushes: try again in a minute")
        }
        return yield* apnsCall(connection.homeId, message).pipe(
          Effect.map((channelId) =>
            HomeProtocol.PushResponse.make({ id, ...(channelId === undefined ? {} : { channelId }) })
          ),
          Effect.catchTag("ApnsError", (error) =>
            Effect.succeed(
              HomeProtocol.PushResponse.make({
                id,
                error: { status: error.status, reason: error.reason, tokenGone: error.tokenGone }
              })
            ))
        )
      })

    /** Completed to close a connection that hasn't proved its key. */
    const unproven = new Set<Deferred.Deferred<void>>()
    let unloggedEvictions = 0
    let nextEvictionLogAt = 0
    /** Makes room for one more unproven connection: closes any one of them when every place is taken. */
    const makeRoom = Effect.gen(function*() {
      if (unproven.size < maxUnprovenConnections) return
      const picked = [...unproven][Math.floor((yield* Random.next) * unproven.size)]!
      unproven.delete(picked)
      yield* Deferred.succeed(picked, undefined)
      unloggedEvictions++
      const now = yield* Clock.currentTimeMillis
      if (now < nextEvictionLogAt) return
      yield* Effect.logWarning(
        `closed ${unloggedEvictions} of the connections that hadn't proved their key, to let others in`
      )
      unloggedEvictions = 0
      nextEvictionLogAt = now + Timing.evictionLogMs
    })
    const serve = (socket: Socket.Socket) =>
      Effect.gen(function*() {
        const pull = yield* Socket.readerString(socket)
        const writer = yield* socket.writer
        const send = (message: CloudMessage) =>
          Schema.encodeEffect(CloudJson)(message).pipe(
            Effect.flatMap(writer.write),
            Effect.catch((error) => Effect.logDebug(`could not send ${message._tag}`, error))
          )
        const close = (code: number, reason: string) => Effect.ignore(writer.write(new Socket.CloseEvent(code, reason)))

        const frames: Array<string> = []
        const lastHeard = yield* Ref.make(yield* Clock.currentTimeMillis)
        const next: Effect.Effect<Option.Option<HomeMessage>, Socket.SocketError> = Effect.gen(function*() {
          if (frames.length === 0) frames.push(...(yield* pull))
          yield* Ref.set(lastHeard, yield* Clock.currentTimeMillis)
          return decodeHomeMessage(frames.shift()!)
        })
        const expect = <T extends HomeMessage["_tag"]>(tag: T) =>
          Effect.gen(function*() {
            const message = yield* next
            return Option.isSome(message) && message.value._tag === tag
              ? Option.some(message.value as Extract<HomeMessage, { readonly _tag: T }>)
              : Option.none()
          }).pipe(Effect.timeoutOption(Timing.handshakeMs), Effect.map(Option.flatten))

        /**
         * Hello, then the proof of its key, then whether it is served. A protocol out of range is
         * refused after the proof, so the refusal names its home and its app hears what to update;
         * a home that doesn't prove its key is refused for its protocol all the same.
         */
        const handshake = Effect.gen(function*(): Effect.fn.Return<HandshakeOutcome, Socket.SocketError> {
          const hello = yield* expect("Hello")
          if (Option.isNone(hello)) {
            return {
              _tag: "Refused",
              reason: "expected a Hello",
              retryAfterSeconds: 60,
              homeId: null,
              introduced: { homeVersion: "unknown", protocol: 0 },
              outdated: null
            }
          }
          const { protocol, homeVersion, publicKey } = hello.value
          const introduced = { homeVersion, protocol }
          const refused = (reason: string, retryAfterSeconds: number, homeId: string | null) =>
            ({ _tag: "Refused", reason, retryAfterSeconds, homeId, introduced, outdated }) as const
          const outdated = outdatedSide(protocol, {
            min: HomeProtocol.minProtocolVersion,
            max: HomeProtocol.protocolVersion
          })
          const protocolReason =
            `this Cloud speaks protocols ${HomeProtocol.minProtocolVersion} to ${HomeProtocol.protocolVersion}, this Quai Home ${protocol}`
          const nonce = randomBytes(32).toString("base64")
          yield* send(HomeProtocol.Challenge.make({ nonce }))
          const proof = yield* expect("Proof")
          if (Option.isNone(proof) || !verifyProof(publicKey, nonce, proof.value.signature)) {
            return outdated === null
              ? refused("the proof doesn't match the public key", 60, null)
              : refused(protocolReason, 3600, null)
          }
          const homeId = HomeId.homeId(publicKey)
          if (outdated !== null) return refused(protocolReason, 3600, homeId)
          if (Option.isSome(expectedHomeIds) && !expectedHomeIds.value.includes(homeId)) {
            return refused(
              `this Cloud serves ${expectedHomeIds.value.join(", ")} only (QUAI_HOME_ID), not ${homeId}`,
              3600,
              homeId
            )
          }
          if (Option.isSome(maxHomes) && connectedCount(homeId) >= maxHomes.value) {
            return refused(
              `this Cloud serves ${maxHomes.value} home${maxHomes.value === 1 ? "" : "s"} at most`,
              300,
              homeId
            )
          }
          return { _tag: "Accepted", homeId, introduced }
        })

        const evicted = yield* Deferred.make<void>()
        yield* makeRoom
        unproven.add(evicted)
        const outcome = yield* Effect.raceFirst(handshake, Effect.as(Deferred.await(evicted), null)).pipe(
          Effect.ensuring(Effect.sync(() => unproven.delete(evicted)))
        )
        // Closed with no Refused: its home did nothing wrong, and tries again as after any cut.
        if (outcome === null) return yield* close(1013, "too many connections proving their key")
        const now = yield* Clock.currentTimeMillis
        if (outcome._tag === "Refused") {
          const { homeId, introduced, outdated, reason } = outcome
          const refusal = refusals.refused({ homeId, ...introduced, reason, outdated }, now)
          yield* Effect.logInfo(
            `refused ${
              homeId === null ? "a Quai Home" : `home ${homeId}`
            } (Quai Home ${introduced.homeVersion}, protocol ${introduced.protocol}): ${reason}`
          ).pipe(Effect.annotateLogs({ refusals: refusal.count }))
          yield* send(HomeProtocol.Refused.make({ reason, retryAfterSeconds: outcome.retryAfterSeconds }))
          return yield* close(1008, reason)
        }

        const { homeId, introduced } = outcome
        refusals.welcomed(homeId)
        const connection: Connection = {
          homeId,
          ...introduced,
          connectedAt: now,
          lastHeardAt: now,
          send,
          relayed: new Map(),
          pushedAt: [],
          pairingHashes: new Set(),
          replaced: yield* Deferred.make<void>()
        }
        const previous = connections.get(homeId)
        if (previous !== undefined) yield* Deferred.succeed(previous.replaced, undefined)
        connections.set(homeId, connection)
        channels.connected(homeId)
        yield* Effect.addFinalizer(() =>
          Effect.gen(function*() {
            if (connections.get(homeId) === connection) {
              connections.delete(homeId)
              channels.disconnected(homeId, yield* Clock.currentTimeMillis)
            }
            const offline = new HomeError({ reason: "offline", message: offlineMessage })
            for (const answer of connection.relayed.values()) yield* Deferred.fail(answer, offline)
            yield* Effect.logInfo(`home ${homeId} disconnected`)
          })
        )

        yield* send(welcomeOf(homeId))
        yield* Effect.logInfo(
          `home ${homeId} connected (Quai Home ${introduced.homeVersion}, protocol ${introduced.protocol})`
        )

        const read = Effect.forever(Effect.gen(function*() {
          const decoded = yield* next
          // What an older Quai Home still sends (`ServicesChanged`) lands here too: nothing reads it.
          if (Option.isNone(decoded)) {
            return yield* Effect.logDebug("ignored a message from Quai Home that isn't part of the protocol")
          }
          const message = decoded.value
          connection.lastHeardAt = yield* Ref.get(lastHeard)
          switch (message._tag) {
            case "AppResponse": {
              const answer = connection.relayed.get(message.id)
              if (answer === undefined) return
              connection.relayed.delete(message.id)
              return yield* Deferred.succeed(answer, message)
            }
            case "PushRequest":
            case "BroadcastRequest":
            case "OpenChannel":
            case "CloseChannel":
              return yield* Effect.forkScoped(Effect.flatMap(push(connection, message), send))
            case "PairingCodes":
              connection.pairingHashes = new Set(message.hashes.slice(0, HomeProtocol.maxPairingCodes))
              return
            case "Pong":
            case "Hello":
            case "Proof":
              return
          }
        }))

        const ping = Effect.forever(Effect.andThen(
          Effect.sleep(Timing.pingMs),
          Effect.flatMap(Clock.currentTimeMillis, (at) => send(HomeProtocol.Ping.make({ at })))
        ))

        const silence = Effect.gen(function*() {
          while (true) {
            const quietFor = (yield* Clock.currentTimeMillis) - (yield* Ref.get(lastHeard))
            if (quietFor >= Timing.silenceMs) {
              return yield* Effect.logInfo(`home ${homeId} silent for ${Timing.silenceMs / 1000} s`)
            }
            yield* Effect.sleep(Timing.silenceMs - quietFor)
          }
        })

        yield* Effect.forkScoped(ping)
        yield* Effect.raceAllFirst([read, silence, Deferred.await(connection.replaced)])
        yield* close(1000, "closing")
      }).pipe(
        Effect.scoped,
        Effect.catchTag("SocketError", () => Effect.void)
      )

    return {
      serve,
      relayOf: (homeId) =>
        Effect.sync(() => {
          const connection = connections.get(homeId)
          return connection === undefined ? Option.none() : Option.some(relay(connection))
        }),
      pairingHome: (code) =>
        Effect.sync(() => {
          const hash = pairingHash(code)
          const holder = [...connections].find(([, connection]) => connection.pairingHashes.has(hash))
          return Option.fromNullishOr(holder?.[0])
        }),
      homeIds: Effect.sync(() => [...connections.keys()]),
      outdatedOf: (homeId) =>
        Effect.map(Clock.currentTimeMillis, (now) => Option.fromNullishOr(refusals.outdatedOf(homeId, now))),
      status: Effect.map(Clock.currentTimeMillis, (now) => ({
        linked: [...connections.values()].map((connection) => ({
          homeId: connection.homeId,
          homeVersion: connection.homeVersion,
          protocol: connection.protocol,
          connectedAt: connection.connectedAt,
          lastHeardAt: connection.lastHeardAt,
          waiting: connection.relayed.size,
          pushesLastMinute: connection.pushedAt.filter((at) => now - at < Timing.pushWindowMs).length,
          channels: channels.countOf(connection.homeId),
          pairingCodes: connection.pairingHashes.size
        })),
        refused: refusals.recent(now)
      }))
    } satisfies HomeLinks["Service"]
  })

  static readonly layer = Layer.effect(HomeLinks, HomeLinks.make)
}

/** `GET /home`: Quai Home's WebSocket. */
export const HomeRoute = HttpRouter.use((router) =>
  Effect.gen(function*() {
    const links = yield* HomeLinks
    yield* router.add(
      "GET",
      "/home",
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        const socket = yield* request.upgrade
        yield* links.serve(socket)
        return HttpServerResponse.empty()
      }).pipe(
        Effect.catchTag("HttpServerError", () =>
          Effect.succeed(HttpServerResponse.text("Quai Home connects here with a WebSocket.", { status: 426 })))
      )
    )
  })
)
