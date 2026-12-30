import { describe, expect, it } from "@effect/vitest"
import {
  type ActiveAlerts,
  appReads,
  appReadsHeader,
  defaultAlertSettings,
  HomeProtocol,
  isLaterDownloadClient,
  isLaterMediaServer,
  isMaintainerrService,
  isSiloService,
  isSpottingService,
  isUsenetClient
} from "@quai/api"
import {
  appReadsOf,
  notifiedWithUnread,
  readable,
  readableAlerts,
  readableAlertSettings,
  readableCollection,
  readableEvents,
  readableFlow,
  readableFollows,
  readableKind,
  readableOnly
} from "@quai/domain/http/AppReads.ts"

const before = appReadsOf(undefined)
const current = appReadsOf(appReads.downloadClients)

describe("what the app says it reads", () => {
  it("named in a header the Cloud passes on to the home; an app from before sends none", () => {
    expect(HomeProtocol.relayedHeaders).toContain(appReadsHeader)
    expect(before).toEqual({
      downloadClients: false,
      mediaServers: false,
      vpn: false,
      subtitles: false,
      silo: false,
      noWebhook: false,
      maintainerr: false,
      downloaded: false,
      flowFollows: false,
      spotarr: false,
      usenetClients: false,
      machineTemperature: false,
      restart: false,
      titleFiles: false,
      collections: false,
      instances: false
    })
    expect(current).toEqual({
      downloadClients: true,
      mediaServers: false,
      vpn: false,
      subtitles: false,
      silo: false,
      noWebhook: false,
      maintainerr: false,
      downloaded: false,
      flowFollows: false,
      spotarr: false,
      usenetClients: false,
      machineTemperature: false,
      restart: false,
      titleFiles: false,
      collections: false,
      instances: false
    })
    expect(appReadsOf(" other , downloadClients ")).toEqual({
      downloadClients: true,
      mediaServers: false,
      vpn: false,
      subtitles: false,
      silo: false,
      noWebhook: false,
      maintainerr: false,
      downloaded: false,
      flowFollows: false,
      spotarr: false,
      usenetClients: false,
      machineTemperature: false,
      restart: false,
      titleFiles: false,
      collections: false,
      instances: false
    })
    expect(appReadsOf("")).toEqual({
      downloadClients: false,
      mediaServers: false,
      vpn: false,
      subtitles: false,
      silo: false,
      noWebhook: false,
      maintainerr: false,
      downloaded: false,
      flowFollows: false,
      spotarr: false,
      usenetClients: false,
      machineTemperature: false,
      restart: false,
      titleFiles: false,
      collections: false,
      instances: false
    })
    expect(appReadsOf("downloadclients")).toEqual({
      downloadClients: false,
      mediaServers: false,
      vpn: false,
      subtitles: false,
      silo: false,
      noWebhook: false,
      maintainerr: false,
      downloaded: false,
      flowFollows: false,
      spotarr: false,
      usenetClients: false,
      machineTemperature: false,
      restart: false,
      titleFiles: false,
      collections: false,
      instances: false
    })
    expect(appReadsOf("downloadClients,mediaServers")).toEqual({
      downloadClients: true,
      mediaServers: true,
      vpn: false,
      subtitles: false,
      silo: false,
      noWebhook: false,
      maintainerr: false,
      downloaded: false,
      flowFollows: false,
      spotarr: false,
      usenetClients: false,
      machineTemperature: false,
      restart: false,
      titleFiles: false,
      collections: false,
      instances: false
    })
  })

  it("Silo, a media server after Plex: an app that reads Plex gets Silo only once it says it reads it", () => {
    expect(["jellyfin", "plex", "silo"].map(isSiloService)).toEqual([false, false, true])
    expect(isLaterMediaServer("silo")).toBe(true)
    expect(["jellyfin", "plex", "silo"].filter(readable(before))).toEqual(["jellyfin"])
    expect(["jellyfin", "plex", "silo"].filter(readable(appReadsOf("mediaServers")))).toEqual(["jellyfin", "plex"])
    expect(["jellyfin", "plex", "silo"].filter(readable(appReadsOf("mediaServers,silo")))).toHaveLength(3)
    // Silo alone, without the media servers after Jellyfin, isn't enough.
    expect(["jellyfin", "plex", "silo"].filter(readable(appReadsOf("silo")))).toEqual(["jellyfin"])
    expect(appReadsOf("mediaServers,silo")).toMatchObject({ mediaServers: true, silo: true, noWebhook: false })
  })

  it("Maintainerr: an app reads its planned deletions only once it says it reads it", () => {
    expect(["reclaimerr", "maintainerr"].map(isMaintainerrService)).toEqual([false, true])
    expect(["reclaimerr", "maintainerr"].filter(readable(before))).toEqual(["reclaimerr"])
    expect(["reclaimerr", "maintainerr"].filter(readable(appReadsOf("maintainerr")))).toHaveLength(2)
    const fixes = [{ service: "reclaimerr", id: "deletion-1" }, {
      service: "maintainerr",
      id: "deletion-maintainerr-1"
    }]
    expect(readableOnly(before, fixes).map((fix) => fix.id)).toEqual(["deletion-1"])
    expect(readableOnly(appReadsOf("maintainerr"), fixes)).toHaveLength(2)
  })

  it("the later media servers are every one but Jellyfin: Plex, which an app reads only once it says so", () => {
    expect(["jellyfin", "plex", "radarr", "home"].map(isLaterMediaServer)).toEqual([false, true, false, false])
    // An app that reads the later download clients but not the media servers still gets no Plex.
    expect(["jellyfin", "plex", "transmission"].filter(readable(before))).toEqual(["jellyfin"])
    expect(["jellyfin", "plex", "transmission"].filter(readable(current))).toEqual(["jellyfin", "transmission"])
    expect(["jellyfin", "plex", "transmission"].filter(readable(appReadsOf("mediaServers")))).toEqual([
      "jellyfin",
      "plex"
    ])
    expect(["jellyfin", "plex", "transmission"].filter(readable(appReadsOf("downloadClients,mediaServers"))))
      .toHaveLength(3)
  })

  it("the later download clients are every one but qBittorrent, which every app reads", () => {
    expect(["qbittorrent", "transmission", "radarr", "home"].map(isLaterDownloadClient)).toEqual([
      false,
      true,
      false,
      false
    ])
    expect(["qbittorrent", "transmission", "radarr"].filter(readable(before))).toEqual(["qbittorrent", "radarr"])
    expect(["qbittorrent", "transmission", "radarr"].filter(readable(current))).toHaveLength(3)
  })

  it("entries naming a service the app can't read are left out: one would fail its whole answer", () => {
    const entries = [{ service: "radarr", since: 1 }, { service: "transmission", since: 2 }]
    expect(readableOnly(before, entries)).toEqual([{ service: "radarr", since: 1 }])
    expect(readableOnly(current, entries)).toEqual(entries)
    expect(readableOnly(before, [])).toEqual([])
  })

  it("an alert about a service the app can't read stays, without its source; the services reached, without it", () => {
    const alerts: ActiveAlerts = {
      items: [
        {
          id: "serviceDown:transmission:down",
          kind: "serviceDown",
          title: "Transmission isn't answering",
          source: "transmission",
          since: 1
        },
        {
          id: "serviceDown:radarr:down",
          kind: "serviceDown",
          title: "Radarr isn't answering",
          source: "radarr",
          since: 2
        },
        { id: "diskLow:media:low", kind: "diskLow", title: "Media disk low", since: 3 }
      ],
      enabled: ["serviceDown"],
      services: ["radarr", "transmission"]
    }
    const read = readableAlerts(before, alerts)
    expect(read.items.map((alert) => [alert.title, alert.source])).toEqual([
      ["Transmission isn't answering", undefined],
      ["Radarr isn't answering", "radarr"],
      ["Media disk low", undefined]
    ])
    expect("source" in read.items[0]!).toBe(false)
    expect(read.services).toEqual(["radarr"])
    expect(readableAlerts(current, alerts)).toEqual(alerts)
    // From a home that is away: no services, and none made up.
    expect("services" in readableAlerts(before, { items: [], enabled: [] })).toBe(false)
  })

  it("an alert of an instance after the first: under its name, without a source Restart would take for the first", () => {
    const of = (id: string, name: string) => ({
      id: `serviceDown:${id}:down`,
      kind: "serviceDown" as const,
      title: name,
      source: "qbittorrent" as const,
      instance: { id, name },
      since: 1
    })
    const alerts: ActiveAlerts = {
      items: [of("qbittorrent", "Local"), of("qbittorrent-2", "Seedbox")],
      enabled: ["serviceDown"]
    }
    const read = readableAlerts(before, alerts).items
    expect(read.map((alert) => [alert.title, alert.source])).toEqual([["Local", "qbittorrent"], ["Seedbox", undefined]])
    expect(read.every((alert) => !("instance" in alert))).toBe(true)
    expect(readableAlerts(appReadsOf(appReads.instances), alerts)).toEqual(alerts)
  })

  const readsVpn = appReadsOf("downloadClients,mediaServers,vpn")

  it("the VPN: Gluetun, which an app reads only once it says so", () => {
    expect(readsVpn).toEqual({
      downloadClients: true,
      mediaServers: true,
      vpn: true,
      subtitles: false,
      silo: false,
      noWebhook: false,
      maintainerr: false,
      downloaded: false,
      flowFollows: false,
      spotarr: false,
      usenetClients: false,
      machineTemperature: false,
      restart: false,
      titleFiles: false,
      collections: false,
      instances: false
    })
    expect(appReadsOf("vpn")).toEqual({
      downloadClients: false,
      mediaServers: false,
      vpn: true,
      subtitles: false,
      silo: false,
      noWebhook: false,
      maintainerr: false,
      downloaded: false,
      flowFollows: false,
      spotarr: false,
      usenetClients: false,
      machineTemperature: false,
      restart: false,
      titleFiles: false,
      collections: false,
      instances: false
    })
    expect(["gluetun", "qbittorrent", "radarr"].filter(readable(before))).toEqual(["qbittorrent", "radarr"])
    expect(["gluetun", "qbittorrent", "radarr"].filter(readable(appReadsOf("downloadClients,mediaServers")))).toEqual([
      "qbittorrent",
      "radarr"
    ])
    expect(["gluetun", "qbittorrent", "radarr"].filter(readable(readsVpn))).toHaveLength(3)
    expect((["serviceDown", "vpnDown"] as const).filter(readableKind(before))).toEqual(["serviceDown"])
    expect((["serviceDown", "vpnDown"] as const).filter(readableKind(readsVpn))).toHaveLength(2)
  })

  it("a VPN down alert is left out for an app that can't read its kind, and the kind from those watched", () => {
    const alerts: ActiveAlerts = {
      items: [
        {
          id: "vpnDown:gluetun:vpnDown",
          kind: "vpnDown",
          title: "The VPN is down",
          source: "gluetun",
          since: 1,
          actions: ["restartVpn"]
        },
        {
          id: "serviceDown:gluetun:down",
          kind: "serviceDown",
          title: "Gluetun isn't answering",
          source: "gluetun",
          since: 2
        }
      ],
      enabled: ["serviceDown", "vpnDown"],
      services: ["radarr", "gluetun"]
    }
    const read = readableAlerts(before, alerts)
    // Gluetun down stays, a service down like any other, without the source that app can't read.
    expect(read.items).toEqual([{
      id: "serviceDown:gluetun:down",
      kind: "serviceDown",
      title: "Gluetun isn't answering",
      since: 2
    }])
    expect(read.enabled).toEqual(["serviceDown"])
    expect(read.services).toEqual(["radarr"])
    expect(readableAlerts(readsVpn, alerts)).toEqual(alerts)
  })

  it("the home's alert settings: without VPN down for an app that can't read it, whole for one that can", () => {
    expect(Object.keys(readableAlertSettings(before, defaultAlertSettings))).toEqual([
      "serviceDown",
      "diskLow",
      "arrHealth",
      "notConnectable"
    ])
    const { noWebhook: _, ...withVpn } = defaultAlertSettings
    expect(readableAlertSettings(readsVpn, defaultAlertSettings)).toEqual(withVpn)
  })

  const readsNoWebhook = appReadsOf("downloadClients,mediaServers,vpn,noWebhook")

  it("No webhook: an alert kind an app reads only once it says so, whatever else it reads", () => {
    expect(readsNoWebhook.noWebhook).toBe(true)
    expect(appReadsOf("noWebhook")).toMatchObject({ vpn: false, noWebhook: true })
    expect((["serviceDown", "vpnDown", "noWebhook"] as const).filter(readableKind(readsVpn))).toEqual([
      "serviceDown",
      "vpnDown"
    ])
    expect((["vpnDown", "noWebhook"] as const).filter(readableKind(appReadsOf("noWebhook")))).toEqual(["noWebhook"])
    expect((["serviceDown", "vpnDown", "noWebhook"] as const).filter(readableKind(readsNoWebhook))).toHaveLength(3)
    const alerts: ActiveAlerts = {
      items: [
        {
          id: "noWebhook:radarr:missing",
          kind: "noWebhook",
          title: "Radarr has no webhook to Quai Home",
          detail: "QUAI_INTERNAL_URL isn't set",
          source: "radarr",
          since: 1
        },
        {
          id: "serviceDown:sonarr:down",
          kind: "serviceDown",
          title: "Sonarr isn't answering",
          source: "sonarr",
          since: 2
        }
      ],
      enabled: ["serviceDown", "noWebhook"],
      services: ["radarr", "sonarr"]
    }
    // An app from before: the alert and its kind are left out, the rest is as it was.
    expect(readableAlerts(readsVpn, alerts)).toEqual({
      items: [alerts.items[1]],
      enabled: ["serviceDown"],
      services: ["radarr", "sonarr"]
    })
    expect(readableAlerts(readsNoWebhook, alerts)).toEqual(alerts)
    // Its settings: without the kind for the one, whole for the other, and VPN down on its own say.
    expect(readableAlertSettings(readsNoWebhook, defaultAlertSettings)).toEqual(defaultAlertSettings)
    expect(Object.keys(readableAlertSettings(appReadsOf("noWebhook"), defaultAlertSettings))).toEqual([
      "serviceDown",
      "diskLow",
      "arrHealth",
      "notConnectable",
      "noWebhook"
    ])
    // What an iPhone is notified of, sent by an app that can't read it: that kind stays as it was.
    expect(notifiedWithUnread(readsVpn, ["diskLow"], ["noWebhook"])).toEqual(["diskLow", "noWebhook"])
    expect(notifiedWithUnread(readsNoWebhook, ["diskLow"], ["noWebhook"])).toEqual(["diskLow"])
  })

  it("an iPhone's notifications sent by an app that can't read VPN down: that kind stays as it was", () => {
    // It was notified of it: still is, whatever the app listed.
    expect(notifiedWithUnread(before, ["diskLow"], ["serviceDown", "vpnDown"])).toEqual(["diskLow", "vpnDown"])
    expect(notifiedWithUnread(before, [], ["vpnDown"])).toEqual(["vpnDown"])
    // It wasn't: still isn't.
    expect(notifiedWithUnread(before, ["diskLow"], ["serviceDown"])).toEqual(["diskLow"])
    // An app that reads it says it all itself.
    expect(notifiedWithUnread(readsVpn, ["diskLow"], ["vpnDown"])).toEqual(["diskLow"])
    expect(notifiedWithUnread(readsVpn, ["diskLow", "vpnDown"], [])).toEqual(["diskLow", "vpnDown"])
  })

  it("the subtitles: Bazarr, which an app reads only once it says so", () => {
    expect(appReadsOf("subtitles")).toEqual({
      downloadClients: false,
      mediaServers: false,
      vpn: false,
      subtitles: true,
      silo: false,
      noWebhook: false,
      maintainerr: false,
      downloaded: false,
      flowFollows: false,
      spotarr: false,
      usenetClients: false,
      machineTemperature: false,
      restart: false,
      titleFiles: false,
      collections: false,
      instances: false
    })
    expect(["bazarr", "gluetun", "radarr"].filter(readable(readsVpn))).toEqual(["gluetun", "radarr"])
    expect(["bazarr", "gluetun", "radarr"].filter(readable(appReadsOf("vpn,subtitles")))).toHaveLength(3)
    // Bazarr down stays for an app that can't read it, without its source; it isn't among the services.
    const down = {
      id: "serviceDown:bazarr:down",
      kind: "serviceDown",
      title: "Bazarr isn't answering",
      since: 2
    } as const
    expect(
      readableAlerts(readsVpn, {
        items: [{ ...down, source: "bazarr" }],
        enabled: ["serviceDown"],
        services: ["radarr", "bazarr"]
      })
    ).toEqual({ items: [down], enabled: ["serviceDown"], services: ["radarr"] })
  })

  it("Spotarr: among the services only for an app that says it reads it", () => {
    expect(appReadsOf("spotarr").spotarr).toBe(true)
    expect(["bazarr", "spotarr"].map(isSpottingService)).toEqual([false, true])
    const beforeSpotarr = appReadsOf("vpn,subtitles")
    expect(["spotarr", "bazarr", "radarr"].filter(readable(beforeSpotarr))).toEqual(["bazarr", "radarr"])
    expect(["spotarr", "bazarr", "radarr"].filter(readable(appReadsOf("vpn,subtitles,spotarr")))).toHaveLength(3)
    // Spotarr down stays for an app that can't read it, without its source; it isn't among the services.
    const down = {
      id: "serviceDown:spotarr:down",
      kind: "serviceDown",
      title: "Spotarr isn't answering",
      since: 2
    } as const
    expect(
      readableAlerts(beforeSpotarr, {
        items: [{ ...down, source: "spotarr" }],
        enabled: ["serviceDown"],
        services: ["radarr", "spotarr"]
      })
    ).toEqual({ items: [down], enabled: ["serviceDown"], services: ["radarr"] })
  })

  it("the Usenet clients: among the services only for an app that says it reads them, though it reads the torrent ones", () => {
    expect(appReadsOf("usenetClients").usenetClients).toBe(true)
    // A service's container, for Restart: named, or not read.
    expect([appReadsOf("restart").restart, appReadsOf("vpn").restart]).toEqual([true, false])
    expect(["rtorrent", "sabnzbd", "nzbget", "radarr"].map(isUsenetClient)).toEqual([false, true, true, false])
    const beforeUsenet = appReadsOf("downloadClients")
    expect(["sabnzbd", "nzbget", "rtorrent", "radarr"].filter(readable(beforeUsenet))).toEqual(["rtorrent", "radarr"])
    expect(["sabnzbd", "nzbget", "rtorrent"].filter(readable(appReadsOf("downloadClients,usenetClients"))))
      .toHaveLength(3)
    // An app from before the later download clients reads none of them.
    expect(["sabnzbd", "rtorrent", "qbittorrent"].filter(readable(appReadsOf("usenetClients")))).toEqual([
      "qbittorrent"
    ])
  })

  it("the players and viewers a playback flow follows: an app from before reads a filter without them", () => {
    const follows = { filter: { players: ["TV"], viewers: { names: ["Admin"], notNamed: false } } }
    expect(readableFollows(appReadsOf(appReads.flowFollows), follows)).toBe(follows)
    expect(readableFollows(before, follows)).toEqual({ filter: {} })
    expect(readableFollows(before, { filter: { mediaType: "movie", players: [] } })).toEqual({
      filter: { mediaType: "movie" }
    })
    // Neither in it: as it is.
    const none = { filter: { mediaType: "any" as const } }
    expect(readableFollows(before, none)).toBe(none)
    expect(appReadsOf(appReads.flowFollows).flowFollows).toBe(true)
  })

  it("Downloaded, a flow's event: an app from before reads it as Imported, and not among the events to pick", () => {
    const step = (on: "media.grabbed" | "media.downloaded" | "media.imported") => ({
      id: on,
      label: on,
      icon: "circle",
      on,
      show: {}
    })
    const reads = appReadsOf(appReads.downloaded)
    const flow = { name: "Download", steps: [step("media.grabbed"), step("media.downloaded")] }
    expect(readableFlow(reads, flow)).toBe(flow)
    expect(readableFlow(before, flow)).toEqual({
      name: "Download",
      steps: [step("media.grabbed"), { ...step("media.downloaded"), on: "media.imported" }]
    })
    // Imported a step of it already: two steps on one event would be a flow it can't save.
    const both = { steps: [step("media.downloaded"), step("media.imported")] }
    expect(readableFlow(before, both)).toEqual({ steps: [step("media.imported")] })
    // No step on it, no step at all: as it is.
    const none = { steps: [step("media.grabbed")] }
    expect(readableFlow(before, none)).toBe(none)
    expect(readableFlow(before, { steps: [] })).toEqual({ steps: [] })
    const events = [{ type: "media.grabbed" }, { type: "media.downloaded" }]
    expect(readableEvents(before, events)).toEqual([{ type: "media.grabbed" }])
    expect(readableEvents(reads, events)).toBe(events)
  })
})

describe("a movie's collection", () => {
  const title: { readonly rating: number; readonly collection?: object } = {
    rating: 7,
    collection: { id: 726871, name: "Dune Collection" }
  }

  it("only to an app that reads it: an app from before refuses the whole answer for it", () => {
    expect(readableCollection(appReadsOf(appReads.collections), title)).toEqual(title)
    expect(readableCollection(appReadsOf(appReads.titleFiles), title)).toEqual({ rating: 7 })
    expect(readableCollection<typeof title>(before, { rating: 7 })).toEqual({ rating: 7 })
  })
})
