import {
  type DeviceId,
  type HomeOffline,
  type LibraryService,
  type NewShare,
  type RetryIdentification,
  say,
  type Share,
  type Spotted as SpottedList,
  SpottedFailed,
  type TitleKind
} from "@quai/api"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { HttpApiError } from "effect/http-api"
import { Alerts } from "../alerts/Alerts.ts"
import type { CallRequest } from "../home/HomeLink.ts"
import { AnswersKeptFor, HomeReads } from "../home/HomeReads.ts"
import { Hub } from "../integrations/Hub.ts"
import { radarrMoviesRead } from "../integrations/radarr.ts"
import { sonarrSeriesRead } from "../integrations/sonarr.ts"
import {
  candidatesRead,
  createShareCall,
  deleteShareCall,
  type InLibrary,
  retryCall,
  shareOf,
  shareRead,
  spotarrService,
  SpotarrShare,
  spottedOf
} from "../integrations/spotarr.ts"
import { hasEnded, WatchedShares } from "./WatchedShares.ts"

/**
 * How long one of Spotarr's answers serves the app: an Identification is followed every few
 * seconds, and what it reads must be what Spotarr says now. The library's answers stay as long as
 * any screen's.
 */
export const spottedKeptMs = 2_000

type SpottedError = SpottedFailed | HttpApiError.NotFound | HomeOffline

const decodeShare = Schema.decodeUnknownOption(Schema.fromJsonString(SpotarrShare))

/** A refusal as Connect-RPC writes it: its code, then its words. */
const decodeRefusal = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ code: Schema.String })))

/** Spotarr's refusals that mean "no such Share", by their Connect-RPC code. */
const saysNotFound = (body: string | undefined) =>
  body !== undefined && Option.exists(decodeRefusal(body), (refusal) => refusal.code === "not_found")

/**
 * How the list shows each Share: still identifying, or ended (it has a title, or it is listed
 * without one as ended). Spotarr gives a Share its Candidates only as its Identification ends.
 */
const shownShares = (spotted: SpottedList) => {
  const ended = spotted.shares.filter(hasEnded)
  return {
    identifying: new Set(spotted.shares.filter((share) => !hasEnded(share)).map((share) => share.id)),
    ended: new Set([...spotted.items.map((item) => item.shareId), ...ended.map((share) => share.id)])
  }
}

/**
 * Spotted (GLOSSARY): what Spotarr found behind the links the home shared. Read when the app asks;
 * on Quai Home's own only for a Share sent through Quai, while its Identification runs
 * (`WatchedShares`). Whether a title is in the library is Quai's to say, from Radarr and Sonarr.
 * Quai never asks Spotarr to add one.
 */
export class Spotted extends Context.Service<Spotted, {
  readonly list: (reader: DeviceId) => Effect.Effect<SpottedList, HomeOffline>
  /** A Share, for the iPhone that reads it: the one that shared it follows its Identification this way. */
  readonly share: (id: string, reader: DeviceId) => Effect.Effect<Share, SpottedError>
  /** Sends a link: the Share as Spotarr made it, its Identification queued, and watched for the iPhone that sent it. */
  readonly send: (
    share: NewShare,
    by: { readonly id: DeviceId; readonly name: string }
  ) => Effect.Effect<Share, SpottedError>
  readonly retry: (id: string, retry: RetryIdentification) => Effect.Effect<Share, SpottedError>
  readonly remove: (id: string) => Effect.Effect<void, SpottedError>
}>()("quai/Spotted") {
  static readonly layer = Layer.effect(
    Spotted,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const alerts = yield* Alerts
      const watched = yield* WatchedShares
      const hub = yield* Hub

      const reaches = Effect.map(reads.services, (services) => services.includes(spotarrService))
      /** A home without Spotarr has no Share: Not found. */
      const reached = Effect.flatMap(
        reaches,
        (has) => has ? Effect.void : Effect.fail(new HttpApiError.NotFound())
      )
      const fresh = <A, E>(effect: Effect.Effect<A, E>) => Effect.provideService(effect, AnswersKeptFor, spottedKeptMs)

      /**
       * What the library holds, by kind and TMDB id. A series Sonarr links to no TMDB id isn't
       * found; nor is anything while Radarr or Sonarr doesn't answer: it then reads as not in library, and
       * `unavailable` names the one that was silent.
       */
      const inLibrary: Effect.Effect<{ held: InLibrary; unavailable: ReadonlyArray<LibraryService> }, HomeOffline> =
        Effect
          .map(
            reads.all({ movies: radarrMoviesRead, series: sonarrSeriesRead }),
            ({ values, unavailable }) => {
              const held = new Set<string>()
              for (const movie of Option.getOrElse(values.movies, () => [])) held.add(`movie:${movie.tmdbId}`)
              for (const series of Option.getOrElse(values.series, () => [])) {
                if (series.tmdbId !== undefined && series.tmdbId > 0) held.add(`series:${series.tmdbId}`)
              }
              return { held: (kind: TitleKind, tmdbId: number) => held.has(`${kind}:${tmdbId}`), unavailable }
            }
          )

      /** Since when Spotarr hasn't answered, while its Service down alert says so. */
      const silentSince = Effect.map(alerts.conditions, (going) => {
        const down = going.find((alert) => alert.kind === "serviceDown" && alert.source === spotarrService)
        return down === undefined ? {} : { unavailableSince: Math.floor(down.since / 1000) }
      })

      const list = Effect.gen(function*(): Effect.fn.Return<SpottedList, HomeOffline> {
        if (!(yield* reaches)) return { items: [], shares: [], status: "notConfigured", unavailable: [] }
        const [answer, library] = yield* Effect.all([fresh(reads.read(candidatesRead)), inLibrary], {
          concurrency: "unbounded"
        })
        if (Option.isNone(answer)) {
          return { items: [], shares: [], status: "unavailable", unavailable: [], ...(yield* silentSince) }
        }
        return { ...spottedOf(answer.value, library.held), status: "ok", unavailable: library.unavailable }
      })

      /** A call that changes a Share, and the Share Spotarr answers with. */
      const changed = (call: CallRequest) =>
        Effect.andThen(
          reached,
          reads.write(
            call,
            (message, answered): SpottedFailed | HttpApiError.NotFound =>
              saysNotFound(answered) ? new HttpApiError.NotFound() : new SpottedFailed({ message })
          )
        )

      const shareIn = (body: string) =>
        Effect.gen(function*() {
          const decoded = decodeShare(body)
          if (Option.isNone(decoded)) {
            return yield* Effect.fail(
              new SpottedFailed({
                message: say({
                  en: "Spotarr answered what Quai can't read",
                  fr: "Spotarr a répondu quelque chose que Quai ne sait pas lire"
                })
              })
            )
          }
          const hasTitlesToPlace = (decoded.value.share.candidates ?? []).length > 0
          if (!hasTitlesToPlace) return shareOf(decoded.value, () => false)
          return shareOf(decoded.value, (yield* inLibrary).held)
        })

      return {
        // The iPhone that reads the list sees how its own Shares stand: told to what watches them.
        list: (reader) =>
          Effect.tap(list, (spotted) =>
            spotted.status === "ok"
              ? watched.listReadBy(reader, shownShares(spotted))
              : Effect.void),

        share: (id, reader) =>
          Effect.gen(function*() {
            yield* reached
            const answer = yield* fresh(reads.read(shareRead(id)))
            if (Option.isNone(answer)) {
              return yield* Effect.fail(
                new SpottedFailed({
                  message: say({ en: "Spotarr didn't answer", fr: "Spotarr n'a pas répondu" })
                })
              )
            }
            if (answer.value === "unknown") return yield* Effect.fail(new HttpApiError.NotFound())
            const share = shareOf(answer.value, (yield* inLibrary).held)
            yield* watched.readBy(reader, share)
            return share
          }),

        send: (share, by) =>
          Effect.gen(function*() {
            const sent = yield* Effect.flatMap(changed(createShareCall(share.url.trim())), shareIn)
            yield* watched.sent(sent, by)
            // Quai Home reads it from now, not from the next heartbeat.
            yield* hub.sync
            return sent
          }),

        retry: (id, retry) => Effect.flatMap(changed(retryCall(id, retry)), shareIn),

        remove: (id) => Effect.andThen(changed(deleteShareCall(id)), watched.deleted(id))
      }
    })
  )
}
