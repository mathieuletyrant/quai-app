import { type ActiveAlerts, appReads, isLaterDownloadClient, isLaterMediaServer } from "@quai/api"
import { Context } from "effect"

/** What the app asking can read (`appReadsHeader`). Outside a request of the app, everything. */
export interface AppReads {
  /** The download clients added after qBittorrent. */
  readonly downloadClients: boolean
  /** The media servers added after Jellyfin. */
  readonly mediaServers: boolean
}

export const AppReads = Context.Reference<AppReads>("quai/AppReads", {
  defaultValue: () => ({ downloadClients: true, mediaServers: true })
})

/** What a request's header says the app reads; an app from before sends none. */
export const appReadsOf = (header: string | undefined): AppReads => {
  const named = (header ?? "").split(",").map((name) => name.trim())
  return {
    downloadClients: named.includes(appReads.downloadClients),
    mediaServers: named.includes(appReads.mediaServers)
  }
}

/** Whether the app can read this service among a list's values. */
export const readable = (reads: AppReads) => (service: string): boolean =>
  (reads.downloadClients || !isLaterDownloadClient(service)) && (reads.mediaServers || !isLaterMediaServer(service))

/** The entries whose service the app can read: one it can't would fail its whole answer. */
export const readableOnly = <A extends { readonly service: string }>(
  reads: AppReads,
  entries: ReadonlyArray<A>
): ReadonlyArray<A> => entries.filter((entry) => readable(reads)(entry.service))

/**
 * The alerts as the app can read them: an alert about a service it can't read stays, without its
 * source (its title says it); the services reached, without those.
 */
export const readableAlerts = (reads: AppReads, alerts: ActiveAlerts): ActiveAlerts => ({
  ...alerts,
  items: alerts.items.map(({ source, ...alert }) =>
    source === undefined || !readable(reads)(source) ? alert : { ...alert, source }
  ),
  ...(alerts.services === undefined ? {} : { services: alerts.services.filter(readable(reads)) })
})
