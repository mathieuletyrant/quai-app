import { describe, expect, it } from "@effect/vitest"
import type { InstanceId } from "@quai/api"
import { seedingClientsOf } from "@quai/domain/integrations/downloadClients.ts"
import { FinishedTorrents } from "@quai/domain/storage/FinishedTorrents.ts"
import { Owners } from "@quai/domain/storage/TorrentRemoval.ts"
import { Option } from "effect"

const answerOf = (service: InstanceId, ...hashes: ReadonlyArray<string>) => ({
  client: seedingClientsOf({ services: [service] })[0]!,
  answer: Option.some(hashes.map((hash) => ({ hash })) as never)
})
const removalsBy = (owners: Owners, hashes: ReadonlyArray<string>) =>
  owners.removalsOf(hashes).map(({ client, hashes }) => [client.id, hashes])

describe("who takes a torrent out", () => {
  const owners = new Owners(
    new FinishedTorrents([
      answerOf("qbittorrent", "AAA", "bbb"),
      answerOf("deluge", "aaa", "ccc"),
      answerOf("rtorrent", "ccc", "ddd"),
      { client: seedingClientsOf({ services: ["transmission"] })[0]!, answer: Option.none() }
    ])
  )

  it("every client that has it, whatever the case of its hash", () => {
    expect(owners.removersOf("aAa")?.map((client) => client.id)).toEqual(["qbittorrent", "deluge"])
    expect(removalsBy(owners, ["bbb", "aaa", "bbb"])).toEqual([["qbittorrent", ["bbb", "aaa"]], ["deluge", ["aaa"]]])
  })

  it("nobody when one that has it can't remove with the files, or none has it", () => {
    expect(owners.removersOf("ccc")).toBeUndefined()
    expect(owners.removersOf("ddd")).toBeUndefined()
    expect(owners.removersOf("eee")).toBeUndefined()
    expect(removalsBy(owners, ["ccc", "ddd", "eee"])).toEqual([])
    expect(new Owners(new FinishedTorrents([])).removalsOf(["aaa"])).toEqual([])
  })
})
