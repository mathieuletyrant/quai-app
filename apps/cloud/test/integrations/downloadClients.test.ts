import { describe, expect, it } from "@effect/vitest"
import { inLanguage, type InstanceId } from "@quai/api"
import type { AlertState } from "@quai/domain/alerts/Alerts.ts"
import { ClientAnswers } from "@quai/domain/integrations/ClientAnswers.ts"
import { delugeClient } from "@quai/domain/integrations/deluge.ts"
import { type ListedTorrent, pausedByHand, torrentStateOf } from "@quai/domain/integrations/downloadClient.ts"
import {
  canRemove,
  downloadClientConnection,
  downloadClientIntegrations,
  downloadClients,
  downloadClientsOf,
  downloadProgress,
  makeConnectionState,
  makePresence,
  makeTakenOut,
  removedDetail,
  seedingClientsOf,
  type TakenOut,
  torrentsWatchId
} from "@quai/domain/integrations/downloadClients.ts"
import type { WatchContext } from "@quai/domain/integrations/Integration.ts"
import { transmissionClient } from "@quai/domain/integrations/transmission.ts"
import { torrentOf, torrentsOf, transfersOf } from "@quai/domain/services/Transfers.ts"
import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { fixture, fixtureText } from "../fixtures.ts"
import { activity, alone, ctx, dune } from "./clients.ts"

describe("the home's download clients", () => {
  it("every one Quai Home reaches, in the order Quai names them; none without", () => {
    expect(downloadClientsOf({ services: ["radarr", "transmission"] })).toEqual([alone(downloadClients.transmission)])
    expect(downloadClientsOf({ services: ["rtorrent", "deluge", "qbittorrent"] })).toEqual([
      alone(downloadClients.qbittorrent),
      alone(downloadClients.deluge),
      alone(downloadClients.rtorrent)
    ])
    expect(downloadClientsOf({ services: ["radarr", "sonarr"] })).toEqual([])
  })

  it("those Free up space removes from: not rTorrent, which deletes no file", () => {
    expect(
      seedingClientsOf({ services: ["qbittorrent", "transmission", "deluge", "rtorrent", "sabnzbd"] }).filter(canRemove)
        .map((
          client
        ) => client.service)
    ).toEqual(["qbittorrent", "transmission", "deluge"])
  })

  it("those whose finished torrents are read: the ones that seed, not SABnzbd", () => {
    expect(downloadClientsOf({ services: ["sabnzbd", "qbittorrent"] }).map((client) => client.service)).toEqual([
      "qbittorrent",
      "sabnzbd"
    ])
    expect(seedingClientsOf({ services: ["sabnzbd", "qbittorrent"] }).map((client) => client.service)).toEqual([
      "qbittorrent"
    ])
    expect(seedingClientsOf({ services: ["sabnzbd"] })).toEqual([])
  })
})

describe("a download, looked for in every client", () => {
  const both: WatchContext["services"] = ["transmission", "deluge"]
  const gone = "deadbeef".repeat(5)
  const inTransmission = JSON.stringify(fixture("transmission/torrent-get-progress.json"))
  const inDeluge = JSON.stringify(fixture("deluge/torrents-status-progress.json"))
  const noneInTransmission = JSON.stringify({ arguments: { torrents: [] }, result: "success" })
  const noneInDeluge = JSON.stringify({ result: {}, error: null, id: 1 })

  /** The two clients of one home, sharing what each said. */
  const home = (running: ReadonlyArray<string>, services = both) => {
    const presence = makePresence()
    const context = ctx(running.map(activity), services)
    const watcherOf = (client: typeof transmissionClient | typeof delugeClient) => {
      const watcher = downloadProgress(client.service, presence).watcher!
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
      presence.answered(torrentsWatchId("deluge"), [dune], [], 0)
      presence.answered(torrentsWatchId("transmission"), [dune, gone], [], 0)
      const clients = downloadClientsOf({ services: both })
      expect([presence.inNone(dune, clients, 0), presence.inNone(gone, clients, 0)]).toEqual([true, false])
      // A client no longer reached isn't waited for.
      expect(presence.inNone(gone, downloadClientsOf({ services: ["transmission"] }), 0)).toBe(true)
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

describe("a download, looked for in every instance of a client", () => {
  const gone = "deadbeef".repeat(5)
  const two: WatchContext["services"] = ["qbittorrent", "qbittorrent-2"]
  const home = (
    services = two,
    takenOut?: TakenOut,
    instances: WatchContext["instances"] = {},
    presence = makePresence()
  ) => {
    const context = { ...ctx([activity(gone)], services), instances }
    const watcher = downloadProgress("qbittorrent", presence, takenOut).watcher!
    const watches = watcher.watches(context)
    return {
      watches,
      read: (id: InstanceId, torrents: ReadonlyArray<object> = []) =>
        Effect.map(
          watcher.read({
            watch: watches.find((watch) => watch.id === torrentsWatchId(id))!,
            status: 200,
            body: JSON.stringify(torrents)
          }, context),
          (events) => events.map((event) => event.type)
        ),
      failed: (id: InstanceId) =>
        watcher.failed!(watches.find((watch) => watch.id === torrentsWatchId(id))!, "unreachable", context),
      tick: Effect.map(watcher.tick!(context), (events) => events.map((event) => event.type))
    }
  }

  it.effect("each instance is asked at its own; the one that has it says its progress", () =>
    Effect.gen(function*() {
      const { read, watches } = home()
      expect(watches.map((watch) => [watch.id, watch.service])).toEqual([
        ["qbittorrent:torrents", "qbittorrent"],
        ["qbittorrent-2:torrents", "qbittorrent-2"]
      ])
      yield* TestClock.adjust("5 minutes")
      const having = { hash: gone, progress: 0.5, dlspeed: 1, eta: 10, state: "downloading" }
      expect(yield* read("qbittorrent-2", [having])).toEqual(["download.progress"])
      expect(yield* read("qbittorrent")).toEqual([])
    }))

  it.effect("removed once neither has it, each having answered; not while one is silent", () =>
    Effect.gen(function*() {
      const { failed, read } = home()
      yield* TestClock.adjust("5 minutes")
      expect(yield* read("qbittorrent")).toEqual([])
      expect(yield* read("qbittorrent-2")).toEqual(["download.removed"])
      yield* failed("qbittorrent-2")
      expect(yield* read("qbittorrent")).toEqual([])
    }))

  it.effect("never because an instance was taken out of Quai: it may still have it", () =>
    Effect.gen(function*() {
      const kept = new Map<string, unknown>()
      const documents = {
        get: (key: string) => Effect.sync(() => Option.fromUndefinedOr(kept.get(key))),
        put: (key: string, value: unknown) => Effect.sync(() => void kept.set(key, value))
      }
      yield* home(two, makeTakenOut(documents)).tick
      yield* TestClock.adjust("5 minutes")
      // Quai Home restarted without the second in its variables: what it was reached with is remembered.
      const after = home(["qbittorrent"], makeTakenOut(documents))
      expect(yield* after.read("qbittorrent")).toEqual([])
      yield* TestClock.adjust("5 minutes")
      expect(yield* after.tick).toEqual([])
      // A home no instance ever left: gone is gone.
      const other = home(["qbittorrent"], makeTakenOut({ ...documents, get: () => Effect.succeed(Option.none()) }))
      expect(yield* other.read("qbittorrent")).toEqual(["download.removed"])
    }))

  it.effect("removed from the instance that has it, though another was taken out of Quai while it downloaded", () =>
    Effect.gen(function*() {
      const kept = new Map<string, unknown>()
      const takenOut = makeTakenOut({
        get: (key: string) => Effect.sync(() => Option.fromUndefinedOr(kept.get(key))),
        put: (key: string, value: unknown) => Effect.sync(() => void kept.set(key, value))
      })
      const presence = makePresence()
      const having = { hash: gone, progress: 0.5, dlspeed: 1, eta: 10, state: "downloading" }
      const before = home(two, takenOut, {}, presence)
      yield* before.read("qbittorrent", [having])
      yield* TestClock.adjust("5 minutes")
      const after = home(["qbittorrent"], takenOut, {}, presence)
      yield* after.tick
      // Seen only before the other left: not enough, it may have been there.
      expect(yield* after.read("qbittorrent")).toEqual([])
      yield* TestClock.adjust("5 seconds")
      expect(yield* after.read("qbittorrent", [having])).toEqual(["download.progress"])
      yield* TestClock.adjust("5 seconds")
      expect(yield* after.read("qbittorrent")).toEqual(["download.removed"])
    }))

  it.effect("never because its client is reached at another address: the one before may still have it", () =>
    Effect.gen(function*() {
      const kept = new Map<string, unknown>()
      const documents = {
        get: (key: string) => Effect.sync(() => Option.fromUndefinedOr(kept.get(key))),
        put: (key: string, value: unknown) => Effect.sync(() => void kept.set(key, value))
      }
      const at = (address: string) => home(["qbittorrent"], makeTakenOut(documents), { qbittorrent: { address } })
      yield* at("old:8080").tick
      yield* TestClock.adjust("5 minutes")
      expect(yield* at("new:8080").read("qbittorrent")).toEqual([])
    }))

  it.effect("each instance's connection is its own alert, under its name", () =>
    Effect.gen(function*() {
      const watcher = (yield* downloadClientConnection("qbittorrent")).alertWatcher!
      const context = { ...ctx([], two), instances: { "qbittorrent-2": { name: "Seedbox" } } }
      const watches = watcher.watches(context)
      expect(watches.map((watch) => [watch.id, watch.service])).toEqual([
        ["qbittorrent:connection", "qbittorrent"],
        ["qbittorrent-2:connection", "qbittorrent-2"]
      ])
      const read = (index: number, status: string) =>
        watcher.read(
          { watch: watches[index]!, status: 200, body: JSON.stringify({ connection_status: status }) },
          context
        )
      yield* read(0, "connected")
      const [going] = yield* read(1, "firewalled")
      expect(going?.raised.map((alert) => [alert.source, alert.instance, inLanguage(alert.title, "en")])).toEqual([
        ["qbittorrent", { id: "qbittorrent-2", name: "Seedbox" }, "Seedbox isn't connectable"]
      ])
    }))

  it.effect("one renamed while not connectable: still so, under its new name; one taken out leaves nothing behind", () =>
    Effect.gen(function*() {
      const watcher = (yield* downloadClientConnection("qbittorrent")).alertWatcher!
      const named = (name: string) => ({ ...ctx([], two), instances: { "qbittorrent-2": { name } } })
      const read = (context: ReturnType<typeof named>, status: string) =>
        watcher.read({
          watch: watcher.watches(context)[1]!,
          status: 200,
          body: JSON.stringify({ connection_status: status })
        }, context)
      const titles = (states: ReadonlyArray<AlertState>) =>
        states.flatMap(({ raised }) => raised.map(({ measure, title }) => [inLanguage(title, "en"), measure]))
      const since = { _tag: "NotConnectableSince", since: 0 }
      yield* read(named("Seedbox"), "firewalled")
      yield* TestClock.adjust("5 minutes")
      expect(titles(yield* watcher.tick!(named("Attic")))).toEqual([["Attic isn't connectable", since]])
      expect(titles(yield* read(named("Attic"), "firewalled"))).toEqual([["Attic isn't connectable", since]])
      // Taken out, then another under its number.
      expect(yield* watcher.tick!(ctx([], ["qbittorrent"]))).toEqual([])
      expect(titles(yield* watcher.tick!(named("Attic")))).toEqual([])
      expect(titles(yield* read(named("Attic"), "firewalled"))).toEqual([
        ["Attic isn't connectable", { _tag: "NotConnectableSince", since: 300_000 }]
      ])
    }))
})

describe("a download client's words, in French", () => {
  it("removed from the client; not connectable in a word of its own, its reason after it; no longer answering", () => {
    expect(inLanguage(removedDetail, "fr")).toBe("Retiré du client de téléchargement")
    const state = makeConnectionState(alone(delugeClient))
    const french = (text: string | undefined) => inLanguage(text ?? "", "fr")
    const [going] = state.observe("dht only", 1000, "Gluetun forwards no port.")[0]?.raised ?? []
    expect([going?.title, going?.detail, going?.over]).toEqual([
      "Deluge isn't connectable",
      "Deluge says it is dht only. Gluetun forwards no port.",
      "Deluge is connectable again"
    ])
    expect([going?.title, going?.detail, going?.over].map(french)).toEqual([
      "Deluge n'est pas connectable",
      "Deluge dit être «\u00a0dht only\u00a0». Gluetun forwards no port.",
      "Deluge est de nouveau connectable"
    ])
    const [silenced] = state.notAnswering()[0]?.raised ?? []
    expect(french(silenced?.over)).toBe("Deluge ne répond plus\u00a0: sa connexion n'est pas lue")
  })
})

describe("the Transfers tile, with several download clients", () => {
  const transfer = (down: number, up: number) => Option.some({ dl_info_speed: down, up_info_speed: up })

  it("their speeds together; one that didn't answer is named, and counts for nothing", () => {
    expect(transfersOf(
      new ClientAnswers([
        { client: alone(downloadClients.qbittorrent), answer: transfer(10_000_000, 1_000_000) },
        { client: alone(downloadClients.deluge), answer: transfer(2_400_000, 2_000) },
        { client: alone(downloadClients.rtorrent), answer: Option.none() }
      ])
    )).toEqual({ speeds: { down: 12_400_000, up: 1_002_000 }, notAnswering: ["rtorrent"] })
  })

  it("one client: its own; idle: zeros; none answered: no speeds; no client: nothing", () => {
    expect(
      transfersOf(
        new ClientAnswers([{ client: alone(downloadClients.transmission), answer: transfer(12_400_000, 3000) }])
      )
    ).toEqual({
      speeds: { down: 12_400_000, up: 3000 },
      notAnswering: []
    })
    expect(transfersOf(new ClientAnswers([{ client: alone(downloadClients.qbittorrent), answer: transfer(0, 0) }])))
      .toEqual({
        speeds: { down: 0, up: 0 },
        notAnswering: []
      })
    expect(
      transfersOf(
        new ClientAnswers([{ client: alone(downloadClients.qbittorrent), answer: Option.none() }, {
          client: alone(downloadClients.deluge),
          answer: Option.none()
        }])
      )
    )
      .toEqual({ notAnswering: ["qbittorrent", "deluge"] })
    expect(transfersOf(new ClientAnswers([]))).toEqual({ notAnswering: [] })
  })
})

describe("Transfers' torrents", () => {
  const listed = (change: Partial<ListedTorrent> = {}): ListedTorrent => ({
    hash: "ABCDEF",
    name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX",
    progress: 0.42,
    state: "downloading",
    size: 3_000_007,
    ratio: 0.01,
    dlspeed: 8_388_608,
    upspeed: 102_400,
    eta: 683,
    added_on: 1_797_320_710,
    tracker: "https://tracker.aurora.example/announce/abc123",
    ...change
  })

  it("what a torrent does now: stopped, unable to go on, else seeding once it has everything", () => {
    const state = (said: string, progress: number) => torrentStateOf({ state: said, progress })
    expect(state("downloading", 0.4)).toBe("downloading")
    // Queued, stalled or checked, it is still downloading or seeding.
    expect(state("stalledDL", 0)).toBe("downloading")
    expect(state("queuedUP", 1)).toBe("seeding")
    expect(state("uploading", 1)).toBe("seeding")
    expect(state("started", 1)).toBe("seeding")
    expect(state("pausedDL", 0.4)).toBe("paused")
    expect(state("stoppedUP", 1)).toBe("paused")
    expect(state("stopped", 1)).toBe("paused")
    expect(state(pausedByHand, 1)).toBe("paused")
    expect(state("error", 0.4)).toBe("error")
    expect(state("missingFiles", 1)).toBe("error")
  })

  it("a torrent as the app lists it: its hash in small letters, its tracker's host, its time left", () => {
    expect(torrentOf(alone(downloadClients.qbittorrent), listed())).toEqual({
      hash: "abcdef",
      name: "Dune.Part.Two.2024.1080p.WEB-DL-FLUX",
      client: "qbittorrent",
      instance: { id: "qbittorrent", name: "qBittorrent" },
      state: "downloading",
      progress: 0.42,
      sizeBytes: 3_000_007,
      down: 8_388_608,
      up: 102_400,
      remainingSeconds: 683,
      ratio: 0.01,
      tracker: "tracker.aurora.example",
      addedAt: 1_797_320_710,
      removable: true
    })
    // rTorrent deletes no file: its torrents can't be removed.
    expect(torrentOf(alone(downloadClients.rtorrent), listed()).removable).toBe(false)
  })

  it("no time left once it seeds, while paused, or when the client can't tell; no tracker when none works; no date when none is said", () => {
    const of = (change: Partial<ListedTorrent>) => torrentOf(alone(downloadClients.deluge), listed(change))
    expect(of({ progress: 1, state: "seeding", eta: 0 })).not.toHaveProperty("remainingSeconds")
    expect(of({ state: "paused" })).not.toHaveProperty("remainingSeconds")
    expect(of({ eta: 8_640_000 })).not.toHaveProperty("remainingSeconds")
    expect(of({ eta: -1 })).not.toHaveProperty("remainingSeconds")
    expect(of({ tracker: "" })).not.toHaveProperty("tracker")
    const { added_on: _, tracker: __, ...bare } = listed()
    expect(torrentOf(alone(downloadClients.deluge), bare)).not.toHaveProperty("addedAt")
    expect(torrentOf(alone(downloadClients.deluge), bare)).not.toHaveProperty("tracker")
    // A progress past its ends (a client's rounding) stays within them.
    expect(of({ progress: 1.0001 }).progress).toBe(1)
    expect(of({ progress: -0.1 }).progress).toBe(0)
  })

  it("several clients: their torrents one after the other; one that didn't answer is named", () => {
    const read = torrentsOf(
      new ClientAnswers([
        {
          client: alone(downloadClients.qbittorrent),
          answer: Option.some([listed({ hash: "a" }), listed({ hash: "b" })])
        },
        { client: alone(downloadClients.transmission), answer: Option.none() },
        { client: alone(downloadClients.deluge), answer: Option.some([listed({ hash: "c" })]) }
      ])
    )
    expect(read.torrents.map((torrent) => [torrent.client, torrent.hash])).toEqual([
      ["qbittorrent", "a"],
      ["qbittorrent", "b"],
      ["deluge", "c"]
    ])
    expect(read.unavailable).toEqual(["transmission"])
  })

  it("a client with none: nothing listed; none answering: all named; no client: nothing", () => {
    expect(torrentsOf(new ClientAnswers([{ client: alone(downloadClients.qbittorrent), answer: Option.some([]) }])))
      .toEqual({
        torrents: [],
        unavailable: []
      })
    expect(torrentsOf(new ClientAnswers([{ client: alone(downloadClients.rtorrent), answer: Option.none() }]))).toEqual(
      {
        torrents: [],
        unavailable: ["rtorrent"]
      }
    )
    expect(torrentsOf(new ClientAnswers([]))).toEqual({ torrents: [], unavailable: [] })
  })
})

describe("pausing and resuming a torrent, in each client's own words", () => {
  it("Deluge: its torrents paused and resumed by its RPC; an error is its refusal", () => {
    expect(delugeClient.pausing.pause(["a", "b"])).toEqual([{
      service: "deluge",
      method: "POST",
      path: "/json",
      body: { method: "core.pause_torrents", params: [["a", "b"]], id: 1 }
    }])
    expect(delugeClient.pausing.resume(["a"])[0]?.body).toEqual({
      method: "core.resume_torrents",
      params: [["a"]],
      id: 1
    })
    expect(delugeClient.pausing.refusal(JSON.stringify({ result: null, error: null, id: 1 }))).toBeUndefined()
    expect(delugeClient.pausing.refusal(JSON.stringify({ result: null, error: { message: "Unknown method" }, id: 1 })))
      .toEqual("Deluge: Unknown method")
    expect(delugeClient.pausing.refusal("<html>")).toEqual("Deluge's answer can't be read")
  })

  it("Transmission: a 200 that isn't a success is its refusal", () => {
    expect(transmissionClient.pausing.pause(["a"])[0]?.body).toEqual({
      method: "torrent-stop",
      arguments: { ids: ["a"] }
    })
    expect(transmissionClient.pausing.refusal(JSON.stringify({ arguments: {}, result: "success" }))).toBeUndefined()
    expect(transmissionClient.pausing.refusal(JSON.stringify({ arguments: {}, result: "no such torrent" })))
      .toEqual("Transmission: no such torrent")
  })

  it("rTorrent: a fault in its answer is its refusal", () => {
    const refused = downloadClients.rtorrent.pausing.refusal(fixtureText("rtorrent/fault.xml"))
    expect(refused).toEqual("rTorrent refused it")
    expect(inLanguage(refused ?? "", "fr")).toBe("rTorrent l'a refusé")
    expect(downloadClients.rtorrent.pausing.refusal(fixtureText("rtorrent/speeds.xml"))).toBeUndefined()
  })
})
