import {
  CurrentDevice,
  type DeviceId,
  type Fix,
  type Fixes as FixList,
  FixFailed,
  type FixService,
  FixSettings,
  type GrabRelease,
  HomeOffline,
  type ImportPreview,
  InvalidFix,
  journalSourceNames,
  type Releases,
  say,
  sayCount
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schema, Semaphore } from "effect"
import { HttpApiError } from "effect/http-api"
import { HomeChanges } from "../home/HomeChanges.ts"
import { type CallRequest, HomeDocuments, HomeLink, toOffline } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { atItsOwnPace, workedOutList } from "../home/WorkedOutList.ts"
import { ManualImportRows } from "../integrations/arr.ts"
import { excluding, settingsRead } from "../integrations/cleanuparr.ts"
import { readJson } from "../integrations/Integration.ts"
import { libraryServiceNamed } from "../integrations/libraryServices.ts"
import * as maintainerr from "../integrations/maintainerr.ts"
import {
  candidatesRead,
  plannedDeletions,
  protectPath,
  protectReason,
  readDeletionTask
} from "../integrations/reclaimerr.ts"
import { Journal } from "../journal/Journal.ts"
import * as LibraryId from "../library/LibraryId.ts"
import { grabRelease, searchReleases } from "../releases/InteractiveSearch.ts"
import { followedAdapters, trackerStatus } from "../trackers/RatioReadings.ts"
import { disabledByQuai, prowlarrIndexers, setIndexerEnabled } from "../trackers/TrackerIndexers.ts"
import type { DeletionTarget, Detected, FixTarget, RemovalTarget } from "./Detected.ts"
import * as FixId from "./FixId.ts"
import { FixNotices } from "./FixNotices.ts"
import {
  type ImportAssignments,
  importFiles,
  isNotMonitored,
  isQueued,
  type MediaFixes,
  type MediaTarget,
  type QueuedOf
} from "./MediaFixes.ts"
import { movies } from "./movies.ts"
import { deletionsWithPosters, stuckRemovalsRead } from "./Planned.ts"
import { plannedDeletionFixes } from "./PlannedDeletion.ts"
import { ratioFixes } from "./ratio.ts"
import { series } from "./series.ts"
import { fixSettingsKey, inKindOrder, readFixSettings } from "./settings.ts"
import {
  byUrgency,
  carryOver,
  type Detection,
  unavailableSince,
  type WorkedOut,
  workedOutEveryMs
} from "./WorkedOut.ts"

/**
 * Where what the user hid is kept, at home: `fixes/snoozed/<fix id>` (ignored for now),
 * `fixes/dismissed/<fix id>` (let go). The paths are older than the names and stay as they are.
 */
export const hiddenPrefix = "fixes/"
const ignoredKey = (id: string) => `fixes/snoozed/${id}`
export const letGoKey = (id: string) => `fixes/dismissed/${id}`
/** The fix a hidden document is about, from its key. */
export const hiddenIdOf = (key: string): string | undefined => key.split("/")[2]

/** Ignored for now: until a date, or (no `until`) until the problem goes away, a release grabbed. */
const Hidden = Schema.Struct({ at: Schema.Number, until: Schema.optional(Schema.Number) })
const decodeHidden = Schema.decodeUnknownOption(Hidden)

type FixError = HomeOffline | HttpApiError.NotFound | InvalidFix | FixFailed

/** The services the To fix rules read: a pull reads them all again. */
const fixServices: ReadonlyArray<FixService> = [
  "radarr",
  "sonarr",
  "reclaimerr",
  "maintainerr",
  "cleanuparr",
  "prowlarr"
]

/**
 * Whether the iPhone asking sees the To fix list it has worked out: what's new on it isn't
 * notified to that iPhone. Off for another screen built on it (Upcoming), which shows only part.
 */
export const ReaderSeesToFix = Context.Reference<boolean>("quai/ReaderSeesToFix", { defaultValue: () => true })

/** The media adapters, in the order their problems are listed and their services reported. */
const media = [movies, series] as const

/** Runs `apply` with the adapter of a movie's or a series' target; undefined for a planned deletion or a Cleanuparr download. */
const withMedia = <R>(
  target: FixTarget,
  apply: <T extends MediaTarget>(adapter: MediaFixes<T>, target: T) => R
): R | undefined =>
  target.kind === "movie" ? apply(movies, target) : target.kind === "series" ? apply(series, target) : undefined

/** A not monitored title's fix, with its library id. */
const withLibraryId = (fix: Fix): Fix => {
  const ref = FixId.parse(fix.id)
  if (ref?._tag === "NotMonitoredMovie") return { ...fix, libraryId: LibraryId.movie(ref.movieId) }
  if (ref?._tag === "NotMonitoredSeries") return { ...fix, libraryId: LibraryId.series(ref.seriesId) }
  return fix
}

/**
 * The To fix list (packages/api `Fixes.ts`): fixed rules run on what Quai Home reads, a worked-out
 * list (GLOSSARY). Quai Home works it out every 2 minutes, after an action and on a pull; the app reads
 * the last one, and each fix new on it is notified then (`FixNotices`), to every iPhone but the one
 * that asked for that working out. The rules of movies and series are their adapters' (`movies.ts`,
 * `series.ts`); this runs what they share. What the user hid lives in home documents, and those
 * whose problem is gone are cleared as the list is worked out.
 */
export class Fixes extends Context.Service<Fixes, {
  /** The kinds the home watches, the same for every iPhone. */
  readonly settings: Effect.Effect<FixSettings, HomeOffline>
  /** Saves them: a kind turned off leaves the list, and so notifies no one. */
  readonly saveSettings: (settings: FixSettings) => Effect.Effect<FixSettings, HomeOffline>
  /**
   * The fixes of the kinds the home watches, those hidden left out, as last worked out (`pull`:
   * worked out now). `since`: with since when each service that didn't answer hasn't.
   */
  readonly list: (
    asked?: { readonly pull?: boolean; readonly since?: boolean; readonly libraryId?: boolean }
  ) => Effect.Effect<FixList, HomeOffline>
  /**
   * The last working out, whatever the home watches or the user hid: Upcoming's planned deletions
   * and stuck removals. Worked out now on a `pull`, or when the last is `workedOutEveryMs` old or more.
   */
  readonly workedOut: (asked?: { readonly pull?: boolean }) => Effect.Effect<WorkedOut, HomeOffline>
  /** The ids of a working out's fixes To fix shows, on its list or let go: of a kind the home watches. */
  readonly listedOf: (workedOut: WorkedOut) => Effect.Effect<ReadonlySet<string>, HomeOffline>
  /** Works the list out, as Quai Home does every 2 minutes. Never fails: offline, the next one. */
  readonly check: Effect.Effect<void>
  readonly remove: (id: string, blocklist: boolean) => Effect.Effect<void, FixError>
  readonly importPreview: (id: string) => Effect.Effect<ImportPreview, FixError>
  readonly importDownload: (id: string, assignments: ImportAssignments) => Effect.Effect<void, FixError>
  readonly keep: (id: string) => Effect.Effect<void, FixError>
  readonly letGo: (id: string) => Effect.Effect<void, FixError>
  /**
   * Lets a fix go before it is on the list: a title added not monitored on purpose (Add, Monitor off).
   * The list is worked out again at once, so the fix comes on it hidden and nobody is notified.
   */
  readonly letGoAhead: (id: string) => Effect.Effect<void, HomeOffline>
  readonly ignoreAndWait: (id: string, days: number | undefined) => Effect.Effect<void, FixError>
  readonly monitor: (id: string, seasons: ReadonlyArray<number>) => Effect.Effect<void, FixError>
  readonly deleteTitle: (id: string) => Effect.Effect<void, FixError>
  /** An interactive search (GLOSSARY) for what a No source fix misses. */
  readonly releases: (id: string) => Effect.Effect<Releases, FixError>
  /** A ratio fix's tracker: its indexer disabled in Prowlarr (Low ratio), or enabled again (Ratio back). */
  readonly disable: (id: string) => Effect.Effect<void, FixError>
  readonly enable: (id: string) => Effect.Effect<void, FixError>
  /** Grabs the release picked, only while what the fix misses still has no file. */
  readonly grab: (id: string, release: GrabRelease) => Effect.Effect<void, FixError>
}>()("quai/Fixes") {
  /** Without its own loop: tests work the list out themselves. */
  static readonly layerWithoutLoop = Layer.effect(
    Fixes,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const documents = yield* HomeDocuments
      const link = yield* HomeLink
      const journal = yield* Journal
      const notices = yield* FixNotices
      const changes = yield* HomeChanges

      /** A write (or a read that must succeed) through Quai Home: its failure, or the service's refusal, in words. */
      const write = (call: CallRequest, options?: { readonly timeoutMs?: number }) =>
        reads.write(call, (message) => new FixFailed({ message }), options)

      // Cleanuparr takes its settings whole: two Keeps that read at once would both write, the second undoing the first.
      const oneKeepAtATime = yield* Semaphore.make(1)

      /** Keep: Cleanuparr's queue cleaner leaves the download alone, its other settings as they are. */
      const exclude = (target: RemovalTarget) =>
        Effect.gen(function*() {
          // As Cleanuparr answered, not as decoded: every setting goes back as it holds it.
          const answered = yield* write({ service: "cleanuparr", method: "GET", path: settingsRead.path })
          const body = excluding(answered, target.downloadId)
          if (Option.isNone(body)) {
            return yield* Effect.fail(
              new FixFailed({
                message: say({
                  en: "Cleanuparr answered something Quai can't read",
                  fr: "Cleanuparr a répondu quelque chose que Quai ne sait pas lire"
                })
              })
            )
          }
          yield* write({ service: "cleanuparr", method: "PUT", path: settingsRead.path, body: body.value })
        }).pipe(Semaphore.withPermit(oneKeepAtATime))

      /** Keeps a planned deletion of Maintainerr's: its media excluded from every rule. */
      const excludeFromRules = (target: DeletionTarget) =>
        Effect.gen(function*() {
          if (target.mediaServerId === undefined) {
            return yield* Effect.fail(
              new FixFailed({
                message: say({
                  en: "Maintainerr doesn't say what to exclude",
                  fr: "Maintainerr ne dit pas quoi exclure"
                })
              })
            )
          }
          const answered = yield* write({
            service: "maintainerr",
            method: "POST",
            path: maintainerr.exclusionPath,
            body: maintainerr.exclusionBody(target.mediaServerId)
          })
          if (!maintainerr.excludedBy(answered)) {
            return yield* Effect.fail(
              new FixFailed({
                message: say({ en: "Maintainerr didn't exclude it", fr: "Maintainerr ne l'a pas exclu" })
              })
            )
          }
        })

      const settings = readFixSettings(documents)

      /** The ratio fixes, from the trackers' last readings; None when Prowlarr didn't answer. */
      const detectRatio = Effect.gen(
        function*(): Effect.fn.Return<Option.Option<ReadonlyArray<Detected>>, HomeOffline> {
          const followed = followedAdapters(Option.match(yield* link.home, {
            onNone: () => [],
            onSome: (home) => home.trackers ?? []
          }))
          const indexers = yield* prowlarrIndexers(reads)
          if (Option.isNone(indexers)) return Option.none()
          const statuses = yield* Effect.forEach(followed, (adapter) =>
            Effect.map(
              Effect.mapError(trackerStatus(documents, adapter.id), toOffline),
              (status) => [adapter.id, status] as const
            ))
          return Option.some(ratioFixes({
            followed,
            statuses: new Map(statuses.flatMap(([id, status]) => status === undefined ? [] : [[id, status] as const])),
            indexers: indexers.value,
            thresholds: (yield* settings).ratioThresholds,
            disabled: yield* disabledByQuai(documents)
          }))
        }
      )

      /** Runs the rules on the services asked (those Quai Home reaches). */
      const detect = (only?: FixService) =>
        Effect.gen(function*(): Effect.fn.Return<Detection, HomeOffline> {
          const nowMs = yield* Clock.currentTimeMillis
          const reached = yield* reads.services
          const home = yield* link.home
          const followsTrackers = Option.isSome(home) && (home.value.trackers ?? []).length > 0
          // Prowlarr is read for the ratio fixes only: with no tracker followed, it isn't asked.
          const asked = (service: FixService) =>
            (only === undefined || only === service) && reached.includes(service) &&
            (service !== "prowlarr" || followsTrackers)
          const none = Effect.succeed(Option.none<never>())
          const [candidates, task, collected, removals, ratio, ...found] = yield* Effect.all([
            asked("reclaimerr") ? reads.read(candidatesRead) : none,
            asked("reclaimerr") ? readDeletionTask(reads) : Effect.succeed(undefined),
            asked("maintainerr") ? maintainerr.plannedDeletionsRead(reads) : none,
            asked("cleanuparr") ? stuckRemovalsRead(reads) : none,
            asked("prowlarr") ? detectRatio : none,
            ...media.map((adapter) => asked(adapter.service) ? adapter.detect(reads, nowMs) : none)
          ], { concurrency: "unbounded" })
          const outcomes: ReadonlyArray<readonly [FixService, Option.Option<unknown>]> = [
            ["reclaimerr", candidates],
            ["maintainerr", collected],
            ["cleanuparr", removals],
            ["prowlarr", ratio],
            ...media.map((adapter, index) => [adapter.service, found[index]!] as const)
          ]
          const unavailable = outcomes.flatMap(([service, value]) =>
            asked(service) && Option.isNone(value) ? [service] : []
          )
          const due = [
            ...Option.match(candidates, { onNone: () => [], onSome: (page) => plannedDeletions(page.items, task) }),
            ...Option.getOrElse(collected, () => [])
          ].sort((left, right) => left.deletesAt - right.deletesAt)
          const deletions = only === undefined
            ? yield* deletionsWithPosters(reads, due)
            // Acting on a deletion needs no poster.
            : plannedDeletionFixes(due)
          const detected = found.flatMap((problems: Option.Option<ReadonlyArray<Detected>>) =>
            Option.getOrElse(problems, () => [])
          )
          return {
            detected: [
              ...deletions,
              ...Option.getOrElse(removals, () => []),
              ...Option.getOrElse(ratio, () => []),
              ...detected
            ].sort(byUrgency),
            planned: due,
            read: outcomes.flatMap(([service]) => asked(service) && !unavailable.includes(service) ? [service] : []),
            unavailable
          }
        })

      /** The problem by id, found again now: acting on one that went away is a 404. */
      const find = (id: string) =>
        Effect.gen(function*() {
          const service = FixId.serviceOf(id)
          if (service === undefined) return yield* Effect.fail(new HttpApiError.NotFound())
          const { detected, unavailable } = yield* detect(service)
          if (unavailable.includes(service)) {
            return yield* Effect.fail(
              new FixFailed({
                message: say({ en: `${service} didn't answer`, fr: `${service} n'a pas répondu` })
              })
            )
          }
          const found = detected.find((entry) => entry.fix.id === id)
          return found === undefined ? yield* Effect.fail(new HttpApiError.NotFound()) : found
        })

      const offering = (id: string, action: Fix["actions"][number]) =>
        Effect.flatMap(find(id), (found) =>
          found.fix.actions.includes(action)
            ? Effect.succeed(found)
            : Effect.fail(
              new InvalidFix({
                message: say({
                  en: `“${found.fix.title}” doesn't offer ${action}`,
                  fr: `«\u00a0${found.fix.title}\u00a0» ne propose pas ${action}`
                })
              })
            ))

      /** Runs `apply` with the adapter of the problem's movie or series, and its target: anything else is `refused`. */
      const onMedia = <R>(
        found: Detected,
        refused: string,
        apply: <T extends MediaTarget>(adapter: MediaFixes<T>, target: T) => Effect.Effect<R, FixError> | undefined
      ): Effect.Effect<R, FixError> =>
        withMedia(found.target, apply) ?? Effect.fail(new InvalidFix({ message: refused }))

      const saveSettings = (next: FixSettings) =>
        Effect.gen(function*() {
          // An app older than the ratio thresholds sends the kinds alone: the thresholds stay.
          const thresholds = next.ratioThresholds ?? (yield* settings).ratioThresholds
          const saved = inKindOrder(thresholds === undefined ? next : { ...next, ratioThresholds: thresholds })
          yield* Effect.mapError(documents.put(fixSettingsKey, saved), toOffline)
          return saved
        })

      /**
       * A working out as the app shows it: the kinds the home watches, those the user hid left out.
       * What the user hid whose problem is gone, or whose time is over, is forgotten here. Also
       * gives every fix the user hides, as the notifications take them.
       */
      const shownOf = (workedOut: WorkedOut) =>
        Effect.gen(function*() {
          const { watched } = yield* settings
          const nowMs = yield* Clock.currentTimeMillis
          const hidden = yield* Effect.mapError(documents.list(hiddenPrefix), toOffline)
          const present = new Set(workedOut.detected.map((entry) => entry.fix.id))
          const hiddenIds = new Set<string>()
          const letGoIds = new Set<string>()
          const kept: Array<string> = []
          const stale: Array<string> = []
          for (const document of hidden) {
            const id = hiddenIdOf(document.key) ?? ""
            const value = decodeHidden(document.value)
            const service = FixId.serviceOf(id)
            const expired = Option.isSome(value) && value.value.until !== undefined && value.value.until <= nowMs
            // Its problem is gone (a release was grabbed, the title deleted): forget it, unless its
            // service couldn't be read this time.
            // Let go after this working out began (ahead of its fix): the next one tells.
            const ahead = Option.isSome(value) && value.value.at > workedOut.startedAt
            const gone = !ahead && !present.has(id) && service !== undefined && workedOut.read.includes(service)
            if (Option.isNone(value) || expired || gone) {
              stale.push(document.key)
            } else {
              kept.push(id)
              if (present.has(id)) hiddenIds.add(id)
              if (present.has(id) && document.key === letGoKey(id)) letGoIds.add(id)
            }
          }
          yield* Effect.forEach(stale, (key) => Effect.ignore(documents.delete(key)), { discard: true })
          // Hidden documents of a kind not watched stay: they hold again once it is watched.
          const shown = workedOut.detected.filter((entry) => watched.includes(entry.fix.kind))
          const list: FixList = {
            items: shown.filter((entry) => !hiddenIds.has(entry.fix.id)).map((entry) => entry.fix),
            hidden: shown.filter((entry) => hiddenIds.has(entry.fix.id)).length,
            letGo: shown.filter((entry) => letGoIds.has(entry.fix.id) && entry.fix.actions.includes("keep"))
              .map((entry) => entry.fix),
            unavailable: workedOut.unavailable
          }
          return { list, hidden: kept }
        })

      /**
       * The To fix list worked out, kept, with what's new on it notified. The iPhone that asked sees
       * what's new: it isn't notified of it.
       */
      const toFix = yield* workedOutList<WorkedOut, HomeOffline, never>({
        name: "fixes",
        everyMs: workedOutEveryMs,
        workOut: (why, before, startedAt) =>
          Effect.gen(function*() {
            // A pull reads every service again: what was read a moment ago may be what it pulls for.
            if (why === "pull") {
              yield* Effect.forEach(fixServices, (service) => reads.forget(service), { discard: true })
            }
            const next = carryOver(before?.value, yield* detect(), startedAt)
            const shown = yield* shownOf(next)
            const device = yield* Effect.serviceOption(CurrentDevice)
            const sees = why !== "check" && (yield* ReaderSeesToFix)
            const seenBy: DeviceId | undefined = sees ? Option.getOrUndefined(device)?.id : undefined
            yield* notices.after({ list: shown.list, hidden: shown.hidden, seenBy })
            return next
          })
      })
      const workedOut = (asked?: { readonly pull?: boolean }) => Effect.map(toFix.latest(asked), (last) => last.value)

      const list = (asked?: Parameters<Fixes["Service"]["list"]>[0]) =>
        Effect.gen(function*() {
          const last = yield* workedOut(asked)
          const { list: shown } = yield* shownOf(last)
          return {
            ...shown,
            ...(asked?.libraryId === true ? { items: shown.items.map(withLibraryId) } : {}),
            ...(asked?.since === true ? { unavailableSince: unavailableSince(last) } : {})
          }
        })

      const changing = toFix.changing
      // A title deleted takes its fixes with it; a release grabbed, its No source; a tracker enabled, its Ratio back.
      yield* changes.follow(["titleDeleted", "releaseGrabbed", "trackerSwitched"], { waited: changing })

      const check = toFix.check

      /** The files of a blocked download, as the *arr's manual import matches them now, with its id. */
      const importRows = <T extends MediaTarget>(adapter: MediaFixes<T>, target: QueuedOf<T>) =>
        Effect.gen(function*() {
          if (target.downloadId === undefined) {
            return yield* Effect.fail(
              new InvalidFix({
                message: say({
                  en: "This download has no id to import it by",
                  fr: "Ce téléchargement n'a pas d'identifiant pour l'importer"
                })
              })
            )
          }
          const body = yield* write(
            libraryServiceNamed(adapter.service).manualImportCall(target.downloadId, adapter.importHints(target))
          )
          const rows = readJson(ManualImportRows, body)
          if (Option.isNone(rows)) {
            return yield* Effect.fail(
              new FixFailed({
                message: say({
                  en: `${adapter.service} answered something Quai can't read`,
                  fr: `${adapter.service} a répondu quelque chose que Quai ne sait pas lire`
                })
              })
            )
          }
          return {
            downloadId: target.downloadId,
            rows: rows.value.filter((row) => row.path !== undefined && row.path !== "")
          }
        })

      const importPreview = <T extends MediaTarget>(adapter: MediaFixes<T>, target: QueuedOf<T>) =>
        Effect.gen(function*() {
          const files = (yield* importRows(adapter, target)).rows.map(adapter.importFile)
          const episodes = files.some((file) => file.needsEpisodes) ? yield* adapter.choices(reads, target) : []
          return { files, episodes: [...episodes] }
        })

      const importDownload = <T extends MediaTarget>(
        adapter: MediaFixes<T>,
        target: QueuedOf<T>,
        assignments: ImportAssignments
      ) =>
        Effect.gen(function*() {
          const { downloadId, rows } = yield* importRows(adapter, target)
          const choices = rows.length > 0 && assignments.length > 0 ? yield* adapter.choices(reads, target) : []
          const files = yield* Effect.fromResult(
            importFiles(adapter, { target, downloadId, rows, assignments, choices })
          )
          yield* write(
            libraryServiceNamed(adapter.service).command({ name: "ManualImport", importMode: "auto", files })
          )
        })

      /** What a No source fix misses: what an interactive search looks for, with how to run it. */
      const wantedBy = ({ target }: Detected) =>
        (target.kind === "movie" || target.kind === "series") && target._tag === "Missing"
          ? Effect.succeed(target)
          : Effect.fail(new InvalidFix({ message: say({ en: "nothing to search for", fr: "rien à rechercher" }) }))
      const searcher = { reads, failed: (message: string) => new FixFailed({ message }) }

      const notADownload = say({ en: "not a download", fr: "pas un téléchargement" })

      /** Disable or enable a ratio fix's tracker, in the journal with how it went. */
      const onTracker = (id: string, action: "disable" | "enable", what: string) =>
        Effect.gen(function*() {
          const found = yield* offering(id, action)
          if (found.target.kind !== "tracker") {
            return yield* Effect.fail(new InvalidFix({ message: say({ en: "not a tracker", fr: "pas un tracker" }) }))
          }
          const { tracker } = found.target
          yield* acted(
            action,
            what,
            found,
            setIndexerEnabled(
              { reads, documents },
              tracker,
              action === "enable",
              (message) => new FixFailed({ message })
            )
          )
        })

      /** An action on a problem, in the journal with how it went: "Removed the download: Dune". */
      const acted = <A, E>(kind: string, what: string, found: Detected, effect: Effect.Effect<A, E>) =>
        journal.outcome({
          level: "info",
          source: found.fix.service,
          kind: `fix.${kind}`,
          text: say({ en: `${what}: ${found.fix.title}`, fr: `${what}\u00a0: ${found.fix.title}` }),
          title: found.fix.title
        }, effect)

      return {
        settings,
        saveSettings: (next) => changing(saveSettings(next)),
        list,
        workedOut,
        listedOf: (workedOut) =>
          Effect.map(
            shownOf(workedOut),
            ({ list }) => new Set([...list.items, ...list.letGo ?? []].map((fix) => fix.id))
          ),
        check,

        remove: (id, blocklist) =>
          changing(Effect.flatMap(
            offering(id, "remove"),
            (found) =>
              acted(
                "remove",
                blocklist
                  ? say({ en: "Removed and blocklisted the download", fr: "Téléchargement retiré et bloqué" })
                  : say({ en: "Removed the download", fr: "Téléchargement retiré" }),
                found,
                onMedia(found, notADownload, (adapter, target) =>
                  isQueued(target)
                    // Never a new search: a blocklisted release is only replaced when the *arr looks again on its own.
                    ? Effect.asVoid(write(libraryServiceNamed(adapter.service).unqueue(target.queueId, { blocklist })))
                    : undefined)
              )
          )),

        importPreview: (id) =>
          Effect.flatMap(
            offering(id, "importAnyway"),
            (found) =>
              onMedia(found, notADownload, (adapter, target) =>
                isQueued(target) ? importPreview(adapter, target) : undefined)
          ),

        importDownload: (id, assignments) =>
          changing(Effect.flatMap(
            offering(id, "importAnyway"),
            (found) =>
              acted(
                "import",
                say({ en: "Imported the download anyway", fr: "Téléchargement importé quand même" }),
                found,
                onMedia(
                  found,
                  notADownload,
                  (adapter, target) => isQueued(target) ? importDownload(adapter, target, assignments) : undefined
                )
              )
          )),

        keep: (id) =>
          changing(Effect.gen(function*() {
            const found = yield* offering(id, "keep")
            const { target } = found
            switch (target.kind) {
              case "deletion":
                return yield* acted(
                  "keep",
                  say({
                    en: `Kept, ${journalSourceNames[target.service]} won't delete it`,
                    fr: `Gardé, ${journalSourceNames[target.service]} ne le supprimera pas`
                  }),
                  found,
                  target.service === "maintainerr" ? excludeFromRules(target) : Effect.asVoid(
                    write({
                      service: "reclaimerr",
                      method: "POST",
                      path: protectPath(target.deletionId),
                      body: { reason: protectReason }
                    })
                  )
                )
              case "removal":
                return yield* acted(
                  "keep",
                  say({ en: "Kept, Cleanuparr won't remove it", fr: "Gardé, Cleanuparr ne le retirera pas" }),
                  found,
                  exclude(target)
                )
              case "movie":
              case "series":
                return yield* Effect.fail(
                  new InvalidFix({ message: say({ en: "nothing to keep", fr: "rien à garder" }) })
                )
            }
          })),

        letGo: (id) =>
          changing(Effect.gen(function*() {
            const found = yield* offering(id, "letGo")
            const at = yield* Clock.currentTimeMillis
            yield* acted(
              "letGo",
              say({ en: "Let go", fr: "Laissé faire" }),
              found,
              Effect.mapError(documents.put(letGoKey(id), { at }), toOffline)
            )
          })),

        letGoAhead: (id) =>
          changing(Effect.flatMap(
            Clock.currentTimeMillis,
            (at) => Effect.mapError(documents.put(letGoKey(id), { at }), toOffline)
          )),

        ignoreAndWait: (id, days) =>
          changing(Effect.gen(function*() {
            const found = yield* offering(id, "ignoreAndWait")
            const at = yield* Clock.currentTimeMillis
            yield* acted(
              "ignoreAndWait",
              days === undefined
                ? say({
                  en: "Ignored until a release is grabbed",
                  fr: "Ignoré jusqu'à ce qu'une release soit récupérée"
                })
                : sayCount(days, {
                  en: ["Ignored for 1 day", `Ignored for ${days} days`],
                  fr: [`Ignoré pendant ${days} jour`, `Ignoré pendant ${days} jours`]
                }),
              found,
              Effect.mapError(
                documents.put(ignoredKey(id), days === undefined ? { at } : { at, until: at + days * 24 * 3600_000 }),
                toOffline
              )
            )
          })),

        monitor: (id, seasons) =>
          changing(Effect.flatMap(
            offering(id, "monitor"),
            (found) =>
              acted(
                "monitor",
                say({ en: "Monitored and searched for", fr: "Surveillé et recherché" }),
                found,
                onMedia(found, say({ en: "nothing to monitor", fr: "rien à surveiller" }), (adapter, target) =>
                  isNotMonitored(target)
                    // One after the other: the search only looks for monitored titles.
                    ? Effect.flatMap(
                      Effect.fromResult(adapter.monitor(target, seasons)),
                      (calls) =>
                        Effect.forEach(calls, (call) => write(call), { discard: true })
                    )
                    : undefined)
              )
          )),

        deleteTitle: (id) =>
          changes.changing(
            "titleDeleted",
            Effect.flatMap(
              offering(id, "delete"),
              (found) =>
                acted(
                  "delete",
                  say({ en: "Deleted, its files left on disk", fr: "Supprimé, ses fichiers laissés sur le disque" }),
                  found,
                  onMedia(found, say({ en: "nothing to delete", fr: "rien à supprimer" }), (adapter, target) =>
                    isNotMonitored(target)
                      ? Effect.forEach(adapter.delete(target), (call) => write(call), { discard: true })
                      : undefined)
                )
            )
          ),

        releases: (id) =>
          offering(id, "searchReleases").pipe(
            Effect.flatMap(wantedBy),
            Effect.flatMap((wanted) => searchReleases(searcher, wanted))
          ),

        disable: (id) =>
          changes.changing(
            "trackerSwitched",
            onTracker(
              id,
              "disable",
              say({ en: "Disabled in Prowlarr for its ratio", fr: "Désactivé dans Prowlarr pour son ratio" })
            )
          ),
        enable: (id) =>
          changes.changing(
            "trackerSwitched",
            onTracker(id, "enable", say({ en: "Enabled again in Prowlarr", fr: "Réactivé dans Prowlarr" }))
          ),

        grab: (id, release) =>
          changes.changing(
            "releaseGrabbed",
            // Still without a file now: a title that got one in the meantime is no longer a problem (404).
            Effect.flatMap(offering(id, "searchReleases"), (found) =>
              acted(
                "grab",
                say({ en: "Grabbed a release", fr: "Release récupérée" }),
                found,
                Effect.flatMap(wantedBy(found), (wanted) => grabRelease(searcher, wanted, release))
              ))
          )
      } satisfies Fixes["Service"]
    })
  )

  /** Worked out at once, then every 2 minutes (`workedOutEveryMs`), whether an iPhone wants it notified or not. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(Fixes), ({ check }) => atItsOwnPace("fixes", workedOutEveryMs, check))
  ).pipe(Layer.provideMerge(Fixes.layerWithoutLoop))
}
