import type { DownloadStanding, RatioReading, TrackerDownload } from "@quai/api"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"
import { trackerHost } from "../storage/SeedingOnly.ts"

/**
 * Parents whose subdomains are each a site of their own: the demo home's made-up trackers
 * (`demo.ts`) all live under Quai's demo, "aurora.demo.quai.stream", "lantern.demo.quai.stream".
 */
const sharedParents = ["demo.quai.stream"]

/**
 * The site a host belongs to, its last two labels: "tracker.c411.org" and "c411.org" are one site,
 * "api.v3x.club" and "tracker.v3x.club" another. A tracker's announce host is rarely its web host.
 */
export const siteOf = (host: string) => {
  const labels = host.toLowerCase().split(".").filter((label) => label !== "")
  const shared = sharedParents.find((parent) => labels.join(".").endsWith(`.${parent}`))
  return labels.slice(shared === undefined ? -2 : -(shared.split(".").length + 1)).join(".")
}

/** The site of a URL ("https://tracker.c411.org/announce/…" → "c411.org"); undefined when it isn't one. */
export const siteOfUrl = (url: string | undefined): string | undefined => {
  const host = trackerHost(url)
  return host === undefined ? undefined : siteOf(host)
}

/**
 * Less than this share of its size taken from peers: its files were on the disk already (a
 * cross-seed, or a release seeded again), and the tracker counted nearly nothing.
 */
const freeShare = 0.01

/** What a torrent took and sent; a client that doesn't say is read from its ratio, its size taken. */
const countsOf = (torrent: FinishedTorrent) => {
  const downloaded = torrent.downloaded ?? torrent.size
  return { downloaded, uploaded: torrent.uploaded ?? torrent.ratio * downloaded }
}

/** GLOSSARY: Standing: free when it took nearly nothing, else 1 or more, or below 1. */
export const standingOf = (size: number, downloaded: number, uploaded: number): DownloadStanding => {
  if (downloaded <= 0 || downloaded < size * freeShare) return "free"
  return uploaded >= downloaded ? "oneOrMore" : "belowOne"
}

/** A torrent as one of a tracker's downloads, before its ratio effect. */
export const trackerDownload = (torrent: FinishedTorrent): TrackerDownload => {
  const { downloaded, uploaded } = countsOf(torrent)
  const standing = standingOf(torrent.size, downloaded, uploaded)
  return {
    hash: torrent.hash.toLowerCase(),
    name: torrent.name,
    addedAt: (torrent.added_on ?? 0) * 1000,
    sizeBytes: torrent.size,
    downloadedBytes: downloaded,
    uploadedBytes: uploaded,
    standing,
    ...(standing === "free" ? {} : { ratio: uploaded / downloaded }),
    toUploadBytes: standing === "belowOne" ? downloaded - uploaded : 0
  }
}

/** The ratio when it was downloaded: the last reading before, else the first after, else the one now. */
const ratioAt = (at: number, readings: ReadonlyArray<RatioReading>, now: number | undefined) => {
  const before = readings.filter((reading) => reading.at <= at).at(-1)
  return before?.ratio ?? readings[0]?.ratio ?? now
}

/** What the tracker says it counts now, what Quai read of its ratio over time. */
export interface TrackerCounts {
  readonly ratio?: number | undefined
  readonly downloadedBytes?: number | undefined
  readonly readings: ReadonlyArray<RatioReading>
}

/**
 * GLOSSARY: Ratio effect. Each download's, newest first: the ratio then, times what it took, over
 * what the tracker had counted down with it. What was counted before it is today's count less what
 * it and every later download took: a download the client no longer has is in the tracker's count,
 * so the older ones come out a little small, never wrong in sign. None without the tracker's count.
 */
export const withRatioEffects = (
  downloads: ReadonlyArray<TrackerDownload>,
  counts: TrackerCounts
): ReadonlyArray<TrackerDownload> => {
  const total = counts.downloadedBytes
  if (total === undefined) return downloads
  let takenSince = 0
  return downloads.map((download) => {
    if (download.standing === "free") return download
    takenSince += download.downloadedBytes
    const before = total - takenSince
    const ratio = ratioAt(download.addedAt, counts.readings, counts.ratio)
    if (before <= 0 || ratio === undefined) return download
    return {
      ...download,
      ratioEffect: -ratio * download.downloadedBytes / (before + download.downloadedBytes)
    }
  })
}

/**
 * GLOSSARY: Tracker downloads. The finished torrents announcing to one of these sites, added since
 * `from` (epoch milliseconds), newest first. A public torrent is left out: its tracker is no account's.
 */
export const downloadsOf = (
  torrents: ReadonlyArray<FinishedTorrent>,
  sites: ReadonlySet<string>,
  from: number
): ReadonlyArray<TrackerDownload> =>
  torrents
    .filter((torrent) => {
      const site = siteOfUrl(torrent.tracker)
      return torrent.private !== false && site !== undefined && sites.has(site) &&
        (torrent.added_on ?? 0) * 1000 >= from
    })
    .map(trackerDownload)
    .sort((left, right) => right.addedAt - left.addedAt)
