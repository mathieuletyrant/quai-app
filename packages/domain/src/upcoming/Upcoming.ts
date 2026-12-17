import {
  DownloadClientService,
  HomeOffline,
  HomeProtocol,
  type Upcoming as UpcomingList,
  upcomingReleaseDays,
  type UpcomingService,
  type UpcomingUnavailableSince
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schedule } from "effect"
import { Fixes, ReaderSeesToFix } from "../fixes/Fixes.ts"
import type { WorkedOut } from "../fixes/WorkedOut.ts"
import { dayOf } from "../home/Day.ts"
import { HomeLink, type LinkedHome, offlineMessage } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { HomeTime } from "../home/HomeTime.ts"
import { workedOutList } from "../home/WorkedOutList.ts"
import { epochSeconds, libraryImportsRead, mediaManagementRead } from "../integrations/arr.ts"
import {
  downloadCleanerJobRead,
  downloadCleanerRead,
  type SeedCleanup,
  seedCleanups,
  unlinkedCategory
} from "../integrations/cleanuparr.ts"
import type { DownloadClient, FinishedTorrent } from "../integrations/downloadClient.ts"
import { downloadClientsOf } from "../integrations/downloadClients.ts"
import { radarrGrabsRead, radarrMoviesRead } from "../integrations/radarr.ts"
import type { PlannedCandidate } from "../integrations/reclaimerr.ts"
import { sonarrGrabsRead, sonarrSeriesRead } from "../integrations/sonarr.ts"
import { type DayReads, rangeReads, rangeReleases } from "../releases/ReleaseDays.ts"
import { copies, onlyTorrents } from "../storage/Copies.ts"
import { readFinished } from "../storage/FinishedTorrents.ts"
import { SeededFiles } from "../storage/SeededFiles.ts"
import { byDate, plannedDeletionItems, releaseItems, seedItems, stuckRemovalItems } from "./Rows.ts"
import { ShownSpaceBack } from "./ShownSpaceBack.ts"
import { type SharedFiles, type SpaceBack, spaceBack } from "./SpaceBack.ts"
import { spaceInputs } from "./SpaceInputs.ts"

/** A torrent older than this is never looked up in the *arr history. */
export const maxGrabLookbackMs = 400 * 24 * 3600_000

/** How far back the grabs and the imports are read: a day before the oldest torrent (epoch seconds added), at most `maxGrabLookbackMs`. */
export const grabsSince = (addedOn: ReadonlyArray<number>, now: number) =>
  Math.max(Math.min(now, ...addedOn.map((seconds) => seconds * 1000)) - 24 * 3600_000, now - maxGrabLookbackMs)

/** A read's value as space back takes it: `null` when its service isn't reached, `undefined` when it didn't answer. */
const known = <A>(reached: boolean, value: Option.Option<A>): A | null | undefined =>
  reached ? Option.getOrUndefined(value) : null

const nothingBack: SpaceBack = {
  deletions: new Map<number, number>(),
  torrents: new Map<string, number>(),
  held: new Map<number, ReadonlyArray<string>>(),
  disproved: new Set<string>()
}

/** The services Upcoming reads. */
export interface Reach {
  readonly has: (service: HomeProtocol.HomeService) => boolean
  /** The home's download clients: those Quai Home reaches. */
  readonly clients: ReadonlyArray<DownloadClient>
  /** Seed cleanups can be planned: Cleanuparr and a download client are reached. */
  readonly cleaning: boolean
}

export const reachOf = (home: Pick<LinkedHome, "services">): Reach => {
  const has = (service: HomeProtocol.HomeService) => home.services.includes(service)
  const clients = downloadClientsOf(home.services)
  return { has, clients, cleaning: has("cleanuparr") && clients.length > 0 }
}

/** A download client's finished torrents, when it answered. */
export interface FinishedOf {
  readonly client: DownloadClientService
  readonly torrents: Option.Option<ReadonlyArray<FinishedTorrent>>
}

/** Each download client reached, asked its finished torrents: by its service, as a working out keeps them. */
const finishedOf = (reads: HomeReads["Service"], reach: Reach) =>
  Effect.map(
    readFinished(reads, reach.clients),
    (finished) => finished.map(({ client, torrents }): FinishedOf => ({ client: client.service, torrents }))
  )

/** Every client's finished torrents as one list; none while one of them didn't answer: Quai can't be sure. */
export const allFinished = (finished: ReadonlyArray<FinishedOf>): Option.Option<ReadonlyArray<FinishedTorrent>> =>
  Option.map(Option.all(finished.map((of) => of.torrents)), (lists) => lists.flat())

/**
 * The reads Upcoming always makes, at once: the calendars, and what the download cleaner plans.
 * Reclaimerr's planned deletions and Cleanuparr's stuck removals are the To fix list's (`ToFix`).
 */
const readStack = (reads: HomeReads["Service"], reach: Reach, calendar: DayReads) => {
  const none = Effect.succeed(Option.none<never>())
  return Effect.all({
    calendars: reads.all({ episodes: calendar.episodes, movies: calendar.movies }),
    cleaner: reach.cleaning ? reads.read(downloadCleanerRead) : none,
    job: reach.cleaning ? reads.read(downloadCleanerJobRead) : none,
    finished: finishedOf(reads, reach)
  }, { concurrency: "unbounded" })
}

export type StackReads = Effect.Success<ReturnType<typeof readStack>>

/**
 * What Upcoming takes of the To fix list's last working out: its planned deletions and stuck
 * removals (whatever the home watches or the user hid: they happen all the same), Reclaimerr's
 * plans, and the services that didn't answer it, since when.
 */
export type ToFix = Pick<WorkedOut, "detected" | "planned" | "unavailable" | "since">

/** The library, its grabs and imports since `since` and its hardlink settings: what space back is decided on. */
const readLibrary = (reads: HomeReads["Service"], reach: Reach, since: number) =>
  reads.all({
    movies: reach.has("radarr") ? radarrMoviesRead : null,
    series: reach.has("sonarr") ? sonarrSeriesRead : null,
    radarrGrabs: reach.has("radarr") ? radarrGrabsRead(since) : null,
    sonarrGrabs: reach.has("sonarr") ? sonarrGrabsRead(since) : null,
    radarrImports: reach.has("radarr") ? libraryImportsRead("radarr", since) : null,
    sonarrImports: reach.has("sonarr") ? libraryImportsRead("sonarr", since) : null,
    radarrSettings: reach.has("radarr") ? mediaManagementRead("radarr") : null,
    sonarrSettings: reach.has("sonarr") ? mediaManagementRead("sonarr") : null
  }, {
    optional: [
      "movies",
      "series",
      "radarrGrabs",
      "sonarrGrabs",
      "radarrImports",
      "sonarrImports",
      "radarrSettings",
      "sonarrSettings"
    ]
  }).pipe(
    Effect.map(({ values }) => values)
  )

export type LibraryReads = Effect.Success<ReturnType<typeof readLibrary>>

/**
 * The torrents sharing files, as Quai Home's disk shows them now (GLOSSARY: copies). Undefined when
 * a client didn't answer or the disk couldn't be asked: the torrents are placed by their size then.
 * Without the downloads mounted no file is seen, and every torrent is placed that way.
 */
export const readCopies = (
  seeded: SeededFiles["Service"],
  reach: Reach,
  finished: ReadonlyArray<FinishedOf>
): Effect.Effect<ReadonlyArray<SharedFiles> | undefined> =>
  Effect.gen(function*() {
    if (Option.isNone(allFinished(finished))) return undefined
    const by = finished.flatMap(({ client, torrents }) => {
      const reached = reach.clients.find((candidate) => candidate.service === client)
      return reached === undefined ? [] : [{ client: reached, torrents: Option.getOrElse(torrents, () => []) }]
    })
    const files = yield* Effect.option(seeded.onDisk(by))
    if (Option.isNone(files)) return undefined
    return copies({ torrents: by.flatMap((of) => of.torrents), files: files.value }).map((set) => ({
      hashes: set.torrents.map((torrent) => torrent.hash.toLowerCase()),
      elsewhere: !onlyTorrents(set)
    }))
  })

/** What frees space: Reclaimerr's planned deletions and the download cleaner's seed cleanups. */
export interface Plans {
  readonly planned: ReadonlyArray<PlannedCandidate>
  readonly cleanups: ReadonlyArray<SeedCleanup>
}

/** Epoch milliseconds of the download cleaner's next run, when scheduled. */
const nextRunOf = (job: StackReads["job"]): number | undefined => {
  const seconds = Option.getOrUndefined(
    Option.flatMap(job, (scheduled) => Option.fromNullishOr(epochSeconds(scheduled.nextRunTime ?? undefined)))
  )
  return seconds === undefined ? undefined : seconds * 1000
}

/** What the download cleaner plans for each client's finished torrents, by the rules it has for that client. */
const cleanupsOf = (stack: Pick<StackReads, "cleaner" | "finished" | "job">, now: number) => {
  const { cleaner, finished } = stack
  if (Option.isNone(cleaner)) return []
  return finished.flatMap(({ client, torrents }) =>
    Option.isNone(torrents) ? [] : seedCleanups({
      client,
      settings: cleaner.value,
      torrents: torrents.value,
      nextRunAt: nextRunOf(stack.job),
      now
    })
  )
}

/** What frees space: the To fix list's planned deletions, and each client's seed cleanups. */
export const plansOf = (toFix: Pick<ToFix, "planned">, stack: StackReads, now: number): Plans => ({
  planned: toFix.planned,
  cleanups: cleanupsOf(stack, now)
})

/** Space back is only decided when something plans to free space: the library is read for it. */
const freesSpace = (plans: Plans) => plans.planned.length > 0 || plans.cleanups.length > 0

/** When each finished torrent was added, epoch seconds. */
const addedOnOf = (finished: StackReads["finished"]) =>
  finished.flatMap(({ torrents }) =>
    Option.match(torrents, { onNone: () => [], onSome: (list) => list.flatMap((torrent) => torrent.added_on ?? []) })
  )

/** Everything Upcoming read, as it is put together. */
export interface Gathered {
  readonly reach: Reach
  readonly zone: string
  readonly today: string
  readonly now: number
  readonly stack: StackReads
  /** Upcoming's own services that didn't answer its last working out: what `stack` holds of them is older. */
  readonly silent: ReadonlyArray<OwnService>
  readonly toFix: ToFix
  readonly plans: Plans
  /** Undefined when nothing frees space, so it wasn't read. */
  readonly library: LibraryReads | undefined
  /** The torrents sharing files, as the disk showed them; undefined when it wasn't read. */
  readonly copies?: ReadonlyArray<SharedFiles> | undefined
}

const hardlinksOf = (library: LibraryReads) => ({
  movie: Option.getOrUndefined(Option.map(library.radarrSettings, (settings) => settings.copyUsingHardlinks)),
  series: Option.getOrUndefined(Option.map(library.sonarrSettings, (settings) => settings.copyUsingHardlinks))
})

/** What space back is decided on: the plans, the torrents and the download cleaner's settings, the library. */
interface SpaceSources {
  readonly reach: Reach
  readonly now: number
  readonly plans: Plans
  readonly stack: Pick<StackReads, "finished" | "cleaner">
  readonly library: LibraryReads | undefined
  readonly copies?: ReadonlyArray<SharedFiles> | undefined
}

/** The space each planned deletion and seed cleanup gives back. */
export const spaceFreed = ({ copies: shared, library, now, plans, reach, stack }: SpaceSources): SpaceBack => {
  if (library === undefined) return nothingBack
  return spaceBack(spaceInputs({
    now,
    planned: plans.planned,
    movies: known(reach.has("radarr"), library.movies),
    series: known(reach.has("sonarr"), library.series),
    grabs: {
      radarr: known(reach.has("radarr"), library.radarrGrabs),
      sonarr: known(reach.has("sonarr"), library.sonarrGrabs)
    },
    imports: {
      radarr: known(reach.has("radarr"), library.radarrImports),
      sonarr: known(reach.has("sonarr"), library.sonarrImports)
    },
    hardlinks: hardlinksOf(library),
    torrents: known(reach.clients.length > 0, allFinished(stack.finished)),
    cleanups: plans.cleanups,
    copies: shared,
    // One category for the home: the first client's that has one (Cleanuparr names it the same on each).
    unlinkedCategory: Option.getOrUndefined(
      Option.map(
        stack.cleaner,
        (settings) =>
          reach.clients.map((client) => unlinkedCategory(settings, client.service)).find((category) =>
            category !== undefined
          )
      )
    )
  }))
}

/** The services reached that didn't answer, in the order the app shows them. */
export const unavailableOf = (
  { reach, silent, toFix }: Pick<Gathered, "reach" | "silent" | "toFix">
): Array<UpcomingService> => {
  const down: ReadonlyArray<readonly [UpcomingService, boolean]> = [
    ["radarr", silent.includes("radarr")],
    ["sonarr", silent.includes("sonarr")],
    ["reclaimerr", reach.has("reclaimerr") && toFix.unavailable.includes("reclaimerr")],
    [
      "cleanuparr",
      silent.includes("cleanuparr") || (reach.has("cleanuparr") && toFix.unavailable.includes("cleanuparr"))
    ],
    ...DownloadClientService.literals.map((service) => [service, silent.includes(service)] as const)
  ]
  return down.flatMap(([service, isDown]) => isDown ? [service] : [])
}

/** Upcoming's rows, by date, from what was read and the space back worked out from it. Pure. */
export const upcomingOf = (gathered: Gathered, frees: SpaceBack = spaceFreed(gathered)): UpcomingList => {
  const { now, plans, stack, toFix, today, zone } = gathered
  const releases = rangeReleases(today, upcomingReleaseDays, zone, {
    episodes: Option.getOrUndefined(stack.calendars.values.episodes),
    movies: Option.getOrUndefined(stack.calendars.values.movies)
  })
  return {
    timeZone: zone,
    items: [
      ...releaseItems(releases, zone),
      ...plannedDeletionItems(toFix.detected, now, frees.deletions),
      ...stuckRemovalItems(toFix.detected, now),
      ...seedItems(plans.cleanups, zone, frees.torrents)
    ].sort(byDate),
    unavailable: unavailableOf(gathered),
    homeOutdated: false
  }
}

/**
 * The space a deletion Reclaimerr has just carried out gave back (Gone), read now: as Upcoming would
 * have said it, with the deletion due now; and, when none surely did, the torrents surely holding
 * its files still. `bytes` undefined when not sure: a torrent still seeds the files, the title isn't
 * found anymore, its size was never read. The torrents are placed by their imports, not by the disk:
 * it no longer shows the copy just deleted.
 */
export interface CarriedOut {
  /** The space surely back; undefined when not sure. */
  readonly bytes: number | undefined
  /** The torrents (lowercase hashes) that surely hold its files still, as placed now. */
  readonly heldBy: ReadonlyArray<string>
  /** Every finished torrent in its client now; undefined when a client didn't answer. */
  readonly seeding: ReadonlySet<string> | undefined
}

export const spaceBackOfCarriedOut = (
  reads: HomeReads["Service"],
  reach: Reach,
  planned: PlannedCandidate,
  now: number
): Effect.Effect<CarriedOut, HomeOffline> =>
  Effect.gen(function*() {
    const none = Effect.succeed(Option.none<never>())
    const stack = yield* Effect.all({
      cleaner: reach.cleaning ? reads.read(downloadCleanerRead) : none,
      job: reach.cleaning ? reads.read(downloadCleanerJobRead) : none,
      finished: finishedOf(reads, reach)
    }, { concurrency: "unbounded" })
    const library = yield* readLibrary(reads, reach, grabsSince(addedOnOf(stack.finished), now))
    const plans = { planned: [planned], cleanups: cleanupsOf(stack, now) }
    const frees = spaceFreed({ reach, now, plans, stack, library })
    return {
      bytes: frees.deletions.get(planned.candidate.id),
      heldBy: frees.held.get(planned.candidate.id) ?? [],
      seeding: Option.getOrUndefined(
        Option.map(allFinished(stack.finished), (torrents) =>
          new Set(torrents.map((torrent) => torrent.hash.toLowerCase())))
      )
    }
  })

/** The services Upcoming reads of its own, beside the To fix list. */
export type OwnService = "radarr" | "sonarr" | "cleanuparr" | DownloadClientService
const ownServices: ReadonlyArray<OwnService> = ["radarr", "sonarr", "cleanuparr", ...DownloadClientService.literals]

/**
 * How often Quai Home works Upcoming's own reads out: every 10 minutes. They are the calendars, the
 * torrents, the download cleaner, and, when something frees space, the library, its grabs and its imports: what
 * they plan moves by the hour. What goes is the To fix list's, every 2 minutes.
 */
export const upcomingWorkedOutEveryMs = 10 * 60_000

/** Upcoming's own reads as last worked out: what the services plan, and which were silent since when. */
export interface OwnReads {
  readonly today: string
  readonly stack: StackReads
  /** Read once something freed space; kept for the working outs after. */
  readonly library: LibraryReads | undefined
  /** The torrents sharing files, as the disk showed them, read with the library; undefined when it couldn't be. */
  readonly copies?: ReadonlyArray<SharedFiles> | undefined
  readonly silent: ReadonlyArray<OwnService>
  /** Since when (epoch milliseconds) each service of `silent` hasn't answered, in its order. */
  readonly since: ReadonlyArray<{ readonly service: OwnService; readonly at: number }>
}

/** Upcoming's own services, reached, that didn't answer this reading. */
export const silentOf = (reach: Reach, stack: StackReads): Array<OwnService> => {
  const silent: ReadonlyArray<readonly [OwnService, boolean]> = [
    ["radarr", stack.calendars.unavailable.includes("radarr")],
    ["sonarr", stack.calendars.unavailable.includes("sonarr")],
    ["cleanuparr", reach.cleaning && Option.isNone(stack.cleaner)],
    ...stack.finished.map(({ client, torrents }) => [client, Option.isNone(torrents)] as const)
  ]
  return silent.flatMap(([service, isSilent]) => isSilent ? [service] : [])
}

const orBefore = <A>(silent: boolean, now: Option.Option<A>, before: Option.Option<A> | undefined) =>
  silent && Option.isNone(now) && before !== undefined ? before : now

/**
 * This reading, a silent service's part as it was last read (GLOSSARY: worked-out list), and
 * since when it is silent. A service no longer reached isn't read, nor kept.
 */
export const carryOverReads = (
  before: OwnReads | undefined,
  reading: Omit<OwnReads, "silent" | "since">,
  silent: ReadonlyArray<OwnService>,
  startedAt: number
): OwnReads => {
  const is = (service: OwnService) => silent.includes(service)
  const last = before?.stack
  const stack: StackReads = {
    calendars: {
      values: {
        movies: orBefore(is("radarr"), reading.stack.calendars.values.movies, last?.calendars.values.movies),
        episodes: orBefore(is("sonarr"), reading.stack.calendars.values.episodes, last?.calendars.values.episodes)
      },
      unavailable: reading.stack.calendars.unavailable
    },
    cleaner: orBefore(is("cleanuparr"), reading.stack.cleaner, last?.cleaner),
    job: orBefore(is("cleanuparr"), reading.stack.job, last?.job),
    finished: reading.stack.finished.map(({ client, torrents }) => ({
      client,
      torrents: orBefore(is(client), torrents, last?.finished.find((before) => before.client === client)?.torrents)
    }))
  }
  const was = before?.library
  const library = reading.library === undefined || was === undefined ? reading.library : {
    movies: orBefore(is("radarr"), reading.library.movies, was.movies),
    series: orBefore(is("sonarr"), reading.library.series, was.series),
    radarrGrabs: orBefore(is("radarr"), reading.library.radarrGrabs, was.radarrGrabs),
    sonarrGrabs: orBefore(is("sonarr"), reading.library.sonarrGrabs, was.sonarrGrabs),
    radarrImports: orBefore(is("radarr"), reading.library.radarrImports, was.radarrImports),
    sonarrImports: orBefore(is("sonarr"), reading.library.sonarrImports, was.sonarrImports),
    radarrSettings: orBefore(is("radarr"), reading.library.radarrSettings, was.radarrSettings),
    sonarrSettings: orBefore(is("sonarr"), reading.library.sonarrSettings, was.sonarrSettings)
  }
  const sinceBefore = new Map((before?.since ?? []).map((entry) => [entry.service, entry.at]))
  return {
    today: reading.today,
    stack,
    library,
    // Never the disk as it was before: a copy may have gone since, and nothing would be sure.
    copies: reading.copies,
    silent,
    since: silent.map((service) => ({ service, at: sinceBefore.get(service) ?? startedAt }))
  }
}

/**
 * Since when (epoch seconds) each service of `unavailable` hasn't answered: as Upcoming read it,
 * and, for Reclaimerr and Cleanuparr, whose plans are the To fix list's, as To fix did (the first).
 */
export const upcomingSinceOf = (
  unavailable: ReadonlyArray<UpcomingService>,
  own: OwnReads,
  toFix: Pick<ToFix, "since">
): Array<UpcomingUnavailableSince> =>
  unavailable.flatMap((service) => {
    const fromToFix = service === "reclaimerr" || service === "cleanuparr"
    const at = [
      ...own.since.filter((entry) => entry.service === service),
      ...(fromToFix ? toFix.since.filter((entry) => entry.service === service) : [])
    ].map((entry) => entry.at)
    return at.length === 0 ? [] : [{ service, since: Math.floor(Math.min(...at) / 1000) }]
  })

/**
 * Upcoming: what the stack will do on its own. Its planned deletions and stuck removals are the To
 * fix list's last working out (`Fixes`), so both screens show the same; the releases, the seed
 * cleanups and what space back is decided on are Upcoming's own reads, a worked-out list every 10
 * minutes. The rows are put together when served, from both. This reads and puts together: the
 * rows are made in `Rows.ts`, the space that comes back is decided in `SpaceBack.ts` from what
 * `SpaceInputs.ts` makes of the reads. It also keeps the space back it showed for each planned
 * deletion (`ShownSpaceBack.ts`), for Gone once the deletion is carried out.
 */
export class Upcoming extends Context.Service<Upcoming, {
  /**
   * `pull`: every service read again, and the To fix list worked out again. `since`: with since
   * when each service in `unavailable` hasn't answered.
   */
  readonly list: (
    asked?: { readonly pull?: boolean; readonly since?: boolean }
  ) => Effect.Effect<UpcomingList, HomeOffline>
  /** Works Upcoming's own reads out, on Quai Home's own pace. Never fails: offline, next time. */
  readonly check: Effect.Effect<void>
}>()("quai/Upcoming") {
  /** Without its own loop: tests work the list out themselves. */
  static readonly layerWithoutLoop = Layer.effect(
    Upcoming,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const time = yield* HomeTime
      const shown = yield* ShownSpaceBack
      const fixes = yield* Fixes
      const seeded = yield* SeededFiles

      const linked = Effect.flatMap(link.home, (home) =>
        Option.isNone(home)
          ? Effect.fail(new HomeOffline({ message: offlineMessage }))
          : Effect.succeed(reachOf(home.value)))
      const today = Effect.gen(function*() {
        const zone = yield* time.zone
        const now = yield* Clock.currentTimeMillis
        return { zone, now, today: dayOf(now, zone) }
      })
      const libraryFor = (reach: Reach, stack: StackReads, now: number) =>
        readLibrary(reads, reach, grabsSince(addedOnOf(stack.finished), now))

      /**
       * What Gone says once the stack did it, kept: the space back of each planned deletion, and the
       * finished torrents (none while a client didn't answer) with the space back of their seed cleanups.
       */
      const remembered = (
        frees: SpaceBack,
        stack: Pick<StackReads, "finished">,
        shared: ReadonlyArray<SharedFiles> | undefined
      ) =>
        Effect.andThen(
          shown.remember(frees.deletions, frees.held),
          Option.match(allFinished(stack.finished), {
            onNone: () => Effect.void,
            onSome: (torrents) => shown.rememberSeeds(torrents, frees.torrents, shared, frees.disproved)
          })
        )

      const own = yield* workedOutList<OwnReads, HomeOffline, never>({
        everyMs: upcomingWorkedOutEveryMs,
        workOut: (why, before, startedAt) =>
          Effect.gen(function*() {
            const reach = yield* linked
            const day = yield* today
            const stack = yield* readStack(reads, reach, rangeReads(day.today, upcomingReleaseDays, day.zone))
            const toFix = yield* fixes.workedOut().pipe(Effect.provideService(ReaderSeesToFix, false))
            // Once space was decided on, the library is read each time: a plan may come between two.
            const plans = plansOf(toFix, stack, day.now)
            const library = freesSpace(plans) || before?.value.library !== undefined
              ? yield* libraryFor(reach, stack, day.now)
              : undefined
            // Remembered here too, not only when listed: Reclaimerr deletes at night, no iPhone
            // having opened Upcoming, and Gone can't tell the title from the library once it left.
            const shared = library === undefined ? undefined : yield* readCopies(seeded, reach, stack.finished)
            yield* remembered(spaceFreed({ reach, now: day.now, plans, stack, library, copies: shared }), stack, shared)
            return carryOverReads(
              before?.value,
              { today: day.today, stack, library, copies: shared },
              silentOf(reach, stack),
              startedAt
            )
          })
      })

      const list = (asked?: { readonly pull?: boolean; readonly since?: boolean }) =>
        Effect.gen(function*(): Effect.fn.Return<UpcomingList, HomeOffline> {
          const reach = yield* linked
          const pulledAt = yield* reads.readSoFar
          // Upcoming shows only part of the To fix list: its reader is still notified of the rest.
          const toFix = yield* fixes.workedOut({ pull: asked?.pull === true }).pipe(
            Effect.provideService(ReaderSeesToFix, false)
          )
          // A pull reads Upcoming's own services again, but what To fix just read again for it
          // (the libraries, megabytes) serves as it is.
          if (asked?.pull === true) {
            yield* Effect.forEach(ownServices, (service) => reads.forget(service, { readBefore: pulledAt }), {
              discard: true
            })
          }
          const day = yield* today
          let ownReads = (yield* own.latest(asked)).value
          // A new day changes what the calendars hold: read from it, however recent the last working out.
          if (ownReads.today !== day.today) ownReads = yield* own.workOut("change")
          const plans = plansOf(toFix, ownReads.stack, day.now)
          // A plan To fix found since the last working out, and nothing read yet to decide its space on.
          const library = ownReads.library === undefined && freesSpace(plans)
            ? yield* libraryFor(reach, ownReads.stack, day.now)
            : ownReads.library
          const shared = ownReads.library === undefined && library !== undefined
            ? yield* readCopies(seeded, reach, ownReads.stack.finished)
            : ownReads.copies
          const gathered = {
            ...day,
            reach,
            stack: ownReads.stack,
            silent: ownReads.silent,
            toFix,
            plans,
            library,
            copies: shared
          }
          const frees = spaceFreed(gathered)
          yield* remembered(frees, ownReads.stack, shared)
          const upcoming = upcomingOf(gathered, frees)
          return asked?.since === true
            ? { ...upcoming, unavailableSince: upcomingSinceOf(upcoming.unavailable, ownReads, toFix) }
            : upcoming
        })

      const check = own.workOut("check").pipe(
        Effect.asVoid,
        Effect.catch((error) => Effect.logDebug(`upcoming not worked out: ${error.message}`))
      )

      return { list, check }
    })
  )

  /** Worked out at once, then every 10 minutes. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(Upcoming), (upcoming) =>
      upcoming.check.pipe(
        Effect.catchCause((cause) => Effect.logError("upcoming not worked out", cause)),
        Effect.repeat(Schedule.spaced(upcomingWorkedOutEveryMs)),
        Effect.forkScoped
      ))
  ).pipe(Layer.provideMerge(Upcoming.layerWithoutLoop))
}
