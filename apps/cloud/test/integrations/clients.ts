import { defaultAlertSettings } from "@quai/api"
import type { Activity } from "@quai/domain/flows/Engine.ts"
import type { DownloadClient } from "@quai/domain/integrations/downloadClient.ts"
import {
  type ClientInstance,
  downloadClientsOf,
  downloadProgress,
  finishedWatchId,
  makePresence,
  torrentsWatchId
} from "@quai/domain/integrations/downloadClients.ts"
import type { WatchContext } from "@quai/domain/integrations/Integration.ts"
import { Effect } from "effect"
import { download } from "../flows/helpers.ts"

/** A download client as the home's only one: its first instance, under Quai's own name. */
export const alone = <C extends DownloadClient>(client: C) =>
  downloadClientsOf({ services: [client.service] })[0] as ClientInstance & C

/** The two torrents every client's fixtures were recorded with. */
export const dune = "8bb0fb90441a2c49557697a3f0b5ebf949cd540e"
export const andor = "c126d57d4aa3ef5f6e38df0b83de4732aa6b6c11"

/** A download followed, by the id Radarr or Sonarr gave it. */
export const activity = (downloadId: string): Activity => ({
  key: `download|${downloadId}`,
  flowId: "download",
  subjectKey: `movie:${downloadId}`,
  title: "Dune",
  stepIndex: 1,
  tone: "active",
  values: {},
  downloadId,
  lookup: null,
  enteredAt: 0,
  movedAt: 0,
  lastEventAt: 0,
  endedAt: null,
  pushedAt: 0,
  pushedFingerprint: null
})

/**
 * A client's watches of the downloads followed in a home, each read as the events its answer makes:
 * the list it has them in, and where they are once taken, for a client that moves them (`after`).
 */
export const followed = (
  client: DownloadClient,
  running: ReadonlyArray<string>,
  services: WatchContext["services"] = [client.service],
  presence = makePresence()
) => {
  const context = ctx(running.map(activity), services)
  const watcher = downloadProgress(client.service, presence).watcher!
  const watches = watcher.watches(context)
  const read = (id: string) => (answer: string, status = 200) =>
    Effect.map(
      watcher.read({ watch: watches.find((watch) => watch.id === id)!, status, body: answer }, context),
      (events) => events.map((event) => [event.type, event.downloadId, event.values])
    )
  return {
    watches,
    presence,
    queue: read(torrentsWatchId(client.service)),
    after: read(finishedWatchId(client.service)),
    tick: Effect.map(watcher.tick!(context), (events) => events.map((event) => [event.type, event.downloadId]))
  }
}

/** What a watcher is asked with: the downloads followed, the services the home reaches. */
export const ctx = (running: ReadonlyArray<Activity>, services: WatchContext["services"]): WatchContext => ({
  flows: [download],
  running,
  services,
  now: 0,
  timeZone: "UTC",
  alerts: defaultAlertSettings,
  gone: []
})
