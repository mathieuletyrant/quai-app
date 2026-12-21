import { HomeOffline, type Transfers as TransfersRead } from "@quai/api"
import { Context, Effect, Layer, Option } from "effect"
import { HomeLink, offlineMessage } from "../home/HomeLink.ts"
import { answerKeptMs, AnswersKeptFor, HomeReads } from "../home/HomeReads.ts"
import type { DownloadClient, Transfer } from "../integrations/downloadClient.ts"
import { downloadClientsOf } from "../integrations/downloadClients.ts"

/**
 * The download clients' speeds as one: those that answered added up, and the ones that didn't by
 * name. No speeds when none answered.
 */
export const transfersOf = (
  said: ReadonlyArray<readonly [DownloadClient, Option.Option<Transfer>]>
): TransfersRead => {
  const answered = said.flatMap(([, transfer]) => Option.toArray(transfer))
  const notAnswering = said.filter(([, transfer]) => Option.isNone(transfer)).map(([client]) => client.service)
  if (answered.length === 0) return { notAnswering }
  return {
    speeds: {
      down: answered.reduce((total, transfer) => total + transfer.dl_info_speed, 0),
      up: answered.reduce((total, transfer) => total + transfer.up_info_speed, 0)
    },
    notAnswering
  }
}

/** The Home's Transfers tile (GLOSSARY): what the home's download clients take and send now. */
export class Transfers extends Context.Service<Transfers, {
  readonly read: Effect.Effect<TransfersRead, HomeOffline>
}>()("quai/Transfers") {
  static readonly layer = Layer.effect(
    Transfers,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink

      const read = Effect.gen(function*() {
        const home = yield* link.home
        if (Option.isNone(home)) return yield* Effect.fail(new HomeOffline({ message: offlineMessage }))
        const said = yield* Effect.forEach(
          downloadClientsOf(home.value.services),
          (client) => Effect.map(reads.read(client.transferRead), (transfer) => [client, transfer] as const),
          { concurrency: "unbounded" }
        )
        return transfersOf(said)
        // The app follows the tile: a speed of a minute ago, as a screen may be shown, would stand still.
      }).pipe(Effect.provideService(AnswersKeptFor, answerKeptMs))

      return { read }
    })
  )
}
