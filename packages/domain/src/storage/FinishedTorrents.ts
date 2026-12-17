import { Effect, type Option } from "effect"
import type { HomeReads } from "../home/HomeReads.ts"
import type { DownloadClient, FinishedTorrent } from "../integrations/downloadClient.ts"

/** What each client answered: None, it didn't. */
export type Finished = ReadonlyArray<
  { readonly client: DownloadClient; readonly torrents: Option.Option<ReadonlyArray<FinishedTorrent>> }
>

/** Each of these download clients, asked its finished torrents. */
export const readFinished = (reads: HomeReads["Service"], clients: ReadonlyArray<DownloadClient>) =>
  Effect.forEach(
    clients,
    (client) => Effect.map(reads.read(client.seeding.finishedRead), (torrents) => ({ client, torrents })),
    { concurrency: "unbounded" }
  )
