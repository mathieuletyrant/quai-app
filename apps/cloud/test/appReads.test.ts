import { describe, expect, it } from "@effect/vitest"
import {
  type ActiveAlerts,
  appReads,
  appReadsHeader,
  defaultAlertSettings,
  HomeProtocol,
  isLaterDownloadClient,
  isLaterMediaServer
} from "@quai/api"
import {
  appReadsOf,
  notifiedWithUnread,
  readable,
  readableAlerts,
  readableAlertSettings,
  readableKind,
  readableOnly
} from "@quai/domain/http/AppReads.ts"

const before = appReadsOf(undefined)
const current = appReadsOf(appReads.downloadClients)

describe("what the app says it reads", () => {
  it("named in a header the Cloud passes on to the home; an app from before sends none", () => {
    expect(HomeProtocol.relayedHeaders).toContain(appReadsHeader)
    expect(before).toEqual({ downloadClients: false, mediaServers: false, vpn: false })
    expect(current).toEqual({ downloadClients: true, mediaServers: false, vpn: false })
    expect(appReadsOf(" other , downloadClients ")).toEqual({ downloadClients: true, mediaServers: false, vpn: false })
    expect(appReadsOf("")).toEqual({ downloadClients: false, mediaServers: false, vpn: false })
    expect(appReadsOf("downloadclients")).toEqual({ downloadClients: false, mediaServers: false, vpn: false })
    expect(appReadsOf("downloadClients,mediaServers")).toEqual({
      downloadClients: true,
      mediaServers: true,
      vpn: false
    })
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

  const readsVpn = appReadsOf("downloadClients,mediaServers,vpn")

  it("the VPN: Gluetun, which an app reads only once it says so", () => {
    expect(readsVpn).toEqual({ downloadClients: true, mediaServers: true, vpn: true })
    expect(appReadsOf("vpn")).toEqual({ downloadClients: false, mediaServers: false, vpn: true })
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
    expect(readableAlertSettings(readsVpn, defaultAlertSettings)).toEqual(defaultAlertSettings)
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
})
