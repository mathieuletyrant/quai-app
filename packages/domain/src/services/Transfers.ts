import {
  type HomeOffline,
  type InstanceId,
  instanceName,
  isInstanceId,
  type JobPriorityChange,
  say,
  type Torrent,
  type TorrentAction,
  TorrentActionFailed,
  type TorrentCounts,
  type TorrentRef,
  type Torrents,
  type Transfers as TransfersRead
} from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { type CallRequest, HomeLink, linkedHome } from "../home/HomeLink.ts"
import { HomeReads, type Read } from "../home/HomeReads.ts"
import { ClientAnswers } from "../integrations/ClientAnswers.ts"
import {
  type DownloadClient,
  type ListedTorrent,
  torrentStateOf,
  type Transfer,
  unknownEta
} from "../integrations/downloadClient.ts"
import { canRemove, type ClientInstance, downloadClientsOf } from "../integrations/downloadClients.ts"
import { Journal } from "../journal/Journal.ts"
import { trackerHost } from "../storage/SeedingOnly.ts"
import { removeWithFiles } from "../storage/TorrentRemoval.ts"
import { TransferReadings } from "./TransferReadings.ts"

type TransferAction =
  | { readonly action: TorrentAction; readonly job: TorrentRef }
  | (JobPriorityChange & { readonly action: "priority" })

/** Temporary (docs/temporary-code.md): the ids of the instances that didn't answer, for an app that knows the first alone. */
interface SilentInstances {
  readonly silent: ReadonlyArray<InstanceId>
}

/**
 * The download clients' speeds as one: those that answered added up, and the ones that didn't by
 * name. No speeds when none answered.
 */
export const transfersOf = (
  answers: ClientAnswers<Transfer>
): TransfersRead => {
  const answered = answers.answered.map(({ answer }) => answer)
  const { unavailable, unavailableNames } = answers.notAnswering
  const silent = {
    notAnswering: unavailable,
    ...(unavailableNames === undefined ? {} : { notAnsweringNames: unavailableNames })
  }
  if (answered.length === 0) return silent
  return {
    speeds: {
      down: answered.reduce((total, transfer) => total + transfer.dl_info_speed, 0),
      up: answered.reduce((total, transfer) => total + transfer.up_info_speed, 0)
    },
    ...silent
  }
}

/**
 * How many torrents the download clients have, by what each does now (stopped: paused, or in
 * error): those of each client that listed them, counted together. None when no client did.
 */
export const countsOf = (
  answers: ClientAnswers<ReadonlyArray<ListedTorrent>>
): Option.Option<TorrentCounts> => {
  if (answers.answered.length === 0) return Option.none()
  const states = answers.answered.flatMap(({ answer }) => answer).map(torrentStateOf)
  const count = (...counted: ReadonlyArray<ReturnType<typeof torrentStateOf>>) =>
    states.filter((state) => counted.includes(state)).length
  return Option.some({
    downloading: count("downloading"),
    seeding: count("seeding"),
    stopped: count("paused", "error")
  })
}

const processing = (job: ListedTorrent) => job.jobStage !== undefined && job.jobStage !== "queued"

/** A client's torrent as Transfers lists it: its time left only while it downloads and the client can tell. */
export const torrentOf = (client: ClientInstance, torrent: ListedTorrent): Torrent => {
  const state = torrentStateOf(torrent)
  const tracker = trackerHost(torrent.tracker)
  const remains = state === "downloading" && torrent.eta >= 0 && torrent.eta < unknownEta
  return {
    hash: torrent.hash.toLowerCase(),
    name: torrent.name,
    client: client.service,
    instance: { id: client.id, name: client.name },
    state,
    progress: Math.min(1, Math.max(0, torrent.progress)),
    sizeBytes: torrent.size,
    down: torrent.dlspeed,
    up: torrent.upspeed,
    ...(remains ? { remainingSeconds: torrent.eta } : {}),
    ratio: torrent.ratio,
    ...(tracker === undefined ? {} : { tracker }),
    ...(torrent.added_on === undefined ? {} : { addedAt: torrent.added_on }),
    removable: !processing(torrent) && canRemove(client),
    ...(torrent.jobPriority === undefined || !client.priority ? {} : {
      priority: { current: torrent.jobPriority, choices: client.priority.levels.map((level) => level.name) }
    }),
    ...(torrent.jobStage === undefined ? {} : { jobStage: torrent.jobStage }),
    ...(torrent.stageProgress === undefined ? {} : { stageProgress: torrent.stageProgress })
  }
}

/**
 * The download clients' torrents as one list: those of each that answered, and the ones that didn't
 * by name.
 */
export const torrentsOf = (
  answers: ClientAnswers<ReadonlyArray<ListedTorrent>>
): Torrents => ({
  torrents: answers.answered.flatMap(({ answer, client }) => answer.map((torrent) => torrentOf(client, torrent))),
  ...answers.notAnswering
})

/**
 * Transfers (GLOSSARY): what the home's download clients take and send now and how many torrents
 * they have, for the Home's tile, and every torrent, for the screen it opens.
 */
export class Transfers extends Context.Service<Transfers, {
  readonly read: Effect.Effect<TransfersRead & SilentInstances, HomeOffline>
  readonly torrents: (jobStages: boolean) => Effect.Effect<Torrents & SilentInstances, HomeOffline>
  /**
   * Changes a job's priority, pauses a torrent, resumes it, or removes it with its files. Not found: a
   * torrent its client no longer has; failed: a client that isn't reached, that refused, or that
   * can't remove with the files.
   */
  readonly act: (
    change: TransferAction
  ) => Effect.Effect<void, HomeOffline | TorrentActionFailed | HttpApiError.NotFound>
}>()("quai/Transfers") {
  static readonly layer = Layer.effect(
    Transfers,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const journal = yield* Journal
      const readings = yield* TransferReadings

      /** What each of the home's download clients says to `read`, asked together; none for one that didn't answer. */
      const ask = <A>(read: (client: ClientInstance) => Read<A>) =>
        Effect.gen(function*() {
          const home = yield* linkedHome(link)
          return new ClientAnswers(
            yield* ClientAnswers.ask(downloadClientsOf(home), (client) => reads.read(read(client)))
          )
        })

      // A job moving to history between reads can appear twice. Read the queue first
      // and keep the later stage, matching ids only within this instance.
      const list = (client: ClientInstance, jobStages: boolean) =>
        Effect.gen(function*() {
          const answer = yield* reads.read(client.torrentsRead)
          if (!jobStages || !client.processingRead || Option.isNone(answer)) return { client, answer }
          const after = yield* reads.read(client.processingRead)
          if (Option.isNone(after)) {
            // The queue alone cannot rule out a job having moved on to processing.
            const jobs: ReadonlyArray<ListedTorrent> = answer.value.map(({ jobPriority: _priority, ...job }) => job)
            return { client, answer: Option.some(jobs), missing: { id: client.id, name: client.name } }
          }
          const jobs = new Map(answer.value.map((job) => [job.hash.toLowerCase(), job]))
          // Once processing ends, a kept queue mustn't offer actions on the same job again.
          if (after.value.some((job) => jobs.has(job.hash.toLowerCase()))) yield* reads.forget(client.id)
          for (const job of after.value) jobs.set(job.hash.toLowerCase(), job)
          return { client, answer: Option.some([...jobs.values()]) }
        })

      const torrents = (jobStages: boolean) =>
        Effect.gen(function*() {
          const clients = downloadClientsOf(yield* linkedHome(link))
          const answers = yield* Effect.forEach(clients, (client) => list(client, jobStages), {
            concurrency: "unbounded"
          })
          const missing = answers.flatMap(({ missing }) => missing ?? [])
          const listed = new ClientAnswers<ReadonlyArray<ListedTorrent>>(answers)
          return {
            ...torrentsOf(listed),
            silent: listed.silent.map((client) => client.id),
            ...(missing.length === 0 ? {} : { processingUnavailable: missing })
          }
        })

      const failed = (message: string) => new TorrentActionFailed({ message })

      /** The first of these calls the client takes; refused by all, the last one's refusal. */
      const firstTaken = (
        client: DownloadClient,
        calls: ReadonlyArray<CallRequest>
      ): Effect.Effect<void, HomeOffline | TorrentActionFailed> => {
        const [call, ...others] = calls
        if (call === undefined) return Effect.fail(failed(say("transfers.nothingToAsk")))
        const asked = Effect.flatMap(reads.write(call, failed), (answer) => {
          const refusal = client.pausing.refusal(answer)
          return refusal === undefined ? Effect.void : Effect.fail(failed(refusal))
        })
        return others.length === 0
          ? asked
          : Effect.catchTag(asked, "TorrentActionFailed", () => firstTaken(client, others))
      }

      const changePriority = (client: ClientInstance, job: ListedTorrent, change: JobPriorityChange) =>
        Effect.gen(function*() {
          const priority = client.priority
          const level = priority?.levels.find(({ name }) => name === change.to)
          const refused = () => failed(say("transfers.cannotChangePriority"))
          if (
            !priority || !level || change.job.instance !== client.id || job.jobPriority !== change.from ||
            change.from === change.to
          ) {
            return yield* Effect.fail(refused())
          }
          const answer = yield* reads.write(priority.call(job.hash, level.value), refused)
          if (!priority.accepted(answer)) return yield* Effect.fail(refused())
        })

      const act = (change: TransferAction) =>
        Effect.gen(function*() {
          const ref = change.job
          const id = ref.instance ?? ref.client
          const client = downloadClientsOf(yield* linkedHome(link)).find((each) =>
            each.id === id && each.service === ref.client
          )
          const name = client?.name ?? instanceName(isInstanceId(ref.instance) ? ref.instance : ref.client)
          if (client === undefined) return yield* Effect.fail(failed(say("transfers.notReached", { name })))
          const { answer: torrents } = yield* list(client, true)
          if (Option.isNone(torrents)) {
            return yield* Effect.fail(failed(say("transfers.didNotAnswer", { name })))
          }
          const hash = ref.hash.toLowerCase()
          const torrent = torrents.value.find((candidate) => candidate.hash.toLowerCase() === hash)
          if (torrent === undefined || processing(torrent)) return yield* Effect.fail(new HttpApiError.NotFound())
          if (change.action === "priority") {
            yield* changePriority(client, torrent, change)
          } else if (change.action === "remove") {
            if (!canRemove(client)) {
              return yield* Effect.fail(failed(say("transfers.cannotRemoveWithFiles", { name })))
            }
            yield* journal.outcome(
              {
                level: "info",
                source: client.service,
                kind: "transfers.remove",
                text: `${say("transfers.removedWithFiles", { name: torrent.name })}${client.journaled}`
              },
              removeWithFiles(reads, client, [torrent.hash], failed)
            )
          } else {
            yield* firstTaken(client, client.pausing[change.action]([torrent.hash]))
          }
          // What it does now is read anew: the list the app asks next says it.
          yield* reads.forget(client.id)
        })

      return {
        // The speeds and the torrents, asked together, and the hours kept: the tile says them all.
        read: Effect.map(
          Effect.all([ask((client) => client.transferRead), ask((client) => client.torrentsRead), readings.lastDay], {
            concurrency: "unbounded"
          }),
          ([speeds, listed, lastDay]) => ({
            ...transfersOf(speeds),
            silent: speeds.silent.map((client) => client.id),
            ...Option.match(countsOf(listed), { onNone: () => ({}), onSome: (counts) => ({ counts }) }),
            ...Option.match(lastDay, { onNone: () => ({}), onSome: (hours) => ({ hours }) })
          })
        ),
        torrents,
        act
      }
    })
  )
}
