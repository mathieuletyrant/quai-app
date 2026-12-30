import { type HomeOffline, inLanguage, type InstanceId, say, type Service, serviceOf } from "@quai/api"
import { Clock, Context, Deferred, Effect, Exit, Layer, Option, Schema } from "effect"
import { readBody } from "../integrations/Integration.ts"
import { Journal } from "../journal/Journal.ts"
import { type CallRequest, HomeLink, type LinkedHome, linkedHome, nameOf, toOffline, type WebUrls } from "./HomeLink.ts"

/** One GET to a service through Quai Home, and the schema of its body. */
export interface Read<A> {
  readonly service: InstanceId
  /** Path and query. */
  readonly path: string
  /**
   * What a service that reads by POST is asked (Transmission's RPC: one path, the question in the
   * body): sent as JSON, or as it is when it is text (rTorrent's XML-RPC), and kept, shared and
   * watched like a GET, by its path and body.
   */
  readonly body?: unknown
  /** How the answer's body is read before its schema, when it isn't JSON (rTorrent's XML-RPC); None: unreadable. */
  readonly parse?: (body: string) => Option.Option<unknown>
  readonly schema: Schema.Codec<A, unknown>
  /** What a 404 means, when it means something (a request deleted). Otherwise a 404 is None. */
  readonly notFound?: A
  /**
   * Its failure says nothing of the service's health (a lookup through its metadata servers): only
   * logged, never journaled as the service not answering.
   */
  readonly tolerated?: boolean
  /**
   * How long its answer serves whoever reads it again: `answerKeptMs` unless what it reads moves
   * faster (`movingAnswerKeptMs`: a queue, the torrents) or hardly at all (`slowAnswerKeptMs`: a library).
   */
  readonly keptMs?: number
}

/** The call a read makes: a GET, or a POST of its body. */
export const readCall = ({ body, path, service }: Pick<Read<unknown>, "service" | "path" | "body">): CallRequest =>
  body === undefined ? { service, method: "GET", path } : { service, method: "POST", path, body }

/** What a read asks, on its service: its path, and its body when it has one. Two reads of one target share an answer. */
export const readTarget = ({ body, path }: Pick<Read<unknown>, "path" | "body">) =>
  body === undefined ? path : `${path} ${JSON.stringify(body)}`

type Reads = Readonly<Record<string, Read<unknown> | null>>
// Distributive over `Read | null`: a read that may be skipped is an Option of its value all the same.
type ValueOf<T> = T extends Read<infer A> ? Option.Option<A> : Option.Option<never>
type ServiceOfRead<T> = T extends Read<unknown> ? T["service"] : never
type Values<R extends Reads> = { readonly [K in keyof R]: ValueOf<R[K]> }
type ServiceOf<R extends Reads> = { [K in keyof R]: ServiceOfRead<R[K]> }[keyof R]

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)[key]
    : undefined

/** An *arr's `testall` answer: the first failing provider's first reason. */
const failedTest = (results: ReadonlyArray<unknown>): unknown => {
  const failed = results.find((result) => field(result, "isValid") === false)
  const failures = field(failed, "validationFailures")
  return Array.isArray(failures) ? field(failures[0], "errorMessage") : undefined
}

/**
 * The error message of a failed call, in the service's words: `[{ errorMessage }]` (an *arr's
 * validation), `[{ isValid, validationFailures }]` (its `testall`), `{ message }`, `{ detail }`
 * (Reclaimerr), or the body itself when it's short.
 */
export const serviceError = (status: number, body: string): string => {
  const parsed = decodeJson(body)
  if (parsed._tag === "Some") {
    const value = parsed.value
    const candidates = [
      Array.isArray(value) ? field(value[0], "errorMessage") : undefined,
      Array.isArray(value) ? failedTest(value) : undefined,
      field(value, "message"),
      field(value, "detail"),
      field(value, "error")
    ]
    const found = candidates.find((candidate): candidate is string => typeof candidate === "string" && candidate !== "")
    if (found !== undefined) return found
  }
  const text = body.trim()
  return text !== "" && text.length <= 200 && !text.startsWith("<") ? text : `HTTP ${status}`
}

/** What came back from a call: the service's answer, or why Quai Home couldn't get one (not offline). */
type Outcome =
  | { readonly _tag: "Answered"; readonly status: number; readonly body: string }
  | { readonly _tag: "Failed"; readonly message: string }

const isSuccess = (status: number) => status >= 200 && status < 300

/**
 * How long a read's 2xx answer serves whoever reads it again, unless the read says otherwise
 * (`Read.keptMs`). A screen's routes are asked together and read the same lists: one call answers
 * them all, and a screen opened again within the minute reads nothing again. How old an answer may
 * be is the read's to say, never the reader's: every reader of one read gets the same. What the
 * stack says it changed meanwhile isn't kept: a service's webhook forgets its answers, a write
 * forgets them all, and a pull reads anew (`ReadSince`).
 */
export const answerKeptMs = 60_000

/** For what moves by itself and is followed as it does: the queues, the torrents and their speeds. */
export const movingAnswerKeptMs = 5_000

/**
 * For the heaviest and what moves least, megabytes a webhook already forgets when they change: the
 * libraries, what's missing, the grabs, Cleanuparr's settings. Without the
 * webhook, a change made in the service's own page shows after this long at most, or on a pull.
 */
export const slowAnswerKeptMs = 10 * 60_000

/** How many GETs had left at some moment: a pull takes no answer of one that left by then. */
export type ReadMark = number

/**
 * Set by a pull, and by what acts, where its request comes in (`DeviceAuthLive`): the answer of a GET that had left
 * by then serves no read of that request, however long its read is kept; one that left since does, so
 * a pull that reads two lists reads a library once. Counted in GETs, not in time: a screen read
 * the same millisecond is still from before. Null: not a pull.
 */
export const ReadSince = Context.Reference<ReadMark | null>("quai/ReadSince", { defaultValue: () => null })

/** A GET on its way (`at` null), or answered at `at` and kept `keptMs`, its read's; the `number`th to leave. */
interface KeptGet<A> {
  readonly service: InstanceId
  readonly answer: A
  readonly keptMs: number
  readonly number: number
  at: number | null
}

/**
 * The GETs on their way and their 2xx answers, by service and path, each kept as long as the read
 * that asked says (`keptMs`).
 */
export const makeKeptGets = <A>() => {
  const gets = new Map<string, KeptGet<A>>()
  const keyOf = (service: InstanceId, path: string) => `${service} ${path}`
  let sweptAt = Number.NEGATIVE_INFINITY
  let left = 0
  return {
    /** How many GETs have left so far. */
    mark: (): ReadMark => left,
    /**
     * The GET on its way, or its answer while it is kept (`kept`); for a pull, only one that left after `since`.
     */
    find: (
      service: InstanceId,
      path: string,
      { now, since = null }: { readonly now: number; readonly since?: ReadMark | null }
    ): { readonly answer: A; readonly kept: boolean } | undefined => {
      const found = gets.get(keyOf(service, path))
      if (found === undefined || (since !== null && found.number <= since)) return undefined
      if (found.at === null) return { answer: found.answer, kept: false }
      return now - found.at < found.keptMs ? { answer: found.answer, kept: true } : undefined
    },
    /**
     * A GET leaves: until it settles, every reader waits for it. What is kept no longer goes. Gives
     * what to call when it came back: kept `keptMs` from then when `keep`, forgotten otherwise
     * (nothing, if another GET of the same took its place meanwhile).
     */
    begin: (
      service: InstanceId,
      path: string,
      answer: A,
      { keptMs = answerKeptMs, now }: { readonly now: number; readonly keptMs?: number }
    ) => {
      const key = keyOf(service, path)
      // A sweep at most every second: a burst of GETs (Free up space's file lists, thousands) isn't quadratic.
      if (now - sweptAt >= 1_000) {
        sweptAt = now
        for (const [other, kept] of gets) if (kept.at !== null && now - kept.at >= kept.keptMs) gets.delete(other)
      }
      left += 1
      const leaving: KeptGet<A> = { service, answer, keptMs, number: left, at: null }
      gets.set(key, leaving)
      return (settledAt: number, keep: boolean) => {
        if (gets.get(key) !== leaving) return
        if (keep) leaving.at = settledAt
        else gets.delete(key)
      }
    },
    /** Forgets a service's answers, or every answer. */
    forget: (service?: InstanceId) => {
      for (const [key, kept] of gets) {
        if (service === undefined || kept.service === service) gets.delete(key)
      }
    },
    size: () => gets.size
  }
}

/**
 * Each kept answer's bodies as decoded, by schema: the readers of one answer share one decode. A
 * library's body runs to megabytes (Radarr's movies: ~90 ms to decode on a laptop), and a screen's
 * routes read it together (the Library, Upcoming, To fix, the Services tile). What is decoded is
 * read-only, so sharing it is safe. Goes with its answer.
 */
const decodedBodies = new WeakMap<Outcome, Map<Schema.Codec<unknown, unknown>, Option.Option<unknown>>>()

/** A 2xx body, decoded once per answer and schema. */
const decodedOnce = <A>(spec: Read<A>, outcome: Extract<Outcome, { _tag: "Answered" }>) => {
  const schema = spec.schema
  let bySchema = decodedBodies.get(outcome)
  if (bySchema === undefined) {
    bySchema = new Map()
    decodedBodies.set(outcome, bySchema)
  }
  const kept = bySchema.get(schema)
  if (kept !== undefined) return kept as Option.Option<A>
  const value = readBody(spec, outcome.body)
  bySchema.set(schema, value)
  return value
}

/** What a read's outcome holds: its value, the read's `notFound` for a 404 that has one, else None. */
const valueOf = <A>(spec: Read<A>, outcome: Outcome): Option.Option<A> => {
  if (outcome._tag === "Failed") return Option.none()
  if (outcome.status === 404 && spec.notFound !== undefined) return Option.some(spec.notFound)
  return isSuccess(outcome.status) ? decodedOnce(spec, outcome) : Option.none()
}

/** Why a read gave nothing, in words for the log and the service's health. */
const whyUnread = (outcome: Outcome) => {
  if (outcome._tag === "Failed") return outcome.message
  return isSuccess(outcome.status)
    ? say("homeReads.unreadableAnswer")
    : `HTTP ${outcome.status}`
}

/** A 4xx says the service is there: what was asked isn't. Anything else counts against its health. */
const countsAgainstService = (outcome: Outcome) =>
  outcome._tag === "Failed" || outcome.status >= 500 || outcome.status < 300

/**
 * The calls the domain makes to the home's services through Quai Home, one policy for all: Quai
 * Home gone, or never there, is `HomeOffline` (503); a service that didn't answer as expected is
 * None for a read, logged once with its service and path (never what it answered), and a refusal
 * in words for a write. The journal gets a line when a service stops answering the reads (no
 * answer, a 5xx, a body Quai can't read; not a 404) and one when it answers again. Reads of the
 * same GET at once share one call, and its 2xx answer serves those that follow for as long as the
 * read says (`Read.keptMs`: `answerKeptMs`, a minute, unless it says otherwise); a write forgets every
 * answer kept (but a GET, which changes nothing), and a service's webhook its own (`forget`), so
 * what changed is read again. A pull's reads take no answer from before it (`ReadSince`).
 */
export class HomeReads extends Context.Service<HomeReads, {
  /** The connected Quai Home: its instances (GLOSSARY) of each service, and what tells them apart. */
  readonly home: Effect.Effect<LinkedHome, HomeOffline>
  /** The services the connected Quai Home reaches. */
  readonly services: Effect.Effect<ReadonlyArray<InstanceId>, HomeOffline>
  /** Where an iPhone opens Radarr and Sonarr, as the connected Quai Home gave them. */
  readonly webUrls: Effect.Effect<WebUrls, HomeOffline>
  /**
   * A GET's body. None when Quai Home didn't get an answer in time or refused the call, when the
   * service answered other than 2xx, or with a body that doesn't decode.
   */
  readonly read: <A>(read: Read<A>) => Effect.Effect<Option.Option<A>, HomeOffline>
  /**
   * Several reads at once. A read set to `null`, or to a service Quai Home doesn't reach, is
   * skipped (None). `unavailable` lists, in the order of the reads, the services reached with a
   * read that came back None, but for the `optional` reads (a disk, a queue).
   */
  readonly all: <R extends Reads>(
    reads: R,
    options?: { readonly optional?: ReadonlyArray<keyof R> }
  ) => Effect.Effect<{ readonly values: Values<R>; readonly unavailable: ReadonlyArray<ServiceOf<R>> }, HomeOffline>
  /**
   * A call that must succeed: the body of its 2xx answer. Otherwise `refused`, with why in words:
   * Quai Home's (`Quai Home: timed out`), or the service's own when it gives some, with the body it
   * answered. A GET is never answered from what is kept, and leaves it as it is: it changes nothing.
   */
  readonly write: <E>(
    call: CallRequest,
    refused: (message: string, body?: string) => E,
    options?: { readonly timeoutMs?: number }
  ) => Effect.Effect<string, HomeOffline | E>
  /** Forgets the answers kept of a service: it said something changed (a webhook), or Quai changed it without a write. */
  readonly forget: (service: InstanceId) => Effect.Effect<void>
  /** Where the reads stand now, for a pull's `ReadSince`. */
  readonly readSoFar: Effect.Effect<ReadMark>
  /**
   * How many writes to these services, or to any, the service didn't refuse so far: what Quai itself changed at
   * home, from whichever screen or Live Activity. The one signal a worked-out list is outdated by:
   * a list worked out at another count holds what was read before the change. What a service says
   * it changed by itself (a webhook) only forgets its answers: a list is as old as it allows.
   */
  readonly writtenSoFar: (services?: ReadonlyArray<Service>) => Effect.Effect<number>
}>()("quai/HomeReads") {
  static readonly layer = Layer.effect(
    HomeReads,
    Effect.gen(function*() {
      const link = yield* HomeLink
      const journal = yield* Journal
      /** The services whose last read failed. */
      const failing = new Set<InstanceId>()
      const observed = (
        service: InstanceId,
        failed: { readonly why: string; readonly path: string } | null
      ) =>
        Effect.gen(function*() {
          const changed = failed === null ? failing.delete(service) : !failing.has(service)
          if (!changed) return
          if (failed !== null) failing.add(service)
          const name = yield* nameOf(link, service)
          yield* journal.log(
            failed === null
              ? {
                level: "info",
                source: serviceOf(service),
                kind: "service.available",
                text: say("homeReads.answersAgain", { name })
              }
              : {
                level: "warn",
                source: serviceOf(service),
                kind: "service.unavailable",
                text: say("homeReads.didNotAnswer", { name, why: failed.why, path: failed.path })
              }
          )
        })

      const call = (
        request: CallRequest,
        options?: { readonly timeoutMs?: number }
      ): Effect.Effect<Outcome, HomeOffline> =>
        link.call(request, options).pipe(
          Effect.map((response): Outcome => ({ _tag: "Answered", ...response })),
          Effect.catchTag("HomeError", (error) =>
            error.reason === "offline"
              ? Effect.fail(toOffline(error))
              : Effect.succeed<Outcome>({ _tag: "Failed", message: error.message }))
        )

      const scope = yield* Effect.scope
      const gets = makeKeptGets<Deferred.Deferred<Outcome, HomeOffline>>()

      /**
       * A GET's outcome, from the call already on its way, or from its last answer while it is kept. The call runs on its own: a read given up (an iPhone that stopped
       * waiting) leaves it to the others. A 2xx answer is kept; anything else is forgotten.
       */
      const get = ({ body, keptMs, path, service }: Pick<Read<unknown>, "service" | "path" | "body" | "keptMs">) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const asked = readTarget({ path, body })
          const found = gets.find(service, asked, { now, since: yield* ReadSince })
          if (found !== undefined) return { outcome: yield* Deferred.await(found.answer), kept: found.kept }
          const answer = yield* Deferred.make<Outcome, HomeOffline>()
          const settle = gets.begin(service, asked, answer, { now, ...(keptMs === undefined ? {} : { keptMs }) })
          yield* Effect.forkIn(
            Effect.gen(function*() {
              const exit = yield* Effect.exit(call(readCall({ service, path, body })))
              const keep = Exit.isSuccess(exit) && exit.value._tag === "Answered" && isSuccess(exit.value.status)
              settle(yield* Clock.currentTimeMillis, keep)
              yield* Deferred.done(answer, exit)
            }),
            scope
          )
          return { outcome: yield* Deferred.await(answer), kept: false }
        })

      const home = linkedHome(link)
      const services = Effect.map(home, (linked) => linked.services)
      const webUrls = Effect.map(home, (linked) => linked.webUrls ?? {})

      const read = <A>(spec: Read<A>) =>
        Effect.gen(function*() {
          const { kept, outcome: answer } = yield* get(spec)
          const value = valueOf(spec, answer)
          if (Option.isSome(value)) {
            // An answer kept says nothing of the service now: it may have stopped answering since.
            if (!kept) yield* observed(spec.service, null)
          } else {
            const path = spec.path.split("?")[0]!
            const why = whyUnread(answer)
            yield* Effect.logWarning(`${spec.service} ${path}: ${inLanguage(why, "en")}`)
            if (countsAgainstService(answer) && spec.tolerated !== true) yield* observed(spec.service, { why, path })
          }
          return value
        })

      const all = <R extends Reads>(reads: R, options?: { readonly optional?: ReadonlyArray<keyof R> }) =>
        Effect.gen(function*() {
          const reached = yield* services
          const asked = Object.entries(reads).flatMap(([key, spec]) =>
            spec !== null && reached.includes(spec.service) ? [[key, spec] as const] : []
          )
          const results = yield* Effect.forEach(
            asked,
            ([key, spec]) => Effect.map(read(spec), (value) => [key, spec.service, value] as const),
            {
              concurrency: "unbounded"
            }
          )
          const unavailable: Array<ServiceOf<R>> = []
          for (const [key, service, value] of results) {
            if (
              Option.isNone(value) && options?.optional?.includes(key) !== true &&
              !unavailable.includes(service as ServiceOf<R>)
            ) {
              unavailable.push(service as ServiceOf<R>)
            }
          }
          const found = new Map(results.map(([key, , value]) => [key, value]))
          const values = Object.fromEntries(Object.keys(reads).map((key) => [key, found.get(key) ?? Option.none()]))
          return { values: values as Values<R>, unavailable }
        })

      /** How many writes to each service came back. */
      const writes = new Map<InstanceId, number>()

      /**
       * A write: what was kept before it, or read while it ran, may be what it changes. Counted as a
       * change unless the service refused it (it answered, and not 2xx): one that failed on its way
       * may have got there.
       */
      const forgetting = <E>(service: InstanceId, effect: Effect.Effect<Outcome, E>) =>
        Effect.suspend(() => {
          gets.forget()
          return Effect.onExit(effect, (exit) =>
            Effect.sync(() => {
              gets.forget()
              const refused = Exit.isSuccess(exit) && exit.value._tag === "Answered" && !isSuccess(exit.value.status)
              if (!refused) writes.set(service, (writes.get(service) ?? 0) + 1)
            }))
        })

      const write = <E>(
        request: CallRequest,
        refused: (message: string, body?: string) => E,
        options?: { readonly timeoutMs?: number }
      ) =>
        Effect.flatMap(
          request.method === "GET" ? call(request, options) : forgetting(request.service, call(request, options)),
          (answer): Effect.Effect<string, E> =>
            answer._tag === "Failed"
              ? Effect.fail(refused(`Quai Home: ${answer.message}`))
              : answer.status >= 200 && answer.status < 300
              ? Effect.succeed(answer.body)
              : Effect.fail(refused(serviceError(answer.status, answer.body), answer.body))
        )

      const forget = (service: InstanceId) => Effect.sync(() => gets.forget(service))

      const writtenSoFar = (services?: ReadonlyArray<Service>) =>
        Effect.sync(() => {
          let count = 0
          for (const [service, times] of writes) if (services?.includes(serviceOf(service)) !== false) count += times
          return count
        })

      const readSoFar = Effect.sync(() => gets.mark())

      return {
        home,
        services,
        webUrls,
        read,
        all,
        write,
        forget,
        readSoFar,
        writtenSoFar
      } satisfies HomeReads["Service"]
    })
  )
}
