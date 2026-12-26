import type { ActionType, EventType, Flow, FlowSubject, ServiceName, StepShow } from "./Activity.ts"
import { inLanguage, Language } from "./Language.ts"
import { DownloadClientService, MediaServerService } from "./Service.ts"
import { say } from "./Texts.ts"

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
    label: say("catalog.eventAdded"),
    data: false,
    services: ["radarr"]
  },
  {
    type: "media.grabbed",
    subject: "media",
    label: say("catalog.eventGrabbed"),
    data: false,
    services: ["radarr", "sonarr"]
  },
  {
    type: "media.downloaded",
    subject: "media",
    label: say("catalog.eventDownloaded"),
    data: false,
    services: DownloadClientService.literals
  },
  {
    type: "media.imported",
    subject: "media",
    label: say("catalog.eventImported"),
    data: false,
    services: ["radarr", "sonarr"]
  },
  {
    type: "media.importBlocked",
    subject: "media",
    label: say("catalog.eventImportNeedsYou"),
    data: true,
    services: ["radarr", "sonarr"]
  },
  {
    type: "media.available",
    subject: "media",
    label: say("catalog.eventAvailable"),
    data: false,
    services: MediaServerService.literals
  },
  {
    type: "download.progress",
    subject: "media",
    label: say("catalog.eventDownloadProgress"),
    data: true,
    services: DownloadClientService.literals
  },
  {
    type: "download.removed",
    subject: "media",
    label: say("catalog.eventDownloadGone"),
    data: true,
    services: ["qbittorrent", "transmission", "deluge", "rtorrent"]
  },
  {
    type: "playback.started",
    subject: "playback",
    label: say("catalog.eventPlaybackStarted"),
    data: false,
    services: MediaServerService.literals
  },
  {
    type: "playback.progress",
    subject: "playback",
    label: say("catalog.eventPlaybackPosition"),
    data: true,
    services: MediaServerService.literals
  },
  {
    type: "playback.stopped",
    subject: "playback",
    label: say("catalog.eventPlaybackStopped"),
    data: false,
    services: MediaServerService.literals
  },
  {
    type: "request.pending",
    subject: "request",
    label: say("catalog.eventRequestWaiting"),
    data: false,
    services: ["seerr"]
  },
  {
    type: "request.approved",
    subject: "request",
    label: say("catalog.eventRequestApproved"),
    data: false,
    services: ["seerr"]
  },
  {
    type: "request.declined",
    subject: "request",
    label: say("catalog.eventRequestDeclined"),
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
    label: say("catalog.actionPlayPause"),
    service: "jellyfin"
  },
  { type: "playback.stop", subject: "playback", label: say("catalog.actionStop"), service: "jellyfin" },
  { type: "request.approve", subject: "request", label: say("catalog.actionApprove"), service: "seerr" },
  { type: "request.decline", subject: "request", label: say("catalog.actionDecline"), service: "seerr" }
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
    ? say("catalog.sameId")
    : null

/** A step starts on an event that starts a step of this kind of flow. */
const stepEventProblem = (flow: Flow) => {
  for (const step of flow.steps) {
    if (isDataEvent(step.on)) {
      return say("catalog.dataEvent", { label: step.label })
    }
    if (subjectOf(step.on) !== flow.subject) {
      return say("catalog.otherKindEvent", { label: step.label })
    }
  }
  return null
}

const buttonProblem = (flow: Flow) => {
  const step = flow.steps.find((candidate) =>
    (candidate.actions ?? []).some((action) => actionSubject(action) !== flow.subject)
  )
  return step === undefined ? null : say("catalog.otherKindButton", { label: step.label })
}

// A request waits as long as it waits: an expiry would forget it and start it again at the next poll.
const requestExpiryProblem = (flow: Flow) =>
  flow.subject === "request" && flow.expireAfterMinutes !== undefined
    ? say("catalog.requestExpiry")
    : null

const sameEventProblem = (flow: Flow) =>
  new Set(flow.steps.map((step) => step.on)).size !== flow.steps.length
    ? say("catalog.sameEvent")
    : null

/** A flow ends on an event of its kind that no step starts on, or, with one step, after no news. */
const endProblem = (flow: Flow) => {
  if (flow.endOn === undefined) {
    return flow.steps.length < 2 && flow.expireAfterMinutes === undefined
      ? say("catalog.oneStepEnd")
      : null
  }
  if (isDataEvent(flow.endOn) || subjectOf(flow.endOn) !== flow.subject) {
    return say("catalog.endDoesNotFit")
  }
  return flow.steps.some((step) => step.on === flow.endOn)
    ? say("catalog.endIsStepEvent")
    : null
}

/**
 * The rules the schema alone can't check, or null when the flow is valid.
 * The server refuses a flow that breaks one, and the app says it on save. The first broken
 * rule is the one told.
 */
/** A name of spaces alone shows as nothing on the iPhone. */
const nameProblem = (flow: Flow) => flow.name.trim() === "" ? say("catalog.nameMissing") : null

export const flowProblem = (flow: Flow): string | null =>
  nameProblem(flow) ?? sameIdProblem(flow) ?? stepEventProblem(flow) ?? buttonProblem(flow) ??
    requestExpiryProblem(flow) ??
    sameEventProblem(flow) ?? endProblem(flow)

/** The flows Quai ships with. Editable and resettable in the app; not deletable. */
export const builtInFlows: ReadonlyArray<Flow> = [
  {
    id: "download",
    name: say("catalog.flowDownload"),
    builtIn: true,
    enabled: true,
    color: "#FFC230",
    icon: "arrow.down",
    subject: "media",
    filter: { mediaType: "any" },
    steps: [
      {
        id: "searching",
        label: say("catalog.stepSearching"),
        icon: "magnifyingglass",
        on: "media.added",
        show: {}
      },
      {
        id: "downloading",
        label: say("catalog.stepDownloading"),
        icon: "arrow.down",
        on: "media.grabbed",
        show: { progress: true, speed: true, eta: true }
      },
      // From the download done, when Radarr or Sonarr starts importing it, until the media server has the title.
      {
        id: "importing",
        label: say("catalog.stepImporting"),
        icon: "tray.and.arrow.down.fill",
        on: "media.downloaded",
        show: {}
      },
      {
        id: "available",
        label: say("catalog.stepReady"),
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
    name: say("catalog.flowPlayback"),
    builtIn: true,
    enabled: true,
    color: "#B57EDC",
    icon: "play.fill",
    subject: "playback",
    filter: {},
    steps: [
      {
        id: "playing",
        label: say("catalog.stepPlaying"),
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
    name: say("catalog.flowRequests"),
    builtIn: true,
    enabled: true,
    color: "#8B8CF8",
    icon: "person.fill.questionmark",
    subject: "request",
    filter: { mediaType: "any" },
    steps: [
      {
        id: "pending",
        label: say("catalog.stepToApprove"),
        icon: "person.fill.questionmark",
        on: "request.pending",
        show: {},
        actions: ["request.approve", "request.decline"]
      },
      {
        id: "approved",
        label: say("catalog.stepApproved"),
        icon: "checkmark",
        on: "request.approved",
        show: {}
      }
    ],
    endOn: "request.declined",
    lingerMinutes: 5
  }
]

/**
 * Whether a person's text reads as this one of Quai Home's does in some language: they left it as it was shipped.
 * Both are read in the language: a flow kept on the disk holds the shipped text as it was said before a language was
 * added, which is no longer the same string.
 */
const leftAs = (written: string, shipped: string) =>
  Language.literals.some((language) => inLanguage(written, language) === inLanguage(shipped, language))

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
