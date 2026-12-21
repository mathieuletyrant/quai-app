import { describe, expect, it } from "@effect/vitest"
import { delugeClient } from "@quai/domain/integrations/deluge.ts"
import {
  canRemove,
  downloadClientIntegrations,
  downloadClients,
  downloadClientsOf,
  downloadProgress,
  makePresence
} from "@quai/domain/integrations/downloadClients.ts"
import type { WatchContext } from "@quai/domain/integrations/Integration.ts"
import { transmissionClient } from "@quai/domain/integrations/transmission.ts"
import { transfersOf } from "@quai/domain/services/Transfers.ts"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { fixture } from "../fixtures.ts"
import { activity, ctx, dune } from "./clients.ts"

describe("the home's download clients", () => {
  it("every one Quai Home reaches, in the order Quai names them; none without", () => {
    expect(downloadClientsOf(["radarr", "transmission"])).toEqual([downloadClients.transmission])
    expect(downloadClientsOf(["rtorrent", "deluge", "qbittorrent"])).toEqual([
      downloadClients.qbittorrent,
      downloadClients.deluge,
      downloadClients.rtorrent
    ])
    expect(downloadClientsOf(["radarr", "sonarr"])).toEqual([])
  })

  it("those Free up space removes from: not rTorrent, which deletes no file", () => {
    expect(
      downloadClientsOf(["qbittorrent", "transmission", "deluge", "rtorrent"]).filter(canRemove).map((client) =>
        client.service
      )
    ).toEqual(["qbittorrent", "transmission", "deluge"])
  })
})

describe("a download, looked for in every client", () => {
  const both: WatchContext["services"] = ["transmission", "deluge"]
  const gone = "deadbeef"
  const inTransmission = JSON.stringify(fixture("transmission/torrent-get-progress.json"))
  const inDeluge = JSON.stringify(fixture("deluge/torrents-status-progress.json"))
  const noneInTransmission = JSON.stringify({ arguments: { torrents: [] }, result: "success" })
  const noneInDeluge = JSON.stringify({ result: {}, error: null, id: 1 })

  /** The two clients of one home, sharing what each said. */
  const home = (running: ReadonlyArray<string>, services = both) => {
    const presence = makePresence()
    const context = ctx(running.map(activity), services)
    const watcherOf = (client: typeof transmissionClient | typeof delugeClient) => {
      const watcher = downloadProgress(client, presence).watcher!
      const [watch] = watcher.watches(ctx(running.map(activity), [client.service]))
      return {
        read: (body: string, status = 200) =>
          Effect.map(
            watcher.read({ watch: watch!, status, body }, context),
            (events) => events.map((event) => [event.type, event.downloadId])
          ),
        failed: watcher.failed!(watch!, "unreachable", context)
      }
    }
    return { transmission: watcherOf(transmissionClient), deluge: watcherOf(delugeClient) }
  }

  it.effect("each client reached is asked; the one that has it says its progress, the other nothing of it", () =>
    Effect.gen(function*() {
      const { deluge, transmission } = home([dune])
      yield* TestClock.adjust("5 minutes")
      expect(yield* transmission.read(noneInTransmission)).toEqual([])
      expect(yield* deluge.read(inDeluge)).toEqual([["download.progress", dune]])
      // Still nothing from the client that never had it: the other has it.
      expect(yield* transmission.read(noneInTransmission)).toEqual([])
    }))

  it.effect("removed once no client has it, each having answered about it", () =>
    Effect.gen(function*() {
      const { deluge, transmission } = home([dune, gone])
      yield* TestClock.adjust("5 minutes")
      // Deluge hasn't answered yet: Transmission alone can't say it is gone.
      expect(yield* transmission.read(inTransmission)).toEqual([["download.progress", dune], [
        "download.progress",
        "c126d57d4aa3ef5f6e38df0b83de4732aa6b6c11"
      ]])
      expect(yield* deluge.read(inDeluge)).toEqual([["download.progress", dune], ["download.removed", gone]])
      expect((yield* transmission.read(inTransmission)).at(-1)).toEqual(["download.removed", gone])
    }))

  it.effect("a client that stops answering says nothing: nothing is removed until it answers again", () =>
    Effect.gen(function*() {
      const { deluge, transmission } = home([gone])
      yield* TestClock.adjust("5 minutes")
      yield* deluge.read(noneInDeluge)
      expect(yield* transmission.read(noneInTransmission)).toEqual([["download.removed", gone]])
      // Deluge unreachable, then answering what Quai can't read: its last word is forgotten each time.
      expect(yield* deluge.failed).toEqual([])
      expect(yield* transmission.read(noneInTransmission)).toEqual([])
      yield* deluge.read(noneInDeluge)
      expect(yield* deluge.read("<html>", 502)).toEqual([])
      expect(yield* transmission.read(noneInTransmission)).toEqual([])
      expect(yield* deluge.read(noneInDeluge)).toEqual([["download.removed", gone]])
    }))

  it.effect("a client's answer about other downloads doesn't count for one it wasn't asked about", () =>
    Effect.gen(function*() {
      const presence = makePresence()
      presence.answered("deluge", [dune], [])
      presence.answered("transmission", [dune, gone], [])
      const clients = downloadClientsOf(both)
      expect([presence.inNone(dune, clients), presence.inNone(gone, clients)]).toEqual([true, false])
      // A client no longer reached isn't waited for.
      expect(presence.inNone(gone, downloadClientsOf(["transmission"]))).toBe(true)
      yield* Effect.void
    }))

  it.effect("the clients of one home share what they said; a home with one client is as before", () =>
    Effect.gen(function*() {
      const integrations = yield* downloadClientIntegrations()
      const context = ctx([activity(gone)], both)
      const read = (service: string, body: string) => {
        const watcher = integrations.find((integration) =>
          integration.service === service && integration.watcher !== undefined
        )!.watcher!
        return watcher.read({ watch: watcher.watches(context)[0]!, status: 200, body }, context)
      }
      yield* TestClock.adjust("5 minutes")
      expect(yield* read("transmission", noneInTransmission)).toEqual([])
      expect((yield* read("deluge", noneInDeluge)).map((event) => event.type)).toEqual(["download.removed"])
      const alone = home([gone], ["deluge"])
      expect(yield* alone.deluge.read(noneInDeluge)).toEqual([["download.removed", gone]])
    }))
})

describe("the Transfers tile, with several download clients", () => {
  const transfer = (down: number, up: number) => Option.some({ dl_info_speed: down, up_info_speed: up })

  it("their speeds together; one that didn't answer is named, and counts for nothing", () => {
    expect(transfersOf([
      [downloadClients.qbittorrent, transfer(10_000_000, 1_000_000)],
      [downloadClients.deluge, transfer(2_400_000, 2_000)],
      [downloadClients.rtorrent, Option.none()]
    ])).toEqual({ speeds: { down: 12_400_000, up: 1_002_000 }, notAnswering: ["rtorrent"] })
  })

  it("one client: its own; idle: zeros; none answered: no speeds; no client: nothing", () => {
    expect(transfersOf([[downloadClients.transmission, transfer(12_400_000, 3000)]])).toEqual({
      speeds: { down: 12_400_000, up: 3000 },
      notAnswering: []
    })
    expect(transfersOf([[downloadClients.qbittorrent, transfer(0, 0)]])).toEqual({
      speeds: { down: 0, up: 0 },
      notAnswering: []
    })
    expect(transfersOf([[downloadClients.qbittorrent, Option.none()], [downloadClients.deluge, Option.none()]]))
      .toEqual({ notAnswering: ["qbittorrent", "deluge"] })
    expect(transfersOf([])).toEqual({ notAnswering: [] })
  })
})
