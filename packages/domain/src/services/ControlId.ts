/**
 * How a service control's id is written, and read back: the only code that knows
 * (GLOSSARY: service control). The app sends it back as it got it.
 */

/** What a control id names. */
export type ControlRef =
  | { readonly _tag: "PauseDownloads" }
  | { readonly _tag: "Indexer"; readonly indexerId: number }

/** qBittorrent's "Pause every download". */
export const pauseDownloads = "qbittorrent-pause"

/** One Prowlarr indexer's switch, by Prowlarr's id of it. */
export const indexer = (indexerId: number) => `prowlarr-indexer-${indexerId}`

/** What an id names; undefined for an id Quai never made. */
export const parse = (id: string): ControlRef | undefined => {
  if (id === pauseDownloads) return { _tag: "PauseDownloads" }
  const found = /^prowlarr-indexer-([1-9]\d{0,9})$/.exec(id)
  return found === null ? undefined : { _tag: "Indexer", indexerId: Number(found[1]) }
}
