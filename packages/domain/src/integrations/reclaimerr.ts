import { FixFailed, say, sayCount } from "@quai/api"
import { Cron, Effect, Option, Result, Schema } from "effect"
import type { Planned, PlannedDeletionService } from "../fixes/PlannedDeletion.ts"
import type { Read } from "../home/HomeReads.ts"
import { epochSeconds } from "./arr.ts"
import { episodeCode } from "./sonarr.ts"

/**
 * Reclaimerr (github.com/jessielw/Reclaimerr): rule-based cleanup for Jellyfin, Plex and Emby. Its
 * external API, `/api/v1`, takes a scoped bearer token (Settings > Integrations); Quai needs
 * `candidates:manage` (which grants `candidates:read`), `system:read` for its health check, and
 * `tasks:read` for when its deletion task runs.
 *
 * No events and no Live Activity action. Its planned deletions (`plannedDeletions`) are decided here
 * once, in the shape every service's are read in (`fixes/PlannedDeletion.ts`), and shown three ways: a fix on the To fix list, the Planned deletion alert
 * (`plannedDeletionAlert.ts`) and a row of Upcoming.
 */

/** The cleanup candidates, newest first. 200 is the API's largest page. */
export const candidatesPath = "/api/v1/candidates?page=1&per_page=200"

/** `CandidateStatusResponse` (backend/models/api_v1/candidates.py), only the fields Quai reads. */
const Candidate = Schema.Struct({
  id: Schema.Number,
  media_type: Schema.String,
  title: Schema.String,
  year: Schema.optional(Schema.NullOr(Schema.Number)),
  /** The title's TMDB id, a movie's or a series'. */
  tmdb_id: Schema.optional(Schema.NullOr(Schema.Number)),
  /** What goes: a movie, one of its versions, a series, a season, an episode. */
  scope: Schema.optional(Schema.NullOr(Schema.String)),
  season_number: Schema.optional(Schema.NullOr(Schema.Number)),
  /** What the files weigh. */
  size_bytes: Schema.optional(Schema.NullOr(Schema.Number)),
  /** The matched rules, in words: "Old and unwatched: Last watched over 365 days ago". */
  reason: Schema.String,
  delete_operation: Schema.optional(Schema.String),
  created_at: Schema.optional(Schema.String),
  /**
   * disabled (no rule deletes it on its own), scheduled, eligible (goes at the next run), postponed,
   * canceled, blocked (since 0.6.19: a protection or a pending request holds it, even one of another
   * season of its series when the candidate is the whole series).
   */
  auto_delete_state: Schema.String,
  auto_delete_eligible_at: Schema.optional(Schema.String),
  /** "protected", "pending_protection_request", "pending_delete_request". */
  blockers: Schema.optional(Schema.Array(Schema.String))
})
export type Candidate = typeof Candidate.Type

export const CandidatePage = Schema.Struct({ items: Schema.Array(Candidate) })

/** The candidates, as the To fix list, Upcoming and the Planned deletion alert's watch read them. */
export const candidatesRead: Read<typeof CandidatePage.Type> = {
  service: "reclaimerr",
  path: candidatesPath,
  schema: CandidatePage
}

/**
 * A candidate's reason, in words: what Reclaimerr found that a reader can weigh, `Watched 9 times ·
 * Not watched for 16 days`. Reclaimerr writes its rule's name, then each condition with what it found,
 * `Watched movies not revisited: Library matches any f137… (f137…), Never watched is false (9 views;
 * last watched 2026-11-04 21:35:11.102901), Days since watched > 15 (16)`. What only selects (a
 * library, a user, a season number) says nothing to the reader, nor does the rule's name once the
 * facts are there; a condition written in words is kept. Nothing to say in words: the rule's name.
 */
export const reasonSummary = (reason: string): string => {
  const colon = reason.indexOf(": ")
  const conditions = conditionsOf(colon < 0 ? reason : reason.slice(colon + 2))
  const facts = conditions.flatMap(factsOf)
  if (facts.length > 0) return facts.join(" · ")
  return colon < 0 ? reason : reason.slice(0, colon)
}

/** Conditions are separated by ", " or " | ", but never inside the parentheses of what was found. */
const conditionsOf = (text: string): ReadonlyArray<string> => {
  const parts: Array<string> = []
  let depth = 0
  let current = ""
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!
    if (character === "(") depth++
    if (character === ")") depth--
    const separator = depth === 0 && (text.startsWith(", ", index) || text.startsWith(" | ", index))
    if (separator) {
      parts.push(current.trim())
      current = ""
      index += text.startsWith(", ", index) ? 1 : 2
      continue
    }
    current += character
  }
  if (current.trim() !== "") parts.push(current.trim())
  return parts
}

const conditionPattern = /^(.+?) (is|is not|>|>=|<|<=|=|!=) (.+?) \((.+)\)$/

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** "16 days", "1 day": French counts 0 and 1 as one. */
const daysText = (found: string) => sayCount("reclaimerr.days", Number(found), { count: found })

/** "Days since watched > 15 (16)" → "Not watched for 16 days"; undefined for a span Quai can't word. */
const daysSince = (span: string, found: string): string | undefined => {
  const days = daysText(found)
  if (span === "watched") return say("reclaimerr.notWatchedFor", { days })
  if (span === "playback activity") return say("reclaimerr.noPlaybackFor", { days })
  if (span === "added") return say("reclaimerr.addedAgo", { days })
  return undefined
}

/** "Never watched is false (9 views; last watched …)" → "Watched 9 times"; "is true" → "Never watched". */
const viewsOf = (neverWatched: boolean, found: string): string => {
  const views = /^(\d+) views?/.exec(found)?.[1]
  if (neverWatched || views === "0") return say("reclaimerr.neverWatched")
  if (views === undefined) return say("reclaimerr.watched")
  if (views === "1") return say("reclaimerr.watchedOnce")
  return say("reclaimerr.watchedTimes", { views })
}

/**
 * What a condition found, in words, each starting with a capital: none for one that only selects
 * ("Library matches any …", "Season number > 0 (6)") or that Quai can't word; as Reclaimerr wrote it
 * when it is words already.
 */
const factsOf = (condition: string): ReadonlyArray<string> => {
  if (condition.startsWith("Fully watched by users ")) {
    return [say("reclaimerr.fullyWatched")]
  }
  const match = conditionPattern.exec(condition)
  if (match === null) return /\(.*\)| matches /.test(condition) ? [] : [capitalized(condition)]
  const [, label, operator, value, found] = match as unknown as [string, string, string, string, string]
  if (label.startsWith("Days since ")) {
    const fact = daysSince(label.slice("Days since ".length).toLowerCase(), found)
    return fact === undefined ? [] : [fact]
  }
  if (label === "Never watched") return [viewsOf((operator === "is") === (value === "true"), found)]
  if (label === "Rating") return [say("reclaimerr.rated", { found })]
  return []
}

/** Reclaimerr's task that deletes the candidates whose delay is over: once a day by default, at 02:00. */
export const deletionTaskPath = "/api/v1/tasks/delete_cleanup_candidates"

/** `TaskResponse` (backend/models/api_v1/tasks.py), only the fields Quai reads. */
const DeletionTask = Schema.Struct({
  enabled: Schema.Boolean,
  /** "cron", "interval" (seconds) or "manual". */
  schedule_type: Schema.String,
  schedule_value: Schema.String,
  next_run_at: Schema.optional(Schema.NullOr(Schema.String))
})
export type DeletionTask = typeof DeletionTask.Type

/** The deletion task, to tell when a candidate really goes. */
export const deletionTaskRead: Read<DeletionTask> = {
  service: "reclaimerr",
  path: deletionTaskPath,
  schema: DeletionTask
}

/** When a candidate goes: `exact` when the deletion task's schedule says it, else the earliest. */
export interface DeletionRun {
  readonly at: number
  readonly exact: boolean
}

/** The runs from `due` on of a cron whose next run is one of its own (Reclaimerr's clock in UTC). */
const cronRunFrom = (value: string, next: number, due: number): number | undefined => {
  const parsed = Cron.parse(value, "UTC")
  if (Result.isFailure(parsed) || !Cron.match(parsed.success, new Date(next * 1000))) return undefined
  return next >= due ? next : Math.floor(Cron.next(parsed.success, new Date(due * 1000 - 1000)).getTime() / 1000)
}

/** The runs from `due` on of an interval of a finite, positive number of seconds. */
const intervalRunFrom = (value: string, next: number, due: number): number | undefined => {
  const every = Number(value)
  if (!Number.isFinite(every) || every <= 0) return undefined
  return next >= due ? next : next + Math.ceil((due - next) / every) * every
}

/** The first run of the deletion task from `due` (epoch seconds) on, `next` being its next one. */
const runFrom = (task: DeletionTask, next: number, due: number): number | undefined => {
  if (task.schedule_type === "interval") return intervalRunFrom(task.schedule_value, next, due)
  return task.schedule_type === "cron" ? cronRunFrom(task.schedule_value, next, due) : undefined
}

/**
 * When Reclaimerr deletes a candidate whose delay ends at `due`: at the first run of its deletion task
 * from then on, not at `due` itself. None while the task is off: nothing then goes on its own. Without
 * the task (a key lacking `tasks:read`) or a schedule Quai can't follow, `due`
 * at the earliest.
 */
export const deletionRun = (due: number, task: DeletionTask | undefined): DeletionRun | undefined => {
  if (task === undefined) return { at: due, exact: false }
  if (!task.enabled || task.schedule_type === "manual") return undefined
  const next = epochSeconds(task.next_run_at ?? undefined)
  const at = next === undefined ? undefined : runFrom(task, next, due)
  return at === undefined ? { at: due, exact: false } : { at, exact: true }
}

/** The states in which Reclaimerr deletes the title on its own, at a known date. */
const deleting = new Set(["scheduled", "eligible", "postponed"])

/** A movie candidate is Radarr's; a series, a season or an episode is Sonarr's. */
const isMovie = (candidate: Candidate) => candidate.media_type === "movie"

/** How much of its title a candidate takes: Reclaimerr's `scope`, a movie's or a series' whole when it gives none. */
const scopeOf = (candidate: Candidate): Pick<Planned, "scope" | "seasonNumber"> => {
  const scope = candidate.scope ?? (isMovie(candidate) ? "movie" : "series")
  if (isMovie(candidate)) return { scope: scope === "movie" ? "whole" : scope === "version" ? "version" : "part" }
  const seasonNumber = candidate.season_number ?? undefined
  if (scope === "season" && seasonNumber !== undefined) return { scope: "season", seasonNumber }
  return { scope: ["series", "show", "tv"].includes(scope) ? "whole" : "part" }
}

/**
 * A candidate as a planned deletion: Reclaimerr deletes (or moves) it at `deletesAt` (epoch seconds,
 * its deletion task's run: `exact`, else the earliest; it may be past, then it goes at the next run).
 */
export const plannedOf = (
  candidate: Candidate,
  when: Pick<Planned, "deletesAt" | "exact" | "operation">
): Planned => ({
  ...when,
  service: "reclaimerr",
  id: candidate.id,
  title: candidate.title,
  year: candidate.year ?? undefined,
  tmdbId: candidate.tmdb_id ?? undefined,
  media: isMovie(candidate) ? "movie" : "series",
  ...scopeOf(candidate),
  sizeBytes: candidate.size_bytes ?? undefined,
  reason: reasonSummary(candidate.reason),
  since: epochSeconds(candidate.created_at)
})

/**
 * Every planned deletion: a deleting state, a known date, not protected, a deletion task that runs
 * (`deletionRun`). Soonest first.
 */
export const plannedDeletions = (
  candidates: ReadonlyArray<Candidate>,
  task: DeletionTask | undefined
): ReadonlyArray<Planned> =>
  candidates
    .flatMap((candidate): ReadonlyArray<Planned> => {
      const due = epochSeconds(candidate.auto_delete_eligible_at)
      if (
        !deleting.has(candidate.auto_delete_state) || due === undefined ||
        candidate.blockers?.includes("protected") === true
      ) return []
      const run = deletionRun(due, task)
      if (run === undefined) return []
      const operation = candidate.delete_operation === "move" ? "move" : "delete"
      return [plannedOf(candidate, { deletesAt: run.at, exact: run.exact, operation })]
    })
    .sort((left, right) => left.deletesAt - right.deletesAt)

/**
 * Its planned deletions, without a deletion task that didn't answer (`deletionRun`). Keep protects the
 * candidate's title for good: automatic and manual cleanup both skip it.
 */
export const reclaimerrPlannedDeletions: PlannedDeletionService = {
  service: "reclaimerr",
  planned: (reads) =>
    Effect.map(
      Effect.all([reads.read(candidatesRead), reads.read(deletionTaskRead)], { concurrency: "unbounded" }),
      ([candidates, task]) =>
        Option.map(candidates, (page) => plannedDeletions(page.items, Option.getOrUndefined(task)))
    ),
  keep: (reads, { deletionId }) =>
    Effect.asVoid(reads.write({
      service: "reclaimerr",
      method: "POST",
      path: `/api/v1/candidates/${deletionId}/protect`,
      body: { reason: "Kept from Quai" }
    }, (message) => new FixFailed({ message }))),
  answerRead: candidatesRead
}

// Gone: what Reclaimerr carried out, from its event feed.

/**
 * The feed's file events Gone reads: a title deleted, unmonitored in its *arr with its files deleted
 * (a rule's "unmonitor and delete": `candidate.unmonitored`), or moved elsewhere. An unmonitor that
 * keeps the files (`candidate.unmonitored_only`) gives nothing back: it isn't gone.
 */
export const fileEventTypes = ["candidate.deleted", "candidate.unmonitored", "candidate.moved"] as const
export type FileEventType = typeof fileEventTypes[number]

/**
 * `EventResponse` (models/api_v1/events.py) of a file event: its payload is `CandidateFileEvent`
 * (models/lifecycle_events.py), only the fields Quai reads. Its own `candidate_id` is always null for
 * these: the candidate is in the payload.
 */
const FileEvent = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  occurred_at: Schema.String,
  payload: Schema.Struct({
    action: Schema.optional(Schema.NullOr(Schema.String)),
    media_type: Schema.optional(Schema.NullOr(Schema.String)),
    /** The movie's or the series' title: a season or an episode is in its own fields. */
    title: Schema.optional(Schema.NullOr(Schema.String)),
    tmdb_id: Schema.optional(Schema.NullOr(Schema.Number)),
    candidate_id: Schema.optional(Schema.NullOr(Schema.Number)),
    season_number: Schema.optional(Schema.NullOr(Schema.Number)),
    episode_number: Schema.optional(Schema.NullOr(Schema.Number))
  })
})
export type FileEvent = typeof FileEvent.Type

/** The feed, oldest first: 200 is its largest page. */
const EventFeed = Schema.Struct({ items: Schema.Array(FileEvent) })

/** How far back the feed is read: the hour Gone notifies, and the hour it started in. */
const feedWindowMs = 3600_000

/**
 * The feed's events of one type since the start of the hour before `now`. The feed lists the oldest
 * first, so it is read from a recent point: the path changes once an hour, not at each read.
 */
export const fileEventsRead = (type: FileEventType, now: number): Read<typeof EventFeed.Type> => {
  const since = new Date(Math.floor((now - feedWindowMs) / feedWindowMs) * feedWindowMs).toISOString()
  return {
    service: "reclaimerr",
    path: `/api/v1/events?event_type=${type}&limit=200&occurred_after=${encodeURIComponent(since)}`,
    schema: EventFeed
  }
}

/** "Vampire Diaries S07", "Percy Jackson S03E04": a season or an episode after its series' title. */
export const fileEventTitle = (event: FileEvent): string => {
  const title = event.payload.title ?? "A title"
  const season = event.payload.season_number ?? undefined
  if (season === undefined) return title
  return `${title} ${episodeCode(season, event.payload.episode_number ?? undefined)}`
}

/**
 * The planned deletion a file event carried out, from the candidate as Reclaimerr last listed it
 * (`known`), else from the event: what space back is decided on. Its size is only known from the list.
 */
export const carriedOut = (event: FileEvent, known: Candidate | undefined, now: number): Planned => {
  const payload = event.payload
  const episode = payload.episode_number ?? undefined
  const season = payload.season_number ?? undefined
  const candidate: Candidate = known ?? {
    id: payload.candidate_id ?? 0,
    media_type: payload.media_type ?? "movie",
    title: fileEventTitle(event),
    tmdb_id: payload.tmdb_id ?? null,
    scope: episode !== undefined ? "episode" : season !== undefined ? "season" : payload.media_type ?? "movie",
    season_number: season ?? null,
    reason: "",
    auto_delete_state: "eligible"
  }
  return plannedOf(candidate, {
    deletesAt: Math.floor(now / 1000),
    exact: true,
    operation: event.type === "candidate.moved" ? "move" : "delete"
  })
}
