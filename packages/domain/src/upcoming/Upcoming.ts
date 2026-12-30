import {
  type HomeOffline,
  type HomeProtocol,
  type InstanceId,
  SeedingClientService,
  serviceOf,
  type Upcoming as UpcomingList,
  upcomingReleaseDays,
  type UpcomingService,
  type UpcomingUnavailableSince
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { Fixes, ReaderSeesToFix } from "../fixes/Fixes.ts"
import { type Planned, plannedFixId } from "../fixes/PlannedDeletion.ts"
import { plannedDeletionServices } from "../fixes/plannedDeletionServices.ts"
import type { WorkedOut } from "../fixes/WorkedOut.ts"
import { dayOf, hourOf } from "../home/Day.ts"
import { HomeLink, linkedHome } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { HomeTime } from "../home/HomeTime.ts"
import type { HomeInstances } from "../home/Instances.ts"
import { atItsOwnPace, workedOutList } from "../home/WorkedOutList.ts"
import { libraryImportsRead, mediaManagementRead } from "../integrations/arr.ts"
import type { DownloadCleanerReader, SeedCleanup } from "../integrations/DownloadCleaner.ts"
import { downloadCleanerOf, downloadCleaners } from "../integrations/downloadCleaners.ts"
import { type SeedingClient, spaceClientsOf } from "../integrations/downloadClients.ts"
import { radarrGrabsRead, radarrMoviesRead } from "../integrations/radarr.ts"
import { sonarrGrabsRead, sonarrSeriesRead } from "../integrations/sonarr.ts"
import { type DayReads, rangeReads, rangeReleases } from "../releases/ReleaseDays.ts"
import { onlyTorrents } from "../storage/Copies.ts"
import { FinishedTorrents } from "../storage/FinishedTorrents.ts"
import { TorrentReader } from "../storage/TorrentReader.ts"
import { byDate, plannedDeletionItems, releaseItems, seedItems, stuckRemovalItems } from "./Rows.ts"
import { ShownSpaceBack } from "./ShownSpaceBack.ts"
import { type SharedFiles, type SpaceBack, spaceBack } from "./SpaceBack.ts"
import { spaceInputs } from "./SpaceInputs.ts"

/** A torrent older than this is never looked up in the *arr history. */
export const maxGrabLookbackMs = 400 * 24 * 3600_000

/** How far back the grabs and the imports are read: a day before the oldest torrent (epoch seconds added), at most `maxGrabLookbackMs`, on the hour (their path holds that instant, and an answer is kept by its path). */
export const grabsSince = (addedOn: ReadonlyArray<number>, now: number) => {
  const since = Math.max(
    Math.min(now, ...addedOn.map((seconds) => seconds * 1000)) - 24 * 3600_000,
    now - maxGrabLookbackMs
  )
  return hourOf(since)
}

/** A read's value as space back takes it: `null` when its service isn't reached, `undefined` when it didn't answer. */
const readValue = <A>(reached: boolean, value: Option.Option<A>): A | null | undefined =>
  reached ? Option.getOrUndefined(value) : null

const nothingBack: SpaceBack = {
  deletions: new Map<string, number>(),
  torrents: new Map<string, number>(),
  held: new Map<string, ReadonlyArray<string>>(),
  disproved: new Set<string>()
}

/** The services Upcoming reads. */
export interface Reach {
  readonly has: (service: HomeProtocol.HomeService) => boolean
  /** The home's download clients that seed on its own disks (`spaceClientsOf`): those Quai Home reaches. */
  readonly clients: ReadonlyArray<SeedingClient>
  /** The home's download cleaner, when a download client that seeds is reached too: seed cleanups can be planned. */
  readonly downloadCleaner: DownloadCleanerReader | undefined
}

export const reachOf = (home: HomeInstances): Reach => {
  const has = (service: HomeProtocol.HomeService) => home.services.includes(service)
  const clients = spaceClientsOf(home)
  return { has, clients, downloadCleaner: clients.length > 0 ? downloadCleanerOf(home.services) : undefined }
}

/**
 * The reads Upcoming always makes, at once: the calendars, and what the download cleaner plans.
 * Reclaimerr's planned deletions and Cleanuparr's stuck removals are the To fix list's (`ToFix`).
 */
const readStack = (
  reads: HomeReads["Service"],
  torrentReader: TorrentReader["Service"],
  reach: Reach,
  calendar: DayReads
) => {
  const notRead = Effect.succeed(Option.none<never>())
  return Effect.all({
    calendars: reads.all({ episodes: calendar.episodes, movies: calendar.movies }),
    downloadCleaner: reach.downloadCleaner?.read(reads, reach.clients) ?? notRead,
    downloadCleanerNextRunAt: reach.downloadCleaner?.nextRunAt(reads) ?? notRead,
    finishedTorrents: torrentReader.finishedTorrents(reach.clients)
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
  torrentReader: TorrentReader["Service"],
  reach: Reach,
  finishedTorrents: FinishedTorrents
): Effect.Effect<ReadonlyArray<SharedFiles> | undefined> =>
  Effect.gen(function*() {
    if (Option.isNone(finishedTorrents.all)) return undefined
    // `finishedTorrents` may be the last working out's: a client no longer reached since isn't asked for its files.
    const reachedTorrents = new FinishedTorrents(
      finishedTorrents.answers.filter(({ client }) => reach.clients.some((candidate) => candidate.id === client.id))
    )
    const onDisk = yield* Effect.option(torrentReader.filesOnDisk(reachedTorrents))
    if (Option.isNone(onDisk)) return undefined
    return onDisk.value.copies().map((set) => ({
      // Once for a torrent two clients have: listed by each.
      hashes: [...new Set(set.torrents.map((torrent) => torrent.hash.toLowerCase()))],
      elsewhere: !onlyTorrents(set)
    }))
  })

/** What frees space: Reclaimerr's planned deletions and the download cleaner's seed cleanups. */
export interface Plans {
  readonly planned: ReadonlyArray<Planned>
  readonly cleanups: ReadonlyArray<SeedCleanup>
}

/** What the download cleaner plans for each client's finished torrents, by the rules it has for that client. */
const cleanupsOf = (
  { downloadCleaner, downloadCleanerNextRunAt, finishedTorrents }: Omit<StackReads, "calendars">,
  now: number
) => {
  const nextRunAt = Option.getOrUndefined(downloadCleanerNextRunAt)
  if (Option.isNone(downloadCleaner)) return []
  return finishedTorrents.answered.flatMap(({ answer, client }) =>
    downloadCleaner.value.seedCleanups({ client, torrents: answer, nextRunAt, now })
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
const addedOnOf = (finishedTorrents: StackReads["finishedTorrents"]) =>
  finishedTorrents.torrents.flatMap((torrent) => torrent.added_on ?? [])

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
  /** The ids of the fixes To fix shows, on its list or let go (`Fixes.listedOf`): the rows that open it. */
  readonly listed: ReadonlySet<string>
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
  readonly stack: Pick<StackReads, "finishedTorrents" | "downloadCleaner">
  readonly library: LibraryReads | undefined
  readonly copies?: ReadonlyArray<SharedFiles> | undefined
}

/** The space each planned deletion and seed cleanup gives back. */
export const spaceFreed = ({ copies: sharedFiles, library, now, plans, reach, stack }: SpaceSources): SpaceBack => {
  if (library === undefined) return nothingBack
  return spaceBack(spaceInputs({
    now,
    planned: plans.planned,
    movies: readValue(reach.has("radarr"), library.movies),
    series: readValue(reach.has("sonarr"), library.series),
    grabs: {
      radarr: readValue(reach.has("radarr"), library.radarrGrabs),
      sonarr: readValue(reach.has("sonarr"), library.sonarrGrabs)
    },
    imports: {
      radarr: readValue(reach.has("radarr"), library.radarrImports),
      sonarr: readValue(reach.has("sonarr"), library.sonarrImports)
    },
    hardlinks: hardlinksOf(library),
    torrents: readValue(reach.clients.length > 0, stack.finishedTorrents.all),
    cleanups: plans.cleanups,
    copies: sharedFiles,
    // One category for the home: the first client's that has one (the download cleaner names it the same on each).
    unlinkedCategory: Option.getOrUndefined(
      Option.map(
        stack.downloadCleaner,
        (downloadCleaner) =>
          reach.clients.map((client) => downloadCleaner.unlinkedCategory(client)).find((category) =>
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
    ...Object.values(plannedDeletionServices).map(({ service }) =>
      [service, reach.has(service) && toFix.unavailable.includes(service)] as const
    ),
    // Cleanuparr's stuck removals are the To fix list's: silent there or here, it is said once.
    ...downloadCleaners.map(({ service }) =>
      [
        service,
        silent.includes(service) || (reach.has(service) && toFix.unavailable.some((missing) => missing === service))
      ] as const
    ),
    ...SeedingClientService.literals.map((service) =>
      [service, silent.some((id) => serviceOf(id) === service)] as const
    )
  ]
  return down.flatMap(([service, isDown]) => isDown ? [service] : [])
}

/** Upcoming's rows, by date, from what was read and the space back worked out from it. Pure. */
export const upcomingOf = (gathered: Gathered, frees: SpaceBack = spaceFreed(gathered)): UpcomingList => {
  const { listed, now, plans, stack, toFix, today, zone } = gathered
  const releases = rangeReleases(today, upcomingReleaseDays, zone, {
    episodes: Option.getOrUndefined(stack.calendars.values.episodes),
    movies: Option.getOrUndefined(stack.calendars.values.movies)
  })
  return {
    timeZone: zone,
    items: [
      ...releaseItems(releases, zone),
      ...plannedDeletionItems(toFix.detected, now, frees.deletions, listed),
      ...stuckRemovalItems(toFix.detected, now, listed),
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
  { torrentReader, reads }: {
    readonly reads: HomeReads["Service"]
    readonly torrentReader: TorrentReader["Service"]
  },
  reach: Reach,
  planned: Planned,
  now: number
): Effect.Effect<CarriedOut, HomeOffline> =>
  Effect.gen(function*() {
    const notRead = Effect.succeed(Option.none<never>())
    const stack = yield* Effect.all({
      downloadCleaner: reach.downloadCleaner?.read(reads, reach.clients) ?? notRead,
      downloadCleanerNextRunAt: reach.downloadCleaner?.nextRunAt(reads) ?? notRead,
      finishedTorrents: torrentReader.finishedTorrents(reach.clients)
    }, { concurrency: "unbounded" })
    const library = yield* readLibrary(reads, reach, grabsSince(addedOnOf(stack.finishedTorrents), now))
    const plans = { planned: [planned], cleanups: cleanupsOf(stack, now) }
    const frees = spaceFreed({ reach, now, plans, stack, library })
    return {
      bytes: frees.deletions.get(plannedFixId(planned)),
      heldBy: frees.held.get(plannedFixId(planned)) ?? [],
      seeding: Option.getOrUndefined(
        Option.map(stack.finishedTorrents.all, (torrents) =>
          new Set(torrents.map((torrent) => torrent.hash.toLowerCase())))
      )
    }
  })

/** The services Upcoming reads of its own, beside the To fix list, each download client's instances by their ids. */
export type OwnService = InstanceId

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
    ...(reach.downloadCleaner === undefined
      ? []
      : [[reach.downloadCleaner.service, Option.isNone(stack.downloadCleaner)] as const]),
    ...stack.finishedTorrents.silent.map((client) => [client.id, true] as const)
  ]
  return silent.flatMap(([id, isSilent]) => isSilent ? [id] : [])
}

const orBefore = <A>(isSilent: boolean, readNow: Option.Option<A>, readBefore: Option.Option<A> | undefined) =>
  isSilent && Option.isNone(readNow) && readBefore !== undefined ? readBefore : readNow

/**
 * This reading, a silent service's part as it was last read (GLOSSARY: worked-out list), and
 * since when it is silent. A service no longer reached isn't read, nor kept.
 */
export const carryOverReads = (
  before: OwnReads | undefined,
  reading: Omit<OwnReads, "silent" | "since">,
  silentServices: ReadonlyArray<OwnService>,
  startedAt: number
): OwnReads => {
  const isSilent = (id: OwnService) => silentServices.includes(id)
  const lastStack = before?.stack
  const isCleanerSilent = lastStack !== undefined &&
    Option.exists(lastStack.downloadCleaner, ({ service }) => isSilent(service))
  const stack: StackReads = {
    calendars: {
      values: {
        movies: orBefore(isSilent("radarr"), reading.stack.calendars.values.movies, lastStack?.calendars.values.movies),
        episodes: orBefore(
          isSilent("sonarr"),
          reading.stack.calendars.values.episodes,
          lastStack?.calendars.values.episodes
        )
      },
      unavailable: reading.stack.calendars.unavailable
    },
    downloadCleaner: orBefore(isCleanerSilent, reading.stack.downloadCleaner, lastStack?.downloadCleaner),
    downloadCleanerNextRunAt: orBefore(
      isCleanerSilent,
      reading.stack.downloadCleanerNextRunAt,
      lastStack?.downloadCleanerNextRunAt
    ),
    finishedTorrents: new FinishedTorrents(reading.stack.finishedTorrents.answers.map(({ answer, client }) => ({
      client,
      answer: orBefore(
        isSilent(client.id),
        answer,
        lastStack?.finishedTorrents.answers.find((answerBefore) => answerBefore.client.id === client.id)?.answer
      )
    })))
  }
  const libraryBefore = before?.library
  const library = reading.library === undefined || libraryBefore === undefined ? reading.library : {
    movies: orBefore(isSilent("radarr"), reading.library.movies, libraryBefore.movies),
    series: orBefore(isSilent("sonarr"), reading.library.series, libraryBefore.series),
    radarrGrabs: orBefore(isSilent("radarr"), reading.library.radarrGrabs, libraryBefore.radarrGrabs),
    sonarrGrabs: orBefore(isSilent("sonarr"), reading.library.sonarrGrabs, libraryBefore.sonarrGrabs),
    radarrImports: orBefore(isSilent("radarr"), reading.library.radarrImports, libraryBefore.radarrImports),
    sonarrImports: orBefore(isSilent("sonarr"), reading.library.sonarrImports, libraryBefore.sonarrImports),
    radarrSettings: orBefore(isSilent("radarr"), reading.library.radarrSettings, libraryBefore.radarrSettings),
    sonarrSettings: orBefore(isSilent("sonarr"), reading.library.sonarrSettings, libraryBefore.sonarrSettings)
  }
  const sinceBefore = new Map((before?.since ?? []).map((entry) => [entry.service, entry.at]))
  return {
    today: reading.today,
    stack,
    library,
    // Never the disk as it was before: a copy may have gone since, and nothing would be sure.
    copies: reading.copies,
    silent: silentServices,
    since: silentServices.map((id) => ({ service: id, at: sinceBefore.get(id) ?? startedAt }))
  }
}

/**
 * Since when (epoch seconds) each service of `unavailable` hasn't answered: as Upcoming read it,
 * and, for the services that plan deletions and Cleanuparr, whose plans are the To fix list's, as To fix did
 * (the first).
 */
export const upcomingSinceOf = (
  unavailable: ReadonlyArray<UpcomingService>,
  ownReads: OwnReads,
  toFix: Pick<ToFix, "since">
): Array<UpcomingUnavailableSince> =>
  unavailable.flatMap((service) => {
    const fromToFix = service in plannedDeletionServices || service === "cleanuparr"
    const serviceSilences = ownReads.since.filter((entry) => serviceOf(entry.service) === service)
    const seconds = (at: ReadonlyArray<number>) => Math.floor(Math.min(...at) / 1000)
    const silentClients = serviceSilences.flatMap(({ service: id }) =>
      ownReads.stack.finishedTorrents.answers.filter(({ client }) => client.id === id)
    )
    // An instance with its own name (GLOSSARY) hasn't been silent since the same time as another: each its own.
    if (silentClients.some(({ client }) => client.instance !== undefined)) {
      return silentClients.map(({ client }) => ({
        service,
        name: client.name,
        since: seconds(serviceSilences.filter((entry) => entry.service === client.id).map((entry) => entry.at))
      }))
    }
    const at = [...serviceSilences, ...(fromToFix ? toFix.since.filter((entry) => entry.service === service) : [])]
      .map((entry) => entry.at)
    return at.length === 0 ? [] : [{ service, since: seconds(at) }]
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
      const shownSpaceBack = yield* ShownSpaceBack
      const fixes = yield* Fixes
      const torrentReader = yield* TorrentReader

      const linked = Effect.map(linkedHome(link), reachOf)
      const today = Effect.gen(function*() {
        const zone = yield* time.zone
        const now = yield* Clock.currentTimeMillis
        return { zone, now, today: dayOf(now, zone) }
      })
      const libraryFor = (reach: Reach, stack: StackReads, now: number) =>
        readLibrary(reads, reach, grabsSince(addedOnOf(stack.finishedTorrents), now))

      /**
       * What Gone says once the stack did it, kept: the space back of each planned deletion, and the
       * finished torrents (none while a client didn't answer) with the space back of their seed cleanups.
       */
      const remembered = (
        frees: SpaceBack,
        stack: Pick<StackReads, "finishedTorrents">,
        sharedFiles: ReadonlyArray<SharedFiles> | undefined
      ) =>
        Effect.andThen(
          shownSpaceBack.remember(frees.deletions, frees.held),
          Option.match(stack.finishedTorrents.all, {
            onNone: () => Effect.void,
            onSome: (torrents) => shownSpaceBack.rememberSeeds(torrents, frees.torrents, sharedFiles, frees.disproved)
          })
        )

      const ownReadsWorkedOut = yield* workedOutList<OwnReads, HomeOffline, never>({
        name: "upcoming",
        everyMs: upcomingWorkedOutEveryMs,
        workOut: (why, before, startedAt) =>
          Effect.gen(function*() {
            const reach = yield* linked
            const day = yield* today
            const stack = yield* readStack(
              reads,
              torrentReader,
              reach,
              rangeReads(day.today, upcomingReleaseDays, day.zone)
            )
            const toFix = yield* fixes.workedOut().pipe(Effect.provideService(ReaderSeesToFix, false))
            // Once space was decided on, the library is read each time: a plan may come between two.
            const plans = plansOf(toFix, stack, day.now)
            const library = freesSpace(plans) || before?.value.library !== undefined
              ? yield* libraryFor(reach, stack, day.now)
              : undefined
            // Remembered here too, not only when listed: Reclaimerr deletes at night, no iPhone
            // having opened Upcoming, and Gone can't tell the title from the library once it left.
            const sharedFiles = library === undefined
              ? undefined
              : yield* readCopies(torrentReader, reach, stack.finishedTorrents)
            yield* remembered(
              spaceFreed({ reach, now: day.now, plans, stack, library, copies: sharedFiles }),
              stack,
              sharedFiles
            )
            return carryOverReads(
              before?.value,
              { today: day.today, stack, library, copies: sharedFiles },
              silentOf(reach, stack),
              startedAt
            )
          })
      })

      const list = (asked?: { readonly pull?: boolean; readonly since?: boolean }) =>
        Effect.gen(function*(): Effect.fn.Return<UpcomingList, HomeOffline> {
          const reach = yield* linked
          // Upcoming shows only part of the To fix list: its reader is still notified of the rest.
          const toFix = yield* fixes.workedOut({ pull: asked?.pull === true }).pipe(
            Effect.provideService(ReaderSeesToFix, false)
          )
          const listedFixIds = yield* fixes.listedOf(toFix)
          // A pull reads Upcoming's own services again (`ReadSince`); what To fix just read again
          // for it (the libraries, megabytes) serves as it is.
          const day = yield* today
          let ownReads = (yield* ownReadsWorkedOut.latest(asked)).value
          // A new day changes what the calendars hold: read from it, however recent the last working out.
          if (ownReads.today !== day.today) ownReads = yield* ownReadsWorkedOut.workOut("change")
          const plans = plansOf(toFix, ownReads.stack, day.now)
          // A plan To fix found since the last working out, and nothing read yet to decide its space on.
          const library = ownReads.library === undefined && freesSpace(plans)
            ? yield* libraryFor(reach, ownReads.stack, day.now)
            : ownReads.library
          const sharedFiles = ownReads.library === undefined && library !== undefined
            ? yield* readCopies(torrentReader, reach, ownReads.stack.finishedTorrents)
            : ownReads.copies
          const gathered = {
            ...day,
            reach,
            stack: ownReads.stack,
            silent: ownReads.silent,
            toFix,
            listed: listedFixIds,
            plans,
            library,
            copies: sharedFiles
          }
          const frees = spaceFreed(gathered)
          yield* remembered(frees, ownReads.stack, sharedFiles)
          const upcoming = upcomingOf(gathered, frees)
          return asked?.since === true
            ? { ...upcoming, unavailableSince: upcomingSinceOf(upcoming.unavailable, ownReads, toFix) }
            : upcoming
        })

      const check = ownReadsWorkedOut.check

      return { list, check }
    })
  )

  /** Worked out at once, then every 10 minutes. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(Upcoming), ({ check }) => atItsOwnPace("upcoming", upcomingWorkedOutEveryMs, check))
  ).pipe(Layer.provideMerge(Upcoming.layerWithoutLoop))
}
