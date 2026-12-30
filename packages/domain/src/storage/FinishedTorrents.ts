import { Option } from "effect"
import { ClientAnswers } from "../integrations/ClientAnswers.ts"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"
import type { SeedingClient } from "../integrations/downloadClients.ts"

/** The finished torrents of the home's download clients, as each answered. */
export class FinishedTorrents extends ClientAnswers<ReadonlyArray<FinishedTorrent>, SeedingClient> {
  /** Those of the clients that answered. A silent one may seed the very files another's torrent does: see `all`. */
  get torrents(): ReadonlyArray<FinishedTorrent> {
    return this.answered.flatMap(({ answer }) => answer)
  }

  /** Every client's; none while one of them didn't answer: Quai can't be sure. */
  get all(): Option.Option<ReadonlyArray<FinishedTorrent>> {
    return this.silent.length > 0 ? Option.none() : Option.some(this.torrents)
  }
}
