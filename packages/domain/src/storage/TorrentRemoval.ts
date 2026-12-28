/**
 * Taking torrents out of the download clients that have them, with their files: what Free up space
 * and Delete ask for.
 */
import { Effect, Option } from "effect"
import type { HomeReads } from "../home/HomeReads.ts"
import { canRemove, type FreeingClient, type SeedingClient, seedingClients } from "../integrations/downloadClients.ts"
import type { Finished } from "./FinishedTorrents.ts"

/** The download clients that have each finished torrent, by lowercase hash: one, unless two were given the same torrent. */
export type Owners = ReadonlyMap<string, ReadonlyArray<SeedingClient>>
export const noOwner: Owners = new Map()

export const ownersOf = (finished: Finished): Owners => {
  const owners = new Map<string, Array<SeedingClient>>()
  for (const { client, torrents } of finished) {
    for (const torrent of Option.getOrElse(torrents, () => [])) {
      const hash = torrent.hash.toLowerCase()
      owners.set(hash, [...(owners.get(hash) ?? []), seedingClients[client]])
    }
  }
  return owners
}

/** The clients to take a torrent out of; undefined when one that has it can't remove with the files. */
export const removersOf = (
  owners: Owners,
  hash: string
): ReadonlyArray<SeedingClient & FreeingClient> | undefined => {
  const clients = owners.get(hash.toLowerCase()) ?? []
  const removing = clients.flatMap((client) => canRemove(client) ? [client] : [])
  return clients.length > 0 && removing.length === clients.length ? removing : undefined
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
