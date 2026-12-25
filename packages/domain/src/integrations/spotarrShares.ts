import { Effect, Option } from "effect"
import { WatchedShares } from "../spotted/WatchedShares.ts"
import { type Integration, readSnapshot, watchOf } from "./Integration.ts"
import { shareOf, shareRead, spotarrService } from "./spotarr.ts"

/** How often Quai Home reads a Share while its Identification runs: it takes 10 to 60 seconds. */
export const shareEverySeconds = 3

const prefix = "spotarr:share:"

/** The watch of one Share. */
export const shareWatchId = (id: string) => `${prefix}${id}`

/**
 * Spotarr doesn't say when an Identification ends: Quai Home reads each Share sent through Quai
 * while its Identification runs (`WatchedShares`), and at no other time. A Share sent another way
 * (Spotarr's Shortcut, its site) isn't watched.
 */
export const spotarrShares = Effect.gen(function*() {
  const watched = yield* WatchedShares

  const integration: Integration = {
    service: spotarrService,
    watcher: {
      watches: () =>
        watched.now().map((share) => watchOf(shareWatchId(share.id), shareRead(share.id), shareEverySeconds)),
      read: (snapshot) =>
        Effect.gen(function*() {
          const id = snapshot.watch.id.slice(prefix.length)
          // Spotarr has no such Share anymore: deleted while its Identification ran.
          if (snapshot.status === 404) return yield* Effect.as(watched.answered(id, "unknown"), [])
          const answer = yield* readSnapshot(shareRead(id), snapshot)
          if (Option.isNone(answer) || answer.value === "unknown") return []
          // Whether the library holds its titles isn't read: the notification only names them.
          yield* watched.answered(id, shareOf(answer.value, () => false))
          return []
        }),
      // Spotarr not answering changes nothing: the watch goes on until it answers, or lasted too long.
      tick: () => Effect.as(watched.tick, [])
    },
    actions: {}
  }
  return integration
})
