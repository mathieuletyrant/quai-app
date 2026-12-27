import { Context, Effect, Layer } from "effect"

/** What something done in Quai has just changed at home (GLOSSARY: home change). */
export type HomeChange =
  /** In Radarr or Sonarr, from Search. */
  | "titleAdded"
  /** Out of Radarr or Sonarr, or only its files. */
  | "titleDeleted"
  /** A release grabbed from an interactive search. */
  | "releaseGrabbed"
  /** A tracker's indexer disabled or enabled in Prowlarr. */
  | "trackerSwitched"
  /** A request approved or declined in Seerr. */
  | "requestDecided"

/** How a worked-out list follows home changes. */
export type Following =
  /** The app reads the list right after: worked out again before the action answers (`WorkedOutList.changing`). */
  | { readonly waited: <A, E, R>(action: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> }
  /** Outdated once the action succeeded, before it answers: worked out again for its next reader (`WorkedOutList.outdate`). */
  | { readonly outdated: Effect.Effect<void> }

/**
 * Which worked-out lists a home change has worked out again: each list says the changes it follows,
 * so an action only says what it changes, from whichever screen or Live Activity it comes.
 */
export class HomeChanges extends Context.Service<HomeChanges, {
  /** A list follows these changes, from when it is built. */
  readonly follow: (changes: ReadonlyArray<HomeChange>, following: Following) => Effect.Effect<void>
  /** An action that makes this change: the lists that follow it are worked out again. */
  readonly changing: <A, E, R>(change: HomeChange, action: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}>()("quai/HomeChanges") {
  static readonly layer = Layer.sync(HomeChanges, () => {
    const followers: Array<{ readonly changes: ReadonlyArray<HomeChange>; readonly following: Following }> = []
    return {
      follow: (changes, following) => Effect.sync(() => void followers.push({ changes, following })),
      changing: <A, E, R>(change: HomeChange, action: Effect.Effect<A, E, R>) =>
        Effect.suspend(() => {
          const following = followers.flatMap((follower) =>
            follower.changes.includes(change) ? [follower.following] : []
          )
          const waited = following.reduce(
            (changed, list) => "waited" in list ? list.waited(changed) : changed,
            action
          )
          const outdated = following.flatMap((list) => "outdated" in list ? [list.outdated] : [])
          return Effect.tap(waited, () => Effect.all(outdated, { discard: true }))
        })
    }
  })
}
