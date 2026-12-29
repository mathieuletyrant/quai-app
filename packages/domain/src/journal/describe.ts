import {
  actionCatalog,
  type ActionType,
  inLanguage,
  type IntegrationSource,
  isDataEvent,
  type JournalMetadatum,
  type JournalNote,
  type JournalSource,
  journalSourceNames,
  say
} from "@quai/api"
import type { FlowEvent } from "../flows/Events.ts"

/** The journal's source for an integration's service: Quai's own checks keep the `cloud` source they were logged under. */
export type From = IntegrationSource

export const sourceOf = (service: From): JournalSource => service === "quai" ? "cloud" : service

/** An entry's metadata, no key at all when there is none. */
export const withMetadata = (metadata: ReadonlyArray<JournalMetadatum>): Pick<JournalNote, "metadata"> =>
  metadata.length === 0 ? {} : { metadata }

/** The line of a button pressed, on a Live Activity or in the app. */
export const pressedNote = (
  action: ActionType,
  { service, subject, title }: { readonly service: From; readonly subject: string; readonly title: string }
): JournalNote => ({
  level: "info",
  source: sourceOf(service),
  kind: `action.${action}`,
  text: say("actionRunner.pressed", { label: actionCatalog.find((entry) => entry.type === action)!.label, title }),
  subject,
  title
})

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
  const note = (
    text: string,
    subline: string,
    metadata: ReadonlyArray<JournalMetadatum> = []
  ): JournalNote => ({
    level: "info",
    source,
    kind: event.type,
    text,
    headline: title,
    subline,
    subject: subject.key,
    title,
    ...withMetadata([...metadata, ...(event.metadata ?? [])])
  })
  const player = subject.kind === "playback"
    ? [{ label: say("describe.player"), value: subject.player }]
    : []
  const on = subject.kind === "playback" ? say("describe.onPlayer", { player: subject.player }) : ""
  const requester = subject.kind === "request" ? subject.requester : say("describe.someone")
  // Seerr's integration says which in the event's detail, written in every language: its English is read.
  const removed = inLanguage(event.values?.detail ?? "", "en") === "Removed"
  switch (event.type) {
    case "media.added":
      return note(
        say("describe.addedText", { title, name }),
        say("describe.added")
      )
    case "media.grabbed":
      return note(
        say("describe.grabbedText", { name, title }),
        say("describe.grabbed")
      )
    case "media.imported":
      return note(
        say("describe.importedText", { name, title }),
        say("describe.imported")
      )
    case "media.importBlocked":
      return note(
        say("describe.importBlockedText", { name, title }),
        say("describe.importBlocked")
      )
    case "download.removed":
      return note(
        say("describe.downloadGoneText", { title }),
        say("describe.downloadGone")
      )
    case "media.available":
      return note(
        say("describe.availableText", { title, name }),
        say("describe.available")
      )
    case "playback.started":
      return note(
        say("describe.playbackStartedText", { title, on }),
        say("describe.playbackStarted"),
        player
      )
    case "playback.stopped":
      return note(
        say("describe.playbackStoppedText", { title, on }),
        say("describe.playbackStopped"),
        player
      )
    case "request.pending":
      return note(
        say("describe.requestWaitingText", { requester, title }),
        say("describe.requestWaiting"),
        subject.kind === "request" ? [{ label: say("describe.requestFor"), value: subject.requester }] : []
      )
    case "request.approved":
      return note(
        say("describe.requestApprovedText", { title }),
        say("describe.requestApproved")
      )
    case "request.declined":
      return removed
        ? note(
          say("describe.requestRemovedText", { title }),
          say("describe.requestRemoved")
        )
        : note(
          say("describe.requestDeclinedText", { title }),
          say("describe.requestDeclined")
        )
    default:
      return null
  }
}
