import { describe, expect, it } from "@effect/vitest"
import {
  type ActiveAlerts,
  appReads,
  appReadsHeader,
  HomeProtocol,
  isLaterDownloadClient,
  isLaterMediaServer
} from "@quai/api"
import { appReadsOf, readable, readableAlerts, readableOnly } from "@quai/domain/http/AppReads.ts"

const before = appReadsOf(undefined)
const current = appReadsOf(appReads.downloadClients)

describe("what the app says it reads", () => {
  it("named in a header the Cloud passes on to the home; an app from before sends none", () => {
    expect(HomeProtocol.relayedHeaders).toContain(appReadsHeader)
    expect(before).toEqual({ downloadClients: false, mediaServers: false })
    expect(current).toEqual({ downloadClients: true, mediaServers: false })
    expect(appReadsOf(" other , downloadClients ")).toEqual({ downloadClients: true, mediaServers: false })
    expect(appReadsOf("")).toEqual({ downloadClients: false, mediaServers: false })
    expect(appReadsOf("downloadclients")).toEqual({ downloadClients: false, mediaServers: false })
    expect(appReadsOf("downloadClients,mediaServers")).toEqual({ downloadClients: true, mediaServers: true })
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
})
