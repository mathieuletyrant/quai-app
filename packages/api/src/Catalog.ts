import type { ActionType, EventType, Flow, FlowSubject, ServiceName, StepShow } from "./Activity.ts"
import { inLanguage, Language, say } from "./Language.ts"
import { DownloadClientService, MediaServerService } from "./Service.ts"

/**
 * Every event a flow can use, with its subject, the services that produce it, and how the app
 * names it. On the server, each service's integration (packages/domain/src/integrations) emits them.
 */
export const catalog: ReadonlyArray<{
  readonly type: EventType
  readonly subject: FlowSubject
  readonly label: string
  readonly data: boolean
  readonly services: ReadonlyArray<ServiceName>
}> = [
  {
    type: "media.added",
    subject: "media",
    label: say({ en: "Added (Radarr)", fr: "Ajouté (Radarr)" }),
    data: false,
    services: ["radarr"]
  },
  {
    type: "media.grabbed",
    subject: "media",
    label: say({ en: "Release grabbed (Radarr, Sonarr)", fr: "Release récupérée (Radarr, Sonarr)" }),
    data: false,
    services: ["radarr", "sonarr"]
  },
  {
    type: "media.downloaded",
    subject: "media",
    label: say({ en: "Downloaded (the download client)", fr: "Téléchargé (le client de téléchargement)" }),
    data: false,
    services: DownloadClientService.literals
  },
  {
    type: "media.imported",
    subject: "media",
    label: say({ en: "Imported (Radarr, Sonarr)", fr: "Importé (Radarr, Sonarr)" }),
    data: false,
    services: ["radarr", "sonarr"]
  },
  {
    type: "media.importBlocked",
    subject: "media",
    label: say({ en: "Import needs you (Radarr, Sonarr)", fr: "L'import a besoin de vous (Radarr, Sonarr)" }),
    data: true,
    services: ["radarr", "sonarr"]
  },
  {
    type: "media.available",
    subject: "media",
    label: say({ en: "Available on the media server", fr: "Disponible sur le serveur multimédia" }),
    data: false,
    services: MediaServerService.literals
  },
  {
    type: "download.progress",
    subject: "media",
    label: say({
      en: "Download progress (the download client)",
      fr: "Progression du téléchargement (le client de téléchargement)"
    }),
    data: true,
    services: DownloadClientService.literals
  },
  {
    type: "download.removed",
    subject: "media",
    label: say({
      en: "Download gone before its import (a torrent client)",
      fr: "Téléchargement disparu avant son import (un client torrent)"
    }),
    data: true,
    services: ["qbittorrent", "transmission", "deluge", "rtorrent"]
  },
  {
    type: "playback.started",
    subject: "playback",
    label: say({ en: "Playback started (the media server)", fr: "Lecture lancée (le serveur multimédia)" }),
    data: false,
    services: MediaServerService.literals
  },
  {
    type: "playback.progress",
    subject: "playback",
    label: say({ en: "Playback position (the media server)", fr: "Position de la lecture (le serveur multimédia)" }),
    data: true,
    services: MediaServerService.literals
  },
  {
    type: "playback.stopped",
    subject: "playback",
    label: say({ en: "Playback stopped (the media server)", fr: "Lecture arrêtée (le serveur multimédia)" }),
    data: false,
    services: MediaServerService.literals
  },
  {
    type: "request.pending",
    subject: "request",
    label: say({ en: "Request waiting for approval (Seerr)", fr: "Demande en attente d'approbation (Seerr)" }),
    data: false,
    services: ["seerr"]
  },
  {
    type: "request.approved",
    subject: "request",
    label: say({ en: "Request approved (Seerr)", fr: "Demande approuvée (Seerr)" }),
    data: false,
    services: ["seerr"]
  },
  {
    type: "request.declined",
    subject: "request",
    label: say({ en: "Request declined (Seerr)", fr: "Demande refusée (Seerr)" }),
    data: false,
    services: ["seerr"]
  }
]

/**
 * Every button a step can offer. A playback's go to the media server it plays on (`playbackServer`):
 * the catalog names Jellyfin, the one every app reads.
 */
export const actionCatalog: ReadonlyArray<{
  readonly type: ActionType
  readonly subject: FlowSubject
  readonly label: string
  readonly service: ServiceName
}> = [
  {
    type: "playback.playPause",
    subject: "playback",
    label: say({ en: "Play / Pause", fr: "Lecture / Pause" }),
    service: "jellyfin"
  },
  { type: "playback.stop", subject: "playback", label: say({ en: "Stop", fr: "Arrêter" }), service: "jellyfin" },
  { type: "request.approve", subject: "request", label: say({ en: "Approve", fr: "Approuver" }), service: "seerr" },
  { type: "request.decline", subject: "request", label: say({ en: "Decline", fr: "Refuser" }), service: "seerr" }
]

export const actionSubject = (type: ActionType): FlowSubject =>
  actionCatalog.find((action) => action.type === type)!.subject

export const subjectOf = (type: EventType): FlowSubject => catalog.find((event) => event.type === type)!.subject
export const isDataEvent = (type: EventType): boolean => catalog.find((event) => event.type === type)!.data

/** What a step can show for each kind of flow: the values its data events carry. */
export const stepShows: Record<FlowSubject, ReadonlyArray<keyof StepShow>> = {
  media: ["progress", "speed", "eta"],
  // The countdown draws the bar too (held where it is while paused).
  playback: ["timer"],
  request: []
}

const sameIdProblem = (flow: Flow) =>
  new Set(flow.steps.map((step) => step.id)).size !== flow.steps.length
    ? say({ en: "Two steps have the same id.", fr: "Deux étapes ont le même identifiant." })
    : null

/** A step starts on an event that starts a step of this kind of flow. */
const stepEventProblem = (flow: Flow) => {
  for (const step of flow.steps) {
    if (isDataEvent(step.on)) {
      return say({
        en: `“${step.label}” uses a data event: pick an event that starts a step.`,
        fr:
          `«\u00a0${step.label}\u00a0» utilise un événement de données\u00a0: choisissez un événement qui lance une étape.`
      })
    }
    if (subjectOf(step.on) !== flow.subject) {
      return say({
        en: `“${step.label}” uses an event for another kind of flow.`,
        fr: `«\u00a0${step.label}\u00a0» utilise un événement d'un autre type de flux.`
      })
    }
  }
  return null
}

const buttonProblem = (flow: Flow) => {
  const step = flow.steps.find((candidate) =>
    (candidate.actions ?? []).some((action) => actionSubject(action) !== flow.subject)
  )
  return step === undefined ? null : say({
    en: `“${step.label}” has a button for another kind of flow.`,
    fr: `«\u00a0${step.label}\u00a0» a un bouton d'un autre type de flux.`
  })
}

// A request waits as long as it waits: an expiry would forget it and start it again at the next poll.
const requestExpiryProblem = (flow: Flow) =>
  flow.subject === "request" && flow.expireAfterMinutes !== undefined
    ? say({
      en: "A request flow ends when the request is approved, declined or deleted, not after no news.",
      fr: "Un flux de demande se termine quand la demande est approuvée, refusée ou supprimée, pas sans nouvelles."
    })
    : null

const sameEventProblem = (flow: Flow) =>
  new Set(flow.steps.map((step) => step.on)).size !== flow.steps.length
    ? say({ en: "Two steps start on the same event.", fr: "Deux étapes commencent sur le même événement." })
    : null

/** A flow ends on an event of its kind that no step starts on, or, with one step, after no news. */
const endProblem = (flow: Flow) => {
  if (flow.endOn === undefined) {
    return flow.steps.length < 2 && flow.expireAfterMinutes === undefined
      ? say({
        en: "A one-step flow needs an end event or an end after no news.",
        fr: "Un flux à une seule étape a besoin d'un événement de fin ou d'une fin sans nouvelles."
      })
      : null
  }
  if (isDataEvent(flow.endOn) || subjectOf(flow.endOn) !== flow.subject) {
    return say({ en: "The end event doesn't fit this flow.", fr: "L'événement de fin ne convient pas à ce flux." })
  }
  return flow.steps.some((step) => step.on === flow.endOn)
    ? say({ en: "The end event is also a step's event.", fr: "L'événement de fin est aussi celui d'une étape." })
    : null
}

/**
 * The rules the schema alone can't check, or null when the flow is valid.
 * The server refuses a flow that breaks one, and the app says it on save. The first broken
 * rule is the one told.
 */
/** A name of spaces alone shows as nothing on the iPhone. */
const nameProblem = (flow: Flow) =>
  flow.name.trim() === "" ? say({ en: "Give the flow a name.", fr: "Donnez un nom au flux." }) : null

export const flowProblem = (flow: Flow): string | null =>
  nameProblem(flow) ?? sameIdProblem(flow) ?? stepEventProblem(flow) ?? buttonProblem(flow) ??
    requestExpiryProblem(flow) ??
    sameEventProblem(flow) ?? endProblem(flow)

/** The flows Quai ships with. Editable and resettable in the app; not deletable. */
export const builtInFlows: ReadonlyArray<Flow> = [
  {
    id: "download",
    name: say({ en: "Download", fr: "Téléchargement" }),
    builtIn: true,
    enabled: true,
    color: "#FFC230",
    icon: "arrow.down",
    subject: "media",
    filter: { mediaType: "any" },
    steps: [
      {
        id: "searching",
        label: say({ en: "Searching", fr: "Recherche" }),
        icon: "magnifyingglass",
        on: "media.added",
        show: {}
      },
      {
        id: "downloading",
        label: say({ en: "Downloading", fr: "Téléchargement" }),
        icon: "arrow.down",
        on: "media.grabbed",
        show: { progress: true, speed: true, eta: true }
      },
      // From the download done, when Radarr or Sonarr starts importing it, until the media server has the title.
      {
        id: "importing",
        label: say({ en: "Importing", fr: "Import" }),
        icon: "tray.and.arrow.down.fill",
        on: "media.downloaded",
        show: {}
      },
      {
        id: "available",
        label: say({ en: "Ready to watch", fr: "Prêt à regarder" }),
        icon: "checkmark",
        on: "media.available",
        show: {}
      }
    ],
    lingerMinutes: 15,
    stalledAfterMinutes: 120
  },
  {
    id: "playback",
    name: say({ en: "Playback", fr: "Lecture" }),
    builtIn: true,
    enabled: true,
    color: "#B57EDC",
    icon: "play.fill",
    subject: "playback",
    filter: {},
    steps: [
      {
        id: "playing",
        label: say({ en: "Playing", fr: "Lecture" }),
        icon: "play.fill",
        on: "playback.started",
        show: { timer: true },
        actions: ["playback.playPause", "playback.stop"]
      }
    ],
    endOn: "playback.stopped",
    lingerMinutes: 0,
    expireAfterMinutes: 15
  },
  {
    id: "request",
    name: say({ en: "Requests", fr: "Demandes" }),
    builtIn: true,
    enabled: true,
    color: "#8B8CF8",
    icon: "person.fill.questionmark",
    subject: "request",
    filter: { mediaType: "any" },
    steps: [
      {
        id: "pending",
        label: say({ en: "To approve", fr: "À approuver" }),
        icon: "person.fill.questionmark",
        on: "request.pending",
        show: {},
        actions: ["request.approve", "request.decline"]
      },
      {
        id: "approved",
        label: say({ en: "Approved", fr: "Approuvée" }),
        icon: "checkmark",
        on: "request.approved",
        show: {}
      }
    ],
    endOn: "request.declined",
    lingerMinutes: 5
  }
]

/** Whether a person's text reads as this one of Quai Home's does in some language: they left it as it was shipped. */
const leftAs = (written: string, shipped: string) =>
  written === shipped || Language.literals.some((language) => inLanguage(shipped, language) === written)

/**
 * A built-in flow with the words nobody rewrote in every language again. An iPhone's flows are kept as it saved
 * them, in the one language it read them in: a name or a step's label still as shipped follows the iPhone's
 * language, one its owner rewrote stays as written. A flow of the iPhone's own is as it is.
 */
export const inEveryLanguage = (flow: Flow): Flow => {
  const shipped = builtInFlows.find((builtIn) => builtIn.id === flow.id)
  if (shipped === undefined) return flow
  return {
    ...flow,
    name: leftAs(flow.name, shipped.name) ? shipped.name : flow.name,
    steps: flow.steps.map((step) => {
      const shippedStep = shipped.steps.find((candidate) => candidate.id === step.id)
      return shippedStep !== undefined && leftAs(step.label, shippedStep.label)
        ? { ...step, label: shippedStep.label }
        : step
    })
  }
}
