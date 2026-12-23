import {
  type IntegrationSource,
  isDataEvent,
  type JournalNote,
  type JournalSource,
  journalSourceNames
} from "@quai/api"
import type { FlowEvent } from "../flows/Events.ts"

/** The journal's source for an integration's service: Quai's own checks keep the `cloud` source they were logged under. */
export type From = IntegrationSource

export const sourceOf = (service: From): JournalSource => service === "quai" ? "cloud" : service

/**
 * What an event from a service means, in one plain line; null for the data events (a download's
 * progress, a playback's position), which change only numbers.
 */
export const eventNote = (event: FlowEvent, from: From): JournalNote | null => {
  const subject = event.subject
  if (isDataEvent(event.type) || subject === undefined) return null
  const source = sourceOf(from)
  const name = journalSourceNames[source]
  const title = subject.title
  const note = (text: string, subline: string): JournalNote => ({
    level: "info",
    source,
    kind: event.type,
    text,
    headline: title,
    subline,
    subject: subject.key,
    title,
    ...(event.metadata === undefined ? {} : { metadata: event.metadata })
  })
  const on = subject.kind === "playback" ? ` on ${subject.player}` : ""
  const requester = subject.kind === "request" ? subject.requester : "Someone"
  const refused = event.values?.detail === "Removed" ? "removed" : "declined"
  switch (event.type) {
    case "media.added":
      return note(`${title} added to ${name}`, "Added")
    case "media.grabbed":
      return note(`${name} grabbed a release of ${title}`, "Grabbed")
    case "media.imported":
      return note(`${name} imported ${title}`, "Imported")
    case "media.importBlocked":
      return note(`${name} can't import ${title} on its own: it's in To fix`, "Import blocked: it's in To fix")
    case "download.removed":
      return note(`${title}: the download is gone before its import`, "Download gone before its import")
    case "media.available":
      return note(`${title} is available in ${name}`, "Available")
    case "playback.started":
      return note(`${title} started playing${on}`, `Started playing${on}`)
    case "playback.stopped":
      return note(`${title} stopped${on}`, `Stopped${on}`)
    case "request.pending":
      return note(
        `${requester} asked for ${title}: waiting for approval`,
        `${requester} asked for it: waiting for approval`
      )
    case "request.approved":
      return note(`The request for ${title} was approved`, "Request approved")
    case "request.declined":
      return note(`The request for ${title} was ${refused}`, `Request ${refused}`)
    default:
      return null
  }
}
