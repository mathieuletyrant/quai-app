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

/** An account's key is a long run of letters and digits mixed; an id, a slug or a UUID has none that long. */
const keyLike = /(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{16,}/i
/** What a page is asked by: a number ("id=42") or a plain word ("page=details"). Anything else may be a key. */
const plainValue = /^(?:\d{1,12}|[a-z][a-z_-]{0,19})$/i

/**
 * The address of a release's page on its indexer's site, without what could be the account's key: what follows the
 * `?` keeps only plain values. None when a key may be in its path, or when nothing is left of what names the page.
 */
export const releasePageUrl = (infoUrl: string | null | undefined): string | undefined => {
  const page = URL.parse(infoUrl ?? "")
  if (page === null || !/^https?:$/.test(page.protocol) || keyLike.test(page.pathname)) return undefined
  const asked = [...page.searchParams]
  const plain = asked.filter(([name, value]) => plainValue.test(name) && plainValue.test(value))
  // An id that looks like a key ("?page=details&id=6f1e…") is left out with them: no link rather than to another page.
  const namesPage = plain.length === asked.length || /\d/.test(page.pathname) ||
    plain.some(([, value]) => /^\d+$/.test(value))
  if (!namesPage) return undefined
  const query = new URLSearchParams(plain).toString()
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
