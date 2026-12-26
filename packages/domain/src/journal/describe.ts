import {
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
    ? [{ label: say({ en: "Player", fr: "Lecteur" }), value: subject.player }]
    : []
  const on = subject.kind === "playback" ? say({ en: ` on ${subject.player}`, fr: ` sur ${subject.player}` }) : ""
  const requester = subject.kind === "request" ? subject.requester : say({ en: "Someone", fr: "Quelqu'un" })
  // Seerr's integration says which in the event's detail, written in every language: its English is read.
  const removed = inLanguage(event.values?.detail ?? "", "en") === "Removed"
  switch (event.type) {
    case "media.added":
      return note(
        say({ en: `${title} added to ${name}`, fr: `${title} ajouté à ${name}` }),
        say({ en: "Added", fr: "Ajouté" })
      )
    case "media.grabbed":
      return note(
        say({ en: `${name} grabbed a release of ${title}`, fr: `${name} a récupéré une release de ${title}` }),
        say({ en: "Grabbed", fr: "Récupéré" })
      )
    case "media.imported":
      return note(
        say({ en: `${name} imported ${title}`, fr: `${name} a importé ${title}` }),
        say({ en: "Imported", fr: "Importé" })
      )
    case "media.importBlocked":
      return note(
        say({
          en: `${name} can't import ${title} on its own: it's in To fix`,
          fr: `${name} ne peut pas importer ${title} tout seul\u00a0: c'est dans À corriger`
        }),
        say({ en: "Import blocked: it's in To fix", fr: "Import bloqué\u00a0: c'est dans À corriger" })
      )
    case "download.removed":
      return note(
        say({
          en: `${title}: the download is gone before its import`,
          fr: `${title}\u00a0: le téléchargement a disparu avant son import`
        }),
        say({ en: "Download gone before its import", fr: "Téléchargement disparu avant son import" })
      )
    case "media.available":
      return note(
        say({ en: `${title} is available in ${name}`, fr: `${title} est disponible dans ${name}` }),
        say({ en: "Available", fr: "Disponible" })
      )
    case "playback.started":
      return note(
        say({ en: `${title} started playing${on}`, fr: `La lecture de ${title} a commencé${on}` }),
        say({ en: "Started playing", fr: "Lecture lancée" }),
        player
      )
    case "playback.stopped":
      return note(
        say({ en: `${title} stopped${on}`, fr: `La lecture de ${title} s'est arrêtée${on}` }),
        say({ en: "Stopped", fr: "Lecture arrêtée" }),
        player
      )
    case "request.pending":
      return note(
        say({
          en: `${requester} asked for ${title}: waiting for approval`,
          fr: `${requester} a demandé ${title}\u00a0: en attente d'approbation`
        }),
        say({ en: "Waiting for approval", fr: "En attente d'approbation" }),
        subject.kind === "request" ? [{ label: say({ en: "For", fr: "Pour" }), value: subject.requester }] : []
      )
    case "request.approved":
      return note(
        say({ en: `The request for ${title} was approved`, fr: `La demande de ${title} a été approuvée` }),
        say({ en: "Request approved", fr: "Demande approuvée" })
      )
    case "request.declined":
      return removed
        ? note(
          say({ en: `The request for ${title} was removed`, fr: `La demande de ${title} a été retirée` }),
          say({ en: "Request removed", fr: "Demande retirée" })
        )
        : note(
          say({ en: `The request for ${title} was declined`, fr: `La demande de ${title} a été refusée` }),
          say({ en: "Request declined", fr: "Demande refusée" })
        )
    default:
      return null
  }
}
