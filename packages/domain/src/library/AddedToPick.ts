import { Clock, Context, Effect, Layer } from "effect"

/** How long a movie added with nothing searched waits for Radarr's webhook: it comes at once, or never. */
export const toPickKeptMs = 60_000

/**
 * The movies just added with nothing searched (GLOSSARY: Add; an interactive search, or none), by TMDB id.
 * Radarr tells of each (its `MovieAdded` webhook, sent before it answers the add), and that starts a
 * Download in "Searching": not for these, nothing searches them until a release is grabbed (picked, or
 * Radarr's own find later), and that grab starts the Download. In memory: a Quai that restarts in between
 * starts one Download too many, no more.
 */
export class AddedToPick extends Context.Service<AddedToPick, {
  /** Before Radarr is asked to add it. */
  readonly mark: (tmdbId: number) => Effect.Effect<void>
  /** Whether Radarr's webhook is about one of them; once: a movie deleted and added again is another add. */
  readonly take: (tmdbId: number) => Effect.Effect<boolean>
}>()("quai/AddedToPick") {
  static readonly layer = Layer.sync(AddedToPick, () => {
    const marked = new Map<number, number>()
    return {
      mark: (tmdbId) => Effect.map(Clock.currentTimeMillis, (now) => void marked.set(tmdbId, now)),
      take: (tmdbId) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const at = marked.get(tmdbId)
          marked.delete(tmdbId)
          return at !== undefined && now - at < toPickKeptMs
        })
    }
  })
}
