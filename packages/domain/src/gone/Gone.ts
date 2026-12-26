import {
  type DiskHolds,
  type GoneKind,
  type HomeOffline,
  type JournalMetadatum,
  say,
  sayCount,
  sayNumber
} from "@quai/api"
import { Clock, Context, Effect, Layer } from "effect"
import { Devices } from "../home/Devices.ts"
import { Journal } from "../journal/Journal.ts"
import { Apns } from "../push/Apns.ts"
import { sendPlain } from "../push/PlainNotification.ts"

/**
 * Something gone (GLOSSARY): what Upcoming showed as going, done by the stack on its own. An
 * integration's reading, as an alert's state is: the integration logs what happened, Gone notifies.
 */
export interface GoneItem {
  readonly _tag: "Gone"
  readonly kind: GoneKind
  readonly source: "reclaimerr" | "cleanuparr"
  /** When the service did it, epoch milliseconds. */
  readonly at: number
  /** As the service names it: "Vampire Diaries S07", a release name. */
  readonly title: string
  /** Who did what, and the space back when sure: "Deleted by Reclaimerr · 24 GB back". */
  readonly detail: string
  /** The space surely back, for its disk mark. */
  readonly spaceBack?: number
  /** Why none came back, when Quai is sure: the copies that still hold its files. */
  readonly copiesLeft?: CopiesLeft
  /** What it was, when the service says: the disks holding it get its mark, else every media disk. */
  readonly holds?: DiskHolds
  /** Reclaimerr moved it rather than deleting it. */
  readonly moved?: boolean
}

/**
 * The copies still holding the files of what is gone (GLOSSARY: copy): the torrents seeding them,
 * or a copy that is no torrent's (the library's, or one left elsewhere on the disk).
 */
export type CopiesLeft = { readonly torrents: number } | { readonly elsewhere: true }

/** What happened longer ago than this goes to the journal only: a notification would come too late. */
export const freshForMs = 3600_000

export const goneItem = (item: Omit<GoneItem, "_tag">): GoneItem => ({ _tag: "Gone", ...item })

/** "Vampire Diaries S07 is gone". */
export const goneTitle = (item: Pick<GoneItem, "title">) =>
  say({ en: `${item.title} is gone`, fr: `${item.title} n'est plus là` })

/** Whether it happened recently enough to be notified. */
export const isFresh = (item: Pick<GoneItem, "at">, now: number) => now - item.at <= freshForMs

/** "24 GB", "1.2 TB", "650 MB": decimal units, like the iPhone's. */
export const sizeText = (bytes: number) => {
  const gigabytes = bytes / 1e9
  if (gigabytes >= 1000) {
    const terabytes = sayNumber(gigabytes / 1000, 1)
    return say({ en: `${terabytes} TB`, fr: `${terabytes}\u00a0To` })
  }
  if (gigabytes >= 1) return say({ en: `${Math.round(gigabytes)} GB`, fr: `${Math.round(gigabytes)}\u00a0Go` })
  const megabytes = Math.max(1, Math.round(bytes / 1e6))
  return say({ en: `${megabytes} MB`, fr: `${megabytes}\u00a0Mo` })
}

/** "24 GB back" when space surely came back, nothing otherwise. */
const spaceBackWords = (bytes: number | undefined) =>
  bytes === undefined || bytes <= 0
    ? ""
    : say({ en: `${sizeText(bytes)} back`, fr: `${sizeText(bytes)} récupérés` })

/** "2 torrents still seed its files", "a copy still holds its files": nothing when Quai can't say. */
const copiesHoldingWords = (left: CopiesLeft | undefined) => {
  if (left === undefined) return ""
  if ("elsewhere" in left) {
    return say({ en: "a copy still holds its files", fr: "une copie contient encore ses fichiers" })
  }
  return sayCount(left.torrents, {
    en: ["1 torrent still seeds its files", `${left.torrents} torrents still seed its files`],
    fr: [
      `${left.torrents} torrent garde encore ses fichiers en seed`,
      `${left.torrents} torrents gardent encore ses fichiers en seed`
    ]
  })
}

/** Words after others: " · 24 GB back". Nothing stays nothing. */
const after = (words: string) => words === "" ? "" : ` · ${words}`

/** " · 24 GB back" when space surely came back, nothing otherwise. */
export const spaceBackText = (bytes: number | undefined) => after(spaceBackWords(bytes))

/** " · 2 torrents still seed its files", " · a copy still holds its files": nothing when Quai can't say. */
export const copiesLeftText = (left: CopiesLeft | undefined) => after(copiesHoldingWords(left))

/** What a gone says after who did it: the space back when sure, else the copies left when sure. */
export const outcomeText = (spaceBack: number | undefined, left: CopiesLeft | undefined) =>
  spaceBackText(spaceBack) || copiesLeftText(left)

/** The same, as the journal's metadata: `Space` · `24 GB back`, `Files` · `2 torrents still seed its files`. */
export const outcomeMetadata = (
  spaceBack: number | undefined,
  left: CopiesLeft | undefined
): ReadonlyArray<JournalMetadatum> => {
  const back = spaceBackWords(spaceBack)
  if (back !== "") return [{ label: say({ en: "Space", fr: "Espace" }), value: back }]
  const holding = copiesHoldingWords(left)
  return holding === "" ? [] : [{ label: say({ en: "Files", fr: "Fichiers" }), value: holding }]
}

/** A mark's words for the copies left: " · 2 torrents left", " · a copy left". */
export const copiesLeftWords = (left: CopiesLeft | undefined) => {
  if (left === undefined) return ""
  if ("elsewhere" in left) return say({ en: " · a copy left", fr: " · une copie restante" })
  return sayCount(left.torrents, {
    en: [" · 1 torrent left", ` · ${left.torrents} torrents left`],
    fr: [` · ${left.torrents} torrent restant`, ` · ${left.torrents} torrents restants`]
  })
}

/**
 * Gone: a notification to the iPhones that turned its kind
 * on, when it is fresh (its journal line is the integration's). Never fails: an offline home or a
 * refused push is logged.
 */
export class Gone extends Context.Service<Gone, {
  readonly notify: (item: GoneItem) => Effect.Effect<void>
  /** The kinds an iPhone turned on: nothing is watched for the others. */
  readonly wanted: Effect.Effect<ReadonlyArray<GoneKind>, HomeOffline>
}>()("quai/Gone") {
  static readonly layer = Layer.effect(
    Gone,
    Effect.gen(function*() {
      const devices = yield* Devices
      const apns = yield* Apns
      const journal = yield* Journal

      const notify = (item: GoneItem) =>
        Effect.gen(function*() {
          if (!isFresh(item, yield* Clock.currentTimeMillis)) return
          const recipients = yield* devices.goneRecipients(item.kind)
          yield* sendPlain({ apns, devices, journal }, recipients, {
            title: goneTitle(item),
            body: item.detail,
            thread: `gone.${item.kind}`
          })
        }).pipe(Effect.catchTag("HomeOffline", (error) => Effect.logWarning(`gone not notified: ${error.message}`)))

      return { notify, wanted: devices.goneWanted }
    })
  )
}
