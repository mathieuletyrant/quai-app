import { type JournalNote, say } from "@quai/api"
import { Effect, Option } from "effect"
import { plannedFixId } from "../fixes/PlannedDeletion.ts"
import { type CopiesLeft, goneItem, outcomeMetadata, outcomeText } from "../gone/Gone.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { withMetadata } from "../journal/describe.ts"
import { Journal } from "../journal/Journal.ts"
import { FinishedTorrents } from "../storage/FinishedTorrents.ts"
import { ShownSpaceBack } from "../upcoming/ShownSpaceBack.ts"
import { type CarriedOut, reachOf, spaceBackOfCarriedOut } from "../upcoming/Upcoming.ts"
import { eventFeed, type FeedEvent } from "./EventFeed.ts"
import { type Integration, readSnapshot, type WatchContext, watchOf } from "./Integration.ts"
import {
  type Candidate,
  candidatesRead,
  carriedOut,
  type FileEvent,
  fileEventsRead,
  type FileEventType,
  fileEventTypes
} from "./reclaimerr.ts"

/**
 * How often Quai Home reads Reclaimerr's candidates while it reaches Reclaimerr: their last size and
 * name are kept, for what is gone (the event feed has neither).
 */
export const deletionsEverySeconds = 60

export const deletionsWatchId = "reclaimerr:candidates"

/** The feed's watch of one type of file event. */
export const fileEventsWatchId = (type: FileEventType) => `reclaimerr:${type}`

/** How often Quai Home reads Reclaimerr's event feed while an iPhone wants what it carried out. */
export const fileEventsEverySeconds = 60

/** "Deleted by Reclaimerr · 24 GB back", "Deleted by Reclaimerr · 2 torrents still seed its files", "Moved by Reclaimerr". */
export const carriedOutDetail = (event: FileEvent, spaceBack: number | undefined, left?: CopiesLeft) => {
  const outcome = outcomeText(spaceBack, left)
  return event.type === "candidate.moved"
    ? say({ en: `Moved by Reclaimerr${outcome}`, fr: `Déplacé par Reclaimerr${outcome}` })
    : say({ en: `Deleted by Reclaimerr${outcome}`, fr: `Supprimé par Reclaimerr${outcome}` })
}

/** The journal's line: "Reclaimerr deleted Vampire Diaries S07 · 24 GB back". */
export const carriedOutNote = (
  title: string,
  event: FileEvent,
  spaceBack: number | undefined,
  left?: CopiesLeft
): JournalNote => {
  const moved = event.type === "candidate.moved"
  const outcome = outcomeText(spaceBack, left)
  return {
    level: "info",
    source: "reclaimerr",
    kind: moved ? "reclaimerr.moved" : "reclaimerr.deleted",
    text: moved
      ? say({ en: `Reclaimerr moved ${title}${outcome}`, fr: `Reclaimerr a déplacé ${title}${outcome}` })
      : say({ en: `Reclaimerr deleted ${title}${outcome}`, fr: `Reclaimerr a supprimé ${title}${outcome}` }),
    headline: title,
    subline: moved ? say({ en: "Moved", fr: "Déplacé" }) : say({ en: "Deleted", fr: "Supprimé" }),
    ...withMetadata(outcomeMetadata(spaceBack, left)),
    title
  }
}

/**
 * The torrents that hold a deleted title's files still, said only when nothing came back: those
 * placed now, else those Upcoming last said hold them that are in their client now (a movie
 * version deleted can't be told from Radarr anymore). Undefined when none surely does.
 */
export const torrentsLeft = (
  read: Pick<CarriedOut, "heldBy" | "seeding"> | undefined,
  heldBefore: ReadonlyArray<string>
): CopiesLeft | undefined => {
  if (read === undefined) return undefined
  const seeding = read.seeding
  const torrents = read.heldBy.length > 0
    ? read.heldBy.length
    : seeding === undefined
    ? 0
    : heldBefore.filter((hash) => seeding.has(hash)).length
  return torrents > 0 ? { torrents } : undefined
}

/**
 * One event per candidate, across reads: Reclaimerr tells each version of a movie it deletes apart,
 * and they may come in different reads. `taken` keeps the candidates already gone, the oldest
 * forgotten past `knownAtMost`.
 */
export const oncePerCandidate = (events: ReadonlyArray<FileEvent & FeedEvent>, taken: Set<number>) => {
  const once = events.filter((event) => {
    const id = event.payload.candidate_id ?? undefined
    if (id === undefined) return true
    if (taken.has(id)) return false
    taken.add(id)
    return true
  })
  if (taken.size > knownAtMost) { for (const id of [...taken].slice(0, taken.size - knownAtMost)) taken.delete(id) }
  return once
}

/** How many candidates are remembered for their size and name, more than Reclaimerr lists. */
const knownAtMost = 1000

/**
 * What Reclaimerr carried out, once gone: its candidates every minute while Quai Home reaches it
 * (their last size and name are kept, the event feed has neither), and its event feed. A deletion it
 * plans is a fix (the To fix list, notified by `FixNotices`), no longer an alert.
 */
export const reclaimerrGone = Effect.gen(function*() {
  const reads = yield* HomeReads
  const journal = yield* Journal
  const shown = yield* ShownSpaceBack
  const finishedTorrents = yield* FinishedTorrents
  const feed = eventFeed(journal, { source: "reclaimerr", kinds: ["reclaimerr.deleted", "reclaimerr.moved"] })
  const known = new Map<number, Candidate>()
  const carriedOutIds = new Set<number>()
  const remember = (candidates: ReadonlyArray<Candidate>) => {
    for (const candidate of candidates) {
      known.delete(candidate.id)
      known.set(candidate.id, candidate)
    }
    if (known.size > knownAtMost) {
      for (const id of [...known.keys()].slice(0, known.size - knownAtMost)) known.delete(id)
    }
  }

  /** What one file event says is gone, logged; the space back read now, nothing when it can't be. */
  const carriedOutGone = (event: FileEvent & FeedEvent, context: WatchContext) =>
    Effect.gen(function*() {
      const candidateId = event.payload.candidate_id ?? undefined
      const planned = carriedOut(event, candidateId === undefined ? undefined : known.get(candidateId), context.now)
      const read = yield* spaceBackOfCarriedOut(
        { reads, finishedTorrents },
        reachOf({ services: context.services }),
        planned,
        context.now
      ).pipe(
        Effect.orElseSucceed(() => undefined)
      )
      // Read now when the stack says it, else as Upcoming last worked it out: a service busy with the
      // deletion may not answer right then, and the space it was sure of still comes back.
      const bytes = read?.bytes
      const spaceBack = bytes !== undefined && bytes > 0 ? bytes : yield* shown.of(plannedFixId(planned))
      const left = (spaceBack ?? 0) > 0 || event.type === "candidate.moved"
        ? undefined
        : torrentsLeft(read, yield* shown.heldBy(plannedFixId(planned)))
      const title = planned.title
      yield* journal.log(carriedOutNote(title, event, spaceBack, left))
      return goneItem({
        kind: "plannedDeletion",
        source: "reclaimerr",
        at: event.at,
        title,
        detail: carriedOutDetail(event, spaceBack, left),
        ...(spaceBack === undefined || spaceBack <= 0 ? {} : { spaceBack }),
        ...(left === undefined ? {} : { copiesLeft: left }),
        holds: planned.media === "movie" ? "movies" : "shows",
        ...(event.type === "candidate.moved" ? { moved: true } : {})
      })
    })

  /** Its deletions are disk marks (and Gone for the iPhones that want it): read while Quai Home reaches it. */
  const wantsGone = (context: WatchContext) => context.services.includes("reclaimerr")

  const integration: Integration = {
    service: "quai",
    goneWatcher: {
      watches: (context) =>
        wantsGone(context)
          ? [
            watchOf(deletionsWatchId, candidatesRead, deletionsEverySeconds),
            ...fileEventTypes.map((type) =>
              watchOf(fileEventsWatchId(type), fileEventsRead(type, context.now), fileEventsEverySeconds)
            )
          ]
          : [],
      read: (snapshot, context) =>
        Effect.gen(function*() {
          if (snapshot.watch.id === deletionsWatchId) {
            const candidates = yield* readSnapshot(candidatesRead, snapshot)
            if (Option.isSome(candidates)) remember(candidates.value.items)
            return []
          }
          const type = fileEventTypes.find((candidate) => fileEventsWatchId(candidate) === snapshot.watch.id)
          if (type === undefined) return []
          const page = yield* readSnapshot(fileEventsRead(type, context.now), snapshot)
          if (Option.isNone(page)) return []
          const dated = page.value.items.map((event) => ({ ...event, at: Date.parse(event.occurred_at) }))
          const fresh = oncePerCandidate(yield* feed.fresh(dated), carriedOutIds)
          return yield* Effect.forEach(fresh, (event) => carriedOutGone(event, context))
        })
    },
    actions: {}
  }
  return integration
})
