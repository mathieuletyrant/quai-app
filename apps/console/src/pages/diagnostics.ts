import type { CloudLink, HomeOverview, HomeUpdate, LinkEvent } from "@quai/api"
import { duration } from "../format.ts"
import { tell } from "../text.ts"
import { versionLabel } from "./shell.ts"

/** Where a release's notes are: the version's tag on GitHub. */
export const releaseNotesUrl = (update: HomeUpdate) =>
  `https://github.com/mathieuletyrant/quai-app/releases/tag/v${update.version}`

/** The notice's title: "Quai Home v3.16.0 is out". */
export const updateTitle = (update: HomeUpdate) =>
  tell({
    en: `Quai Home ${versionLabel(update.version)} is out`,
    fr: `Quai Home ${versionLabel(update.version)} est sorti`
  })

/** "just now", "4 min ago", "3 h ago": how long ago, in the console's words. */
export const ago = (at: number, now: number) => {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes === 0) return tell({ en: "just now", fr: "à l'instant" })
  return tell({ en: `${duration(minutes)} ago`, fr: `il y a ${duration(minutes)}` })
}

/** "in 4 min", "now": how long until, in the console's words. */
export const inTime = (at: number, now: number) => {
  const minutes = Math.ceil(Math.max(0, at - now) / 60_000)
  if (minutes === 0) return tell({ en: "now", fr: "maintenant" })
  return tell({ en: `in ${duration(minutes)}`, fr: `dans ${duration(minutes)}` })
}

/** "connection refused, 4 min ago". */
export const eventText = (event: LinkEvent, now: number) => `${event.reason}, ${ago(event.at, now)}`

/** The refusal in one line, with the next try: "this Cloud speaks…; next try in 58 min". */
export const refusalText = (refused: NonNullable<CloudLink["refused"]>, now: number) =>
  tell({
    en: `${refused.reason}; next try ${inTime(refused.retryAt, now)}`,
    fr: `${refused.reason}\u00a0; prochain essai ${inTime(refused.retryAt, now)}`
  })

/** An epoch time as ISO 8601, in a report people paste somewhere else. */
const iso = (at: number) => new Date(at).toISOString()

/**
 * What to paste in a bug report: where this Quai Home and its link to Quai Cloud stand, in plain
 * text. Never a key, a password or a token: the home id and the addresses only. In English whatever
 * the console's language: it is read where the bug is reported, not here.
 */
export const diagnosticsReport = (overview: HomeOverview, now: number): string => {
  const { cloud } = overview
  const lines: Array<string> = [
    `Quai Home ${overview.version} (protocol ${overview.protocol})`,
    `Home id: ${overview.homeId}`,
    ...(overview.update === undefined ? [] : [`Update available: ${overview.update.version}`]),
    `Quai Cloud: ${cloud.configured ? cloud.url ?? "set" : "not set (QUAI_CLOUD_URL)"}`,
    `Link: ${cloud.linked ? "linked" : "not linked"}`,
    ...(cloud.version === undefined ? [] : [`Quai Cloud version: ${cloud.version}`]),
    ...(cloud.linkedSince === undefined ? [] : [`Linked since: ${iso(cloud.linkedSince)}`]),
    ...(cloud.attempts === undefined || cloud.attempts === 0 ? [] : [`Tries since last linked: ${cloud.attempts}`]),
    ...(cloud.lastDrop === undefined
      ? []
      : [`Last drop: ${cloud.lastDrop.reason} (${iso(cloud.lastDrop.at)})`]),
    ...(cloud.refused === undefined
      ? []
      : [`Refused: ${cloud.refused.reason} (${iso(cloud.refused.at)}, next try ${iso(cloud.refused.retryAt)})`]),
    ...(cloud.previousUrl === undefined ? [] : [`Previous Quai Cloud: ${cloud.previousUrl}`]),
    `Report made: ${iso(now)}`
  ]
  return lines.join("\n")
}
