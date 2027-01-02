import type { ReleaseRecord } from "../integrations/arr.ts"

/** What an indexer says of a release through Radarr's or Sonarr's indexer flags. */
interface FlagMeaning {
  readonly freeleechPercent?: number
  readonly internal?: true
}

/** Radarr names its flags. `25` and `75` are the share that is free, whatever its source's comments say. */
const radarrFlags: Readonly<Record<string, FlagMeaning>> = {
  G_Freeleech: { freeleechPercent: 100 },
  G_Freeleech75: { freeleechPercent: 75 },
  G_Halfleech: { freeleechPercent: 50 },
  G_Freeleech25: { freeleechPercent: 25 },
  G_Internal: { internal: true },
  AHD_Internal: { internal: true }
}

/** Sonarr adds its flags up in one number, with values of its own. */
const sonarrFlags: ReadonlyArray<readonly [bit: number, meaning: FlagMeaning]> = [
  [1, { freeleechPercent: 100 }],
  [32, { freeleechPercent: 75 }],
  [2, { freeleechPercent: 50 }],
  [64, { freeleechPercent: 25 }],
  [8, { internal: true }]
]

const meaningsOf = (flags: ReleaseRecord["indexerFlags"]): ReadonlyArray<FlagMeaning> =>
  typeof flags === "number"
    ? sonarrFlags.flatMap(([bit, meaning]) => (flags & bit) === 0 ? [] : [meaning])
    : (flags ?? []).flatMap((name) => radarrFlags[name] ?? [])

/** The parameters that name a release: an id, whatever it looks like (Usenet's are hashes). */
const idParameter = /^(?:id|tid|torrent_?id|guid|hash|info_?hash)$/i
const idValue = /^[\w-]{1,64}$/
/** Those that name a kind of page, by a plain word: "page=torrent-details". */
const pageParameter = /^(?:page|p|action|do|view|mode)$/i
const pageValue = /^[a-z][a-z_-]{0,19}$/i

/** A key is a long run of letters and digits mixed. A slug has none that long, and a UUID names a release. */
const keyLike = /(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{12,}/i
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** What answers a path's every page ("details.php"), and a version ("v2"): their digits name no release. */
const namesNoRelease = /\.(?:php|aspx?|cgi)$|^v\d+$/i

/** Whether a part of the path may be the account's key; not the hash right after "details", a Usenet release's id. */
const mayBeKey = (segment: string, before: string | undefined) =>
  !uuid.test(segment) && !(before === "details" && /^[0-9a-f]{32,40}$/i.test(segment)) && keyLike.test(segment)

/**
 * The address of a release's page on its indexer's site, with nothing that could be the account's key: after the
 * `?`, only the parameters known to name a page are kept. None when a key may be elsewhere in it, or when what is
 * left doesn't name the release: no link rather than one to another page.
 */
export const releasePageUrl = (infoUrl: string | null | undefined): string | undefined => {
  const page = URL.parse(infoUrl ?? "")
  // A route after the `#` is a page of its own, and is left out like all that follows it.
  if (page === null || !/^https?:$/.test(page.protocol) || page.hash.includes("/")) return undefined
  const segments = page.pathname.split("/").filter((segment) => segment !== "")
  if (keyLike.test(page.hostname) || segments.some((segment, index) => mayBeKey(segment, segments[index - 1]))) {
    return undefined
  }
  const asked = [...page.searchParams]
  const ids = asked.filter(([name]) => idParameter.test(name))
  if (ids.some(([, value]) => !idValue.test(value))) return undefined
  const namesRelease = ids.length > 0 || segments.some((segment) => /\d/.test(segment) && !namesNoRelease.test(segment))
  if (!namesRelease) return undefined
  const kept = asked.filter(([name, value]) =>
    idParameter.test(name) || (pageParameter.test(name) && pageValue.test(value))
  )
  const query = new URLSearchParams(kept).toString()
  return `${page.origin}${page.pathname}${query === "" ? "" : `?${query}`}`
}

const said = (text: string | null | undefined) => text?.trim() || undefined

/** What the app shows on a release's page beyond its row: only what the service says. */
export const releaseFacts = (record: ReleaseRecord) => {
  const meanings = meaningsOf(record.indexerFlags)
  const freeleechPercent = Math.max(0, ...meanings.map((meaning) => meaning.freeleechPercent ?? 0))
  const pageUrl = releasePageUrl(record.infoUrl)
  const releaseGroup = said(record.releaseGroup)
  const edition = said(record.edition)
  return {
    ...(pageUrl === undefined ? {} : { pageUrl }),
    ...(freeleechPercent === 0 ? {} : { freeleechPercent }),
    ...(releaseGroup === undefined ? {} : { releaseGroup }),
    ...(meanings.some(({ internal }) => internal) ? { internal: true } : {}),
    ...(edition === undefined ? {} : { edition })
  }
}
