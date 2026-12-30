/**
 * Taking torrents out of the download clients that have them, with their files: what Free up space
 * and Delete ask for.
 */
import { Effect } from "effect"
import type { HomeReads } from "../home/HomeReads.ts"
import { canRemove, type FreeingClient, type SeedingClient } from "../integrations/downloadClients.ts"
import type { FinishedTorrents } from "./FinishedTorrents.ts"

/**
 * The download clients that have each finished torrent: one, unless two were given the same torrent.
 * Kept in memory only.
 */
export class Owners {
  /** By lowercase hash. */
  private readonly clientsByHash: ReadonlyMap<string, ReadonlyArray<{ readonly client: SeedingClient }>>

  constructor(finishedTorrents: FinishedTorrents) {
    this.clientsByHash = Map.groupBy(
      finishedTorrents.answered.flatMap(({ answer, client }) =>
        answer.map((torrent) => ({ client, hash: torrent.hash.toLowerCase() }))
      ),
      ({ hash }) => hash
    )
  }

  /** The clients to take a torrent out of; undefined when one that has it can't remove with the files. */
  removersOf(hash: string): ReadonlyArray<SeedingClient & FreeingClient> | undefined {
    const owners = this.clientsByHash.get(hash.toLowerCase()) ?? []
    const removing = owners.flatMap(({ client }) => canRemove(client) ? [client] : [])
    return owners.length > 0 && removing.length === owners.length ? removing : undefined
  }

  /** What each client is asked to remove of these torrents, each once; one that can't be removed is in none. */
  removalsOf(hashes: ReadonlyArray<string>): ReadonlyArray<TorrentRemoval> {
    const removals = [...new Set(hashes)].flatMap((hash) =>
      (this.removersOf(hash) ?? []).map((client) => ({ client, hash }))
    )
    return [...Map.groupBy(removals, ({ client }) => client)]
      .map(([client, clientRemovals]) => ({ client, hashes: clientRemovals.map(({ hash }) => hash) }))
  }
}

/** The torrents one client is asked to remove, by hash. */
export interface TorrentRemoval {
  readonly client: SeedingClient & FreeingClient
  readonly hashes: ReadonlyArray<string>
}

/** Takes these torrents out of one client with their files; `refused` with why, in its words. */
export const removeWithFiles = <E>(
  reads: HomeReads["Service"],
  client: FreeingClient,
  hashes: ReadonlyArray<string>,
  refused: (message: string) => E
) =>
  Effect.flatMap(reads.write(client.removal.call(hashes), refused), (answer) => {
    const refusal = client.removal.refusal(answer)
    return refusal === undefined ? Effect.void : Effect.fail(refused(refusal))
  })
