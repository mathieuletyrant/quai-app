import { describe, expect, it } from "@effect/vitest"
import {
  type ActiveAlerts,
  appReads,
  appReadsHeader,
  defaultAlertSettings,
  HomeProtocol,
  readsOfService
} from "@quai/api"
import { AppReads } from "@quai/domain/http/AppReads.ts"

const before = AppReads.ofHeader(undefined)
const current = AppReads.ofHeader(appReads.downloadClients)

describe("what the app says it reads", () => {
  it("named in a header the Cloud passes on to the home; an app from before sends none", () => {
    expect(HomeProtocol.relayedHeaders).toContain(appReadsHeader)
    expect([...before.namesRead]).toEqual([])
    expect([...current.namesRead]).toEqual(["downloadClients"])
    expect([...AppReads.ofHeader(" other , downloadClients ").namesRead]).toEqual(["downloadClients"])
    expect([...AppReads.ofHeader("").namesRead]).toEqual([])
    expect([...AppReads.ofHeader("downloadclients").namesRead]).toEqual([])
    expect([...AppReads.ofHeader("downloadClients,mediaServers").namesRead]).toEqual([
      "downloadClients",
      "mediaServers"
    ])
  })

  it("Silo, a media server after Plex: an app that reads Plex gets Silo only once it says it reads it", () => {
    expect((["jellyfin", "plex", "silo"] as const).map((service) => readsOfService[service].includes("silo"))).toEqual([
      false,
      false,
      true
    ])
    expect(readsOfService.silo).toContain("mediaServers")
    expect(["jellyfin", "plex", "silo"].filter(before.readsService)).toEqual(["jellyfin"])
    expect(["jellyfin", "plex", "silo"].filter(AppReads.ofHeader("mediaServers").readsService)).toEqual([
      "jellyfin",
      "plex"
    ])
    expect(["jellyfin", "plex", "silo"].filter(AppReads.ofHeader("mediaServers,silo").readsService)).toHaveLength(3)
    // Silo alone, without the media servers after Jellyfin, isn't enough.
    expect(["jellyfin", "plex", "silo"].filter(AppReads.ofHeader("silo").readsService)).toEqual(["jellyfin"])
    expect([...AppReads.ofHeader("mediaServers,silo").namesRead]).toEqual(["mediaServers", "silo"])
  })

  it("Maintainerr: an app reads its planned deletions only once it says it reads it", () => {
    expect((["reclaimerr", "maintainerr"] as const).map((service) => readsOfService[service].includes("maintainerr")))
      .toEqual([false, true])
    expect(["reclaimerr", "maintainerr"].filter(before.readsService)).toEqual(["reclaimerr"])
    expect(["reclaimerr", "maintainerr"].filter(AppReads.ofHeader("maintainerr").readsService)).toHaveLength(2)
    const fixes = [{ service: "reclaimerr", id: "deletion-1" }, {
      service: "maintainerr",
      id: "deletion-maintainerr-1"
    }]
    expect(before.readableEntries(fixes).map((fix) => fix.id)).toEqual(["deletion-1"])
    expect(AppReads.ofHeader("maintainerr").readableEntries(fixes)).toHaveLength(2)
  })

  it("the later media servers are every one but Jellyfin: Plex, which an app reads only once it says so", () => {
    expect((["jellyfin", "plex", "radarr"] as const).map((service) => readsOfService[service].includes("mediaServers")))
      .toEqual([false, true, false])
    // No service at all (the journal's `home`): every app reads it.
    expect(before.readsService("home")).toBe(true)
    // An app that reads the later download clients but not the media servers still gets no Plex.
    expect(["jellyfin", "plex", "transmission"].filter(before.readsService)).toEqual(["jellyfin"])
    expect(["jellyfin", "plex", "transmission"].filter(current.readsService)).toEqual(["jellyfin", "transmission"])
    expect(["jellyfin", "plex", "transmission"].filter(AppReads.ofHeader("mediaServers").readsService)).toEqual([
      "jellyfin",
      "plex"
    ])
    expect(["jellyfin", "plex", "transmission"].filter(AppReads.ofHeader("downloadClients,mediaServers").readsService))
      .toHaveLength(3)
  })

  it("the later download clients are every one but qBittorrent, which every app reads", () => {
    expect(
      (["qbittorrent", "transmission", "radarr"] as const).map((service) =>
        readsOfService[service].includes("downloadClients")
      )
    ).toEqual([false, true, false])
    expect(["qbittorrent", "transmission", "radarr"].filter(before.readsService)).toEqual(["qbittorrent", "radarr"])
    expect(["qbittorrent", "transmission", "radarr"].filter(current.readsService)).toHaveLength(3)
  })

  it("entries naming a service the app can't read are left out: one would fail its whole answer", () => {
    const entries = [{ service: "radarr", since: 1 }, { service: "transmission", since: 2 }]
    expect(before.readableEntries(entries)).toEqual([{ service: "radarr", since: 1 }])
    expect(current.readableEntries(entries)).toEqual(entries)
    expect(before.readableEntries([])).toEqual([])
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
    const read = before.readableAlerts(alerts)
    expect(read.items.map((alert) => [alert.title, alert.source])).toEqual([
      ["Transmission isn't answering", undefined],
      ["Radarr isn't answering", "radarr"],
      ["Media disk low", undefined]
    ])
    expect("source" in read.items[0]!).toBe(false)
    expect(read.services).toEqual(["radarr"])
    expect(current.readableAlerts(alerts)).toEqual(alerts)
    // From a home that is away: no services, and none made up.
    expect("services" in before.readableAlerts({ items: [], enabled: [] })).toBe(false)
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
    const read = before.readableAlerts(alerts).items
    expect(read.map((alert) => [alert.title, alert.source])).toEqual([["Local", "qbittorrent"], ["Seedbox", undefined]])
    expect(read.every((alert) => !("instance" in alert))).toBe(true)
    expect(AppReads.ofHeader(appReads.instances).readableAlerts(alerts)).toEqual(alerts)
  })

  const readsVpn = AppReads.ofHeader("downloadClients,mediaServers,vpn")

  it("the VPN: Gluetun, which an app reads only once it says so", () => {
    expect([...readsVpn.namesRead]).toEqual(["downloadClients", "mediaServers", "vpn"])
    expect([...AppReads.ofHeader("vpn").namesRead]).toEqual(["vpn"])
    expect(["gluetun", "qbittorrent", "radarr"].filter(before.readsService)).toEqual(["qbittorrent", "radarr"])
    expect(["gluetun", "qbittorrent", "radarr"].filter(AppReads.ofHeader("downloadClients,mediaServers").readsService))
      .toEqual([
        "qbittorrent",
        "radarr"
      ])
    expect(["gluetun", "qbittorrent", "radarr"].filter(readsVpn.readsService)).toHaveLength(3)
    expect((["serviceDown", "vpnDown"] as const).filter(before.readsAlertKind)).toEqual(["serviceDown"])
    expect((["serviceDown", "vpnDown"] as const).filter(readsVpn.readsAlertKind)).toHaveLength(2)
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
    const read = before.readableAlerts(alerts)
    // Gluetun down stays, a service down like any other, without the source that app can't read.
    expect(read.items).toEqual([{
      id: "serviceDown:gluetun:down",
      kind: "serviceDown",
      title: "Gluetun isn't answering",
      since: 2
    }])
    expect(read.enabled).toEqual(["serviceDown"])
    expect(read.services).toEqual(["radarr"])
    expect(readsVpn.readableAlerts(alerts)).toEqual(alerts)
  })

  it("the home's alert settings: without VPN down for an app that can't read it, whole for one that can", () => {
    expect(Object.keys(before.readableAlertSettings(defaultAlertSettings))).toEqual([
      "serviceDown",
      "diskLow",
      "arrHealth",
      "notConnectable"
    ])
    const { noWebhook: _, ...withVpn } = defaultAlertSettings
    expect(readsVpn.readableAlertSettings(defaultAlertSettings)).toEqual(withVpn)
  })

  const readsNoWebhook = AppReads.ofHeader("downloadClients,mediaServers,vpn,noWebhook")

  it("No webhook: an alert kind an app reads only once it says so, whatever else it reads", () => {
    expect(readsNoWebhook.has("noWebhook")).toBe(true)
    expect([...AppReads.ofHeader("noWebhook").namesRead]).toEqual(["noWebhook"])
    expect((["serviceDown", "vpnDown", "noWebhook"] as const).filter(readsVpn.readsAlertKind)).toEqual([
      "serviceDown",
      "vpnDown"
    ])
    expect((["vpnDown", "noWebhook"] as const).filter(AppReads.ofHeader("noWebhook").readsAlertKind)).toEqual([
      "noWebhook"
    ])
    expect((["serviceDown", "vpnDown", "noWebhook"] as const).filter(readsNoWebhook.readsAlertKind)).toHaveLength(3)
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
    expect(readsVpn.readableAlerts(alerts)).toEqual({
      items: [alerts.items[1]],
      enabled: ["serviceDown"],
      services: ["radarr", "sonarr"]
    })
    expect(readsNoWebhook.readableAlerts(alerts)).toEqual(alerts)
    // Its settings: without the kind for the one, whole for the other, and VPN down on its own say.
    expect(readsNoWebhook.readableAlertSettings(defaultAlertSettings)).toEqual(defaultAlertSettings)
    expect(Object.keys(AppReads.ofHeader("noWebhook").readableAlertSettings(defaultAlertSettings))).toEqual([
      "serviceDown",
      "diskLow",
      "arrHealth",
      "notConnectable",
      "noWebhook"
    ])
    // What an iPhone is notified of, sent by an app that can't read it: that kind stays as it was.
    expect(readsVpn.notifiedWithUnread(["diskLow"], ["noWebhook"])).toEqual(["diskLow", "noWebhook"])
    expect(readsNoWebhook.notifiedWithUnread(["diskLow"], ["noWebhook"])).toEqual(["diskLow"])
  })

  it("an iPhone's notifications sent by an app that can't read VPN down: that kind stays as it was", () => {
    // It was notified of it: still is, whatever the app listed.
    expect(before.notifiedWithUnread(["diskLow"], ["serviceDown", "vpnDown"])).toEqual(["diskLow", "vpnDown"])
    expect(before.notifiedWithUnread([], ["vpnDown"])).toEqual(["vpnDown"])
    // It wasn't: still isn't.
    expect(before.notifiedWithUnread(["diskLow"], ["serviceDown"])).toEqual(["diskLow"])
    // An app that reads it says it all itself.
    expect(readsVpn.notifiedWithUnread(["diskLow"], ["vpnDown"])).toEqual(["diskLow"])
    expect(readsVpn.notifiedWithUnread(["diskLow", "vpnDown"], [])).toEqual(["diskLow", "vpnDown"])
  })

  it("the subtitles: Bazarr, which an app reads only once it says so", () => {
    expect([...AppReads.ofHeader("subtitles").namesRead]).toEqual(["subtitles"])
    expect(["bazarr", "gluetun", "radarr"].filter(readsVpn.readsService)).toEqual(["gluetun", "radarr"])
    expect(["bazarr", "gluetun", "radarr"].filter(AppReads.ofHeader("vpn,subtitles").readsService)).toHaveLength(3)
    // Bazarr down stays for an app that can't read it, without its source; it isn't among the services.
    const down = {
      id: "serviceDown:bazarr:down",
      kind: "serviceDown",
      title: "Bazarr isn't answering",
      since: 2
    } as const
    expect(
      readsVpn.readableAlerts({
        items: [{ ...down, source: "bazarr" }],
        enabled: ["serviceDown"],
        services: ["radarr", "bazarr"]
      })
    ).toEqual({ items: [down], enabled: ["serviceDown"], services: ["radarr"] })
  })

  it("Spotarr: among the services only for an app that says it reads it", () => {
    expect(AppReads.ofHeader("spotarr").has("spotarr")).toBe(true)
    expect((["bazarr", "spotarr"] as const).map((service) => readsOfService[service].includes("spotarr"))).toEqual([
      false,
      true
    ])
    const beforeSpotarr = AppReads.ofHeader("vpn,subtitles")
    expect(["spotarr", "bazarr", "radarr"].filter(beforeSpotarr.readsService)).toEqual(["bazarr", "radarr"])
    expect(["spotarr", "bazarr", "radarr"].filter(AppReads.ofHeader("vpn,subtitles,spotarr").readsService))
      .toHaveLength(3)
    // Spotarr down stays for an app that can't read it, without its source; it isn't among the services.
    const down = {
      id: "serviceDown:spotarr:down",
      kind: "serviceDown",
      title: "Spotarr isn't answering",
      since: 2
    } as const
    expect(
      beforeSpotarr.readableAlerts({
        items: [{ ...down, source: "spotarr" }],
        enabled: ["serviceDown"],
        services: ["radarr", "spotarr"]
      })
    ).toEqual({ items: [down], enabled: ["serviceDown"], services: ["radarr"] })
  })

  it("the Usenet clients: among the services only for an app that says it reads them, though it reads the torrent ones", () => {
    expect(AppReads.ofHeader("usenetClients").has("usenetClients")).toBe(true)
    // A service's container, for Restart: named, or not read.
    expect([AppReads.ofHeader("restart").has("restart"), AppReads.ofHeader("vpn").has("restart")]).toEqual([
      true,
      false
    ])
    expect(
      (["rtorrent", "sabnzbd", "nzbget", "radarr"] as const).map((service) =>
        readsOfService[service].includes("usenetClients")
      )
    ).toEqual([false, true, true, false])
    const beforeUsenet = AppReads.ofHeader("downloadClients")
    expect(["sabnzbd", "nzbget", "rtorrent", "radarr"].filter(beforeUsenet.readsService)).toEqual([
      "rtorrent",
      "radarr"
    ])
    expect(["sabnzbd", "nzbget", "rtorrent"].filter(AppReads.ofHeader("downloadClients,usenetClients").readsService))
      .toHaveLength(3)
    // An app from before the later download clients reads none of them.
    expect(["sabnzbd", "rtorrent", "qbittorrent"].filter(AppReads.ofHeader("usenetClients").readsService)).toEqual([
      "qbittorrent"
    ])
  })

  it("the players and viewers a playback flow follows: an app from before reads a filter without them", () => {
    const follows = { filter: { players: ["TV"], viewers: { names: ["Admin"], notNamed: false } }, steps: [] }
    expect(AppReads.ofHeader(appReads.flowFollows).readableFlow(follows)).toBe(follows)
    expect(before.readableFlow(follows)).toEqual({ filter: {}, steps: [] })
    expect(before.readableFlow({ filter: { mediaType: "movie", players: [] }, steps: [] })).toEqual({
      filter: { mediaType: "movie" },
      steps: []
    })
    // Neither in it: as it is.
    const none = { filter: { mediaType: "any" as const }, steps: [] }
    expect(before.readableFlow(none)).toBe(none)
    expect(AppReads.ofHeader(appReads.flowFollows).has("flowFollows")).toBe(true)
  })

  it("Downloaded, a flow's event: an app from before reads it as Imported, and not among the events to pick", () => {
    const step = (on: "media.grabbed" | "media.downloaded" | "media.imported") => ({
      id: on,
      label: on,
      icon: "circle",
      on,
      show: {}
    })
    const reads = AppReads.ofHeader(appReads.downloaded)
    const flow = { name: "Download", filter: {}, steps: [step("media.grabbed"), step("media.downloaded")] }
    expect(reads.readableFlow(flow)).toBe(flow)
    expect(before.readableFlow(flow)).toEqual({
      name: "Download",
      filter: {},
      steps: [step("media.grabbed"), { ...step("media.downloaded"), on: "media.imported" }]
    })
    // Imported a step of it already: two steps on one event would be a flow it can't save.
    const both = { filter: {}, steps: [step("media.downloaded"), step("media.imported")] }
    expect(before.readableFlow(both)).toEqual({ filter: {}, steps: [step("media.imported")] })
    // It may follow players too: both are left out at once.
    expect(before.readableFlow({ ...both, filter: { players: ["TV"] } })).toEqual({
      filter: {},
      steps: [step("media.imported")]
    })
    // No step on it, no step at all: as it is.
    const none = { filter: {}, steps: [step("media.grabbed")] }
    expect(before.readableFlow(none)).toBe(none)
    expect(before.readableFlow({ filter: {}, steps: [] })).toEqual({ filter: {}, steps: [] })
    const events = [{ type: "media.grabbed" }, { type: "media.downloaded" }]
    expect(before.readableEvents(events)).toEqual([{ type: "media.grabbed" }])
    expect(reads.readableEvents(events)).toBe(events)
  })
})

describe("a movie's collection", () => {
  const title: { readonly rating: number; readonly collection?: object } = {
    rating: 7,
    collection: { id: 726871, name: "Dune Collection" }
  }

  it("only to an app that reads it: an app from before refuses the whole answer for it", () => {
    expect(AppReads.ofHeader(appReads.collections).readableCollection(title)).toEqual(title)
    expect(AppReads.ofHeader(appReads.titleFiles).readableCollection(title)).toEqual({ rating: 7 })
    expect(before.readableCollection<typeof title>({ rating: 7 })).toEqual({ rating: 7 })
  })
})
