import { type ApnsEnvironment, HomeProtocol, say } from "@quai/api"
import type { RelayedAnswer } from "@quai/domain/home/ConsoleRelay.ts"
import { ApnsError, type ApnsRequest, type BroadcastRequest } from "@quai/domain/push/Apns.ts"
import { Clock, Context, Deferred, Effect, Layer, Random, Ref, Schema, type Scope, Semaphore } from "effect"
import { Socket } from "effect/socket"
import { CloudSeen } from "./CloudSeen.ts"
import { HomeKey } from "./HomeKey.ts"
import { Journal } from "./Journal.ts"
import { LocalHome, startingMessage } from "./LocalHome.ts"
import { homeVersion } from "./Version.ts"

type HomeMessage = HomeProtocol.HomeMessage
type CloudMessageOf<Tag extends HomeProtocol.CloudMessage["_tag"]> = Extract<
  HomeProtocol.CloudMessage,
  { readonly _tag: Tag }
>

const HomeJson = Schema.fromJsonString(HomeProtocol.HomeMessage)
const CloudJson = Schema.fromJsonString(HomeProtocol.CloudMessage)

/** Reads a frame from the cloud; anything we can't read is None. */
export const decodeCloudMessage = Schema.decodeUnknownOption(CloudJson)

export const Reconnect = {
  /**
   * Down less than this, the link tries again at least every `quickMaxMs`: a Quai Cloud that
   * restarts (a deployment, a rollout of its container) drops every home at once and refuses them
   * until it is up again, for a few minutes at most. Backing off to a minute there would keep a home
   * unlinked up to a minute after the Cloud is back.
   */
  quickForMs: 5 * 60_000,
  quickMaxMs: 5_000,
  /** Down longer: the Cloud or the network is out, tries every minute at most. */
  slowMaxMs: 60_000
} as const

/** Wait before the next try: 1 s doubling, to 5 s while down for less than 5 min, then to 1 min. A Welcome starts over. */
export const reconnectDelayMs = (failures: number, downForMs: number) =>
  Math.min(1_000 * 2 ** failures, downForMs < Reconnect.quickForMs ? Reconnect.quickMaxMs : Reconnect.slowMaxMs)

/**
 * A wait spread between half and all of it, by `random` in [0, 1): the homes a restart of the
 * Cloud dropped together don't all knock at the same moment on a container just starting.
 */
export const spreadDelayMs = (delayMs: number, random: number) => Math.round(delayMs * (0.5 + random / 2))

/** The cloud pings every 20 s: this long without one, the link is dead even if the socket isn't closed. */
export const heartbeatTimeoutMs = 60_000

/** How long a push waits for Quai Cloud to say what APNs answered (APNs itself gets 10 s there). */
export const pushTimeoutMs = 15_000

/**
 * The link down this long is said in the journal, and its return after that: the hosted Cloud's
 * drops of a few seconds, several times a day, are not.
 */
export const unreachableAfterMs = 60_000

/** Why a push didn't go, when it never reached APNs. */
export const notLinkedMessage = say({ en: "Quai Cloud isn't reachable", fr: "Quai Cloud est injoignable" })
export const noCloudMessage = say({
  en: "No Quai Cloud is set: set QUAI_CLOUD_URL on Quai Home",
  fr: "Aucun Quai Cloud n'est défini\u00a0: définissez QUAI_CLOUD_URL sur Quai Home"
})
/** A Quai Cloud before channels (protocol 15) starts no Live Activity. */
export const oldCloudMessage = say({
  en: "Quai Cloud is too old for Live Activities: update it",
  fr: "Quai Cloud est trop ancien pour les Activités en direct\u00a0: mettez-le à jour"
})

/** One of the app's requests, as Quai Cloud relays it, and what answers it: the home's own routes. */
export type AppRequest = Omit<HomeProtocol.AppRequest, "_tag" | "id">
export type AppHandler = (request: AppRequest) => Effect.Effect<RelayedAnswer>

/** The app's requests answered at once; the others wait their turn. */
const appConcurrency = 8

type Outcome =
  | { readonly _tag: "Closed"; readonly reason: string }
  | { readonly _tag: "Refused"; readonly reason: string; readonly retryAfterSeconds: number }

const unsent = (reason: string) => new ApnsError({ status: null, reason, tokenGone: false })

/** How the link to Quai Cloud has gone lately, for the console: since when it is up, why it went down or was refused. */
export interface LinkDiagnostics {
  /** Since when the current connection is welcomed. */
  readonly linkedSince?: number
  /** Why the link last went down (or a try failed), and when. */
  readonly lastDrop?: { readonly reason: string; readonly at: number }
  /** The Cloud refused this home the last time it tried. */
  readonly refused?: { readonly reason: string; readonly at: number; readonly retryAt: number }
  /** Tries since the last Welcome. */
  readonly attempts: number
}

/**
 * The one WebSocket to Quai Cloud. Quai Home runs Quai for its home: over the link it only
 * proves the home key, answers the app's requests the Cloud relays, asks the Cloud to send its
 * pushes, and says which pairing codes are open. It reconnects on its own.
 */
export class Link extends Context.Service<Link, {
  /** Whether the cloud welcomed this connection. */
  readonly linked: Effect.Effect<boolean>
  /** What the Cloud last said of itself in its Welcome: its push key's settings, its public access. */
  readonly welcome: () => HomeProtocol.Welcome | null
  /** How the link has gone lately. */
  readonly diagnostics: () => LinkDiagnostics
  /** Has Quai Cloud send one push to APNs. Fails, as APNs would, when it can't be reached or refuses. */
  readonly push: (request: ApnsRequest) => Effect.Effect<void, ApnsError>
  /** Has Quai Cloud broadcast one Live Activity push on its channel. */
  readonly broadcast: (request: BroadcastRequest) => Effect.Effect<void, ApnsError>
  /** Has Quai Cloud open a channel with APNs: its id. */
  readonly openChannel: (environment: ApnsEnvironment) => Effect.Effect<string, ApnsError>
  readonly closeChannel: (environment: ApnsEnvironment, channelId: string) => Effect.Effect<void, ApnsError>
  /** Answers the app's requests the Cloud relays. Until set, 503. */
  readonly answerApp: (handler: AppHandler) => Effect.Effect<void>
}>()("quai-home/Link") {
  /** No `QUAI_CLOUD_URL`: nothing to link to. Quai Home runs alone: no app from outside, no push. */
  static readonly unlinked = Layer.succeed(Link, {
    linked: Effect.succeed(false),
    welcome: () => null,
    diagnostics: () => ({ attempts: 0 }),
    push: () => Effect.fail(unsent(noCloudMessage)),
    broadcast: () => Effect.fail(unsent(noCloudMessage)),
    openChannel: () => Effect.fail(unsent(noCloudMessage)),
    closeChannel: () => Effect.fail(unsent(noCloudMessage)),
    answerApp: () => Effect.void
  })

  static readonly layer = Layer.effect(
    Link,
    Effect.gen(function*() {
      const cloudSeen = yield* CloudSeen
      const key = yield* HomeKey
      const local = yield* LocalHome
      const journal = yield* Journal
      const socket = yield* Socket.Socket
      const current = yield* Ref.make<((message: HomeMessage) => Effect.Effect<void>) | null>(null)
      const linked = yield* Ref.make(false)
      const failures = yield* Ref.make(0)
      const pushCount = yield* Ref.make(0)
      const appHandler = yield* Ref.make<AppHandler | null>(null)
      let welcome: HomeProtocol.Welcome | null = null
      /** Why the Cloud last refused this home: said once in the journal, not at every try. */
      let refusedFor: string | null = null
      /** Since when the link is down, and whether the journal said so. */
      let downSince: number | null = null
      let diagnostics: LinkDiagnostics = { attempts: 0 }
      let saidUnreachable = false
      /** The pushes waiting for the Cloud's answer, on the current connection. */
      const pushes = new Map<string, Deferred.Deferred<HomeProtocol.PushResponse, ApnsError>>()

      const hello = HomeProtocol.Hello.make({
        protocol: HomeProtocol.protocolVersion,
        homeVersion,
        publicKey: key.publicKey
      })

      const connection = Effect.gen(function*() {
        const pull = yield* Socket.readerString(socket)
        const writer = yield* socket.writer
        const write = (message: HomeMessage) =>
          Schema.encodeEffect(HomeJson)(message).pipe(
            Effect.flatMap(writer.write),
            Effect.catch((error) => Effect.logWarning(`could not send ${message._tag}`, error))
          )
        const semaphore = yield* Semaphore.make(appConcurrency)
        const lastPing = yield* Ref.make(yield* Clock.currentTimeMillis)

        yield* write(hello)
        yield* Ref.set(current, write)
        yield* Effect.addFinalizer(() =>
          Effect.gen(function*() {
            yield* Ref.set(current, null)
            yield* Ref.set(linked, false)
            for (const answer of pushes.values()) yield* Deferred.fail(answer, unsent(notLinkedMessage))
            pushes.clear()
          })
        )
        /** What this connection last told the Cloud of the pairing codes: said again only when it changed. */
        let told: string | null = null
        const pairingCodes = Effect.flatMap(local.pairingHashes, (open) => {
          const hashes = open.slice(0, HomeProtocol.maxPairingCodes)
          if (told === hashes.join()) return Effect.void
          told = hashes.join()
          return write(HomeProtocol.PairingCodes.make({ hashes }))
        })

        /** The Cloud welcomed this home: it hears the open pairing codes, now and as they change. */
        const welcomed = (message: CloudMessageOf<"Welcome">) =>
          Effect.gen(function*() {
            if (message.homeId !== key.homeId) {
              yield* Effect.logWarning(`the cloud welcomed home ${message.homeId}, this is ${key.homeId}`)
            }
            yield* Effect.logInfo(`linked as home ${key.homeId}`)
            welcome = message
            refusedFor = null
            const { lastDrop } = diagnostics
            diagnostics = {
              linkedSince: yield* Clock.currentTimeMillis,
              attempts: 0,
              ...(lastDrop === undefined ? {} : { lastDrop })
            }
            yield* reachable
            yield* Ref.set(failures, 0)
            yield* Ref.set(linked, true)
            // On disk, without holding up the link.
            yield* Effect.forkDetach(cloudSeen.linked)
            yield* pairingCodes
            yield* Effect.forkScoped(Effect.forever(Effect.andThen(local.pairingChanged, pairingCodes)))
          })

        /** One of the app's requests: answered by the home's routes, a few at a time. */
        const answerApp = (message: CloudMessageOf<"AppRequest">) =>
          Effect.gen(function*() {
            const { _tag, id, ...request } = message
            const handler = yield* Ref.get(appHandler)
            const answer: RelayedAnswer = handler === null || !HomeProtocol.isAppPath(request.path)
              ? handler === null
                ? { status: 503, body: JSON.stringify({ _tag: "HomeOffline", message: startingMessage }) }
                : { status: 404, body: "" }
              : yield* handler(request)
            const response = HomeProtocol.AppResponse.make({ id, ...answer })
            const bytes = Buffer.byteLength(JSON.stringify(response))
            if (bytes <= HomeProtocol.maxMessageBytes) return yield* write(response)
            // Sent, it would have the Cloud close the link, and every other request fail with it.
            yield* Effect.logWarning(
              `the answer to ${request.method} ${
                request.path.split("?")[0]
              } is ${bytes} bytes, over the ${HomeProtocol.maxMessageBytes} the link to the cloud carries: not sent`
            )
            yield* write(HomeProtocol.AppResponse.make({ id, status: 500, body: "" }))
          })

        /** What APNs answered a push still waiting on this connection. */
        const pushed = (message: CloudMessageOf<"PushResponse">) =>
          Effect.suspend(() => {
            const answer = pushes.get(message.id)
            if (answer === undefined) return Effect.void
            pushes.delete(message.id)
            return Deferred.succeed(answer, message)
          })

        /** One message from the Cloud that keeps the connection going. */
        const handle = (
          message: Exclude<HomeProtocol.CloudMessage, CloudMessageOf<"Refused">>
        ): Effect.Effect<unknown, never, Scope.Scope> => {
          switch (message._tag) {
            case "Challenge":
              return write(HomeProtocol.Proof.make({ signature: key.sign(message.nonce) }))
            case "Welcome":
              return welcomed(message)
            case "Ping":
              return Effect.flatMap(
                Effect.flatMap(Clock.currentTimeMillis, (now) => Ref.set(lastPing, now)),
                () => write(HomeProtocol.Pong.make({ at: message.at }))
              )
            case "AppRequest":
              return Effect.asVoid(Effect.forkScoped(semaphore.withPermit(answerApp(message))))
            case "PushResponse":
              return pushed(message)
          }
        }

        /**
         * One frame from the Cloud; an outcome only when the Cloud refused this home. Anything not part of the
         * protocol is logged and left.
         */
        const receive = (frame: string): Effect.Effect<Outcome | undefined, never, Scope.Scope> => {
          const decoded = decodeCloudMessage(frame)
          if (decoded._tag === "None") {
            return Effect.as(
              Effect.logWarning("ignored a message from the cloud that isn't part of the protocol"),
              undefined
            )
          }
          const message = decoded.value
          if (message._tag === "Refused") {
            return Effect.succeed(
              {
                _tag: "Refused",
                reason: message.reason,
                retryAfterSeconds: message.retryAfterSeconds
              } satisfies Outcome
            )
          }
          // What a handler yields is never an outcome: `Deferred.succeed`'s `true` once closed the link.
          return Effect.as(handle(message), undefined)
        }

        const read = Effect.gen(function*() {
          while (true) {
            for (const frame of yield* pull) {
              const outcome = yield* receive(frame)
              if (outcome !== undefined) return outcome
            }
          }
        })

        const heartbeat = Effect.gen(function*() {
          while (true) {
            const silentFor = (yield* Clock.currentTimeMillis) - (yield* Ref.get(lastPing))
            if (silentFor >= heartbeatTimeoutMs) {
              const seconds = heartbeatTimeoutMs / 1000
              return {
                _tag: "Closed",
                reason: say({ en: `no ping for ${seconds} s`, fr: `aucun ping depuis ${seconds}\u00a0s` })
              } satisfies Outcome
            }
            yield* Effect.sleep(heartbeatTimeoutMs - silentFor)
          }
        })

        return yield* Effect.raceFirst(read, heartbeat)
      }).pipe(
        Effect.scoped,
        Effect.catchTag(
          "SocketError",
          (error) => Effect.succeed({ _tag: "Closed", reason: error.message } satisfies Outcome)
        )
      )

      /** A refusal goes to the journal once per reason: a Cloud too old for this Quai Home says so there. */
      const refused = (reason: string) =>
        Effect.suspend(() => {
          if (refusedFor === reason) return Effect.void
          refusedFor = reason
          return journal.note({
            level: "warn",
            source: "cloud",
            kind: "cloud.refused",
            text: say({
              en: `Quai Cloud refused this Quai Home: ${reason}`,
              fr: `Quai Cloud a refusé ce Quai Home\u00a0: ${reason}`
            })
          })
        })

      /** Linked again: the journal says so when it said the Cloud was out of reach. */
      const reachable = Effect.suspend(() => {
        downSince = null
        if (!saidUnreachable) return Effect.void
        saidUnreachable = false
        return journal.note({
          level: "info",
          source: "cloud",
          kind: "cloud.reachable",
          text: say({ en: "Quai Cloud is reachable again", fr: "Quai Cloud est de nouveau joignable" })
        })
      })

      /** Still not linked: once it has lasted `unreachableAfterMs`, the journal says what that means. */
      const unreachable = Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis
        downSince ??= now
        if (saidUnreachable || now - downSince < unreachableAfterMs) return
        saidUnreachable = true
        yield* journal.note({
          level: "warn",
          source: "cloud",
          kind: "cloud.unreachable",
          text: say({
            en: "Quai Cloud isn't reachable: the app can't reach this home from outside, and nothing is pushed",
            fr:
              "Quai Cloud est injoignable\u00a0: l'app ne peut pas joindre cette maison de l'extérieur, et aucun push n'est envoyé"
          })
        })
      })

      /** What this try ended with, for the console. */
      const tried = (outcome: Outcome, seconds: number) =>
        Effect.map(Clock.currentTimeMillis, (at) => {
          const attempts = diagnostics.attempts + 1
          const { lastDrop, refused } = diagnostics
          diagnostics = outcome._tag === "Refused"
            ? {
              attempts,
              refused: { reason: outcome.reason, at, retryAt: at + seconds * 1000 },
              ...(lastDrop === undefined ? {} : { lastDrop })
            }
            : {
              attempts,
              lastDrop: { reason: outcome.reason, at },
              // A drop after a refusal says nothing new of it: it stands until a Welcome.
              ...(refused === undefined ? {} : { refused })
            }
        })

      const loop = Effect.gen(function*() {
        while (true) {
          const outcome: Outcome = yield* connection
          yield* unreachable
          if (outcome._tag === "Refused") {
            const seconds = Math.max(1, outcome.retryAfterSeconds)
            yield* tried(outcome, seconds)
            yield* Effect.logWarning(`the cloud refused this home: ${outcome.reason}. Trying again in ${seconds} s`)
            yield* refused(outcome.reason)
            yield* Ref.set(failures, 0)
            yield* Effect.sleep(`${seconds} seconds`)
          } else {
            yield* Effect.logInfo(`link to the cloud down: ${outcome.reason}`)
            // `unreachable` just set when the link went down.
            const now = yield* Clock.currentTimeMillis
            const downForMs = now - (downSince ?? now)
            const delayMs = spreadDelayMs(
              reconnectDelayMs(yield* Ref.getAndUpdate(failures, (count) => count + 1), downForMs),
              yield* Random.next
            )
            yield* tried(outcome, delayMs / 1000)
            yield* Effect.sleep(delayMs)
          }
        }
      })
      yield* Effect.forkScoped(loop)

      /**
       * Asks Quai Cloud for one thing of APNs and waits for its answer. One about channels fails at
       * once when the Cloud is older than them.
       */
      const ask = (message: (id: string) => HomeMessage, options?: { readonly channels: boolean }) =>
        Effect.gen(function*() {
          const write = yield* Ref.get(current)
          if (write === null || !(yield* Ref.get(linked))) return yield* Effect.fail(unsent(notLinkedMessage))
          if (options?.channels === true && welcome?.push.channels !== true) {
            return yield* Effect.fail(unsent(oldCloudMessage))
          }
          const id = `p${yield* Ref.updateAndGet(pushCount, (count) => count + 1)}`
          const answer = yield* Deferred.make<HomeProtocol.PushResponse, ApnsError>()
          pushes.set(id, answer)
          yield* write(message(id))
          const response = yield* Deferred.await(answer).pipe(
            Effect.timeoutOrElse({
              duration: pushTimeoutMs,
              orElse: () =>
                Effect.fail(
                  unsent(say({ en: "Quai Cloud didn't answer in time", fr: "Quai Cloud n'a pas répondu à temps" }))
                )
            }),
            Effect.ensuring(Effect.sync(() => pushes.delete(id)))
          )
          if (response.error !== undefined) return yield* Effect.fail(new ApnsError(response.error))
          return response
        })

      return {
        linked: Ref.get(linked),
        welcome: () => welcome,
        diagnostics: () => diagnostics,
        answerApp: (handler) => Ref.set(appHandler, handler),
        push: (request) =>
          Effect.asVoid(
            ask((id) =>
              HomeProtocol.PushRequest.make({ ...request, id, body: request.body as Record<string, unknown> })
            )
          ),
        broadcast: (request) =>
          Effect.asVoid(
            ask((id) =>
              HomeProtocol.BroadcastRequest.make({ ...request, id, body: request.body as Record<string, unknown> }), {
              channels: true
            })
          ),
        openChannel: (environment) =>
          Effect.flatMap(
            ask((id) => HomeProtocol.OpenChannel.make({ id, environment }), { channels: true }),
            (response) =>
              response.channelId === undefined
                ? Effect.fail(
                  unsent(say({ en: "Quai Cloud opened no channel", fr: "Quai Cloud n'a ouvert aucun canal" }))
                )
                : Effect.succeed(response.channelId)
          ),
        closeChannel: (environment, channelId) =>
          Effect.asVoid(ask((id) => HomeProtocol.CloseChannel.make({ id, environment, channelId }), { channels: true }))
      }
    })
  )
}
