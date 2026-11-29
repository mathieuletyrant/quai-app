import {
  type ActiveAlert,
  ControlFailed,
  HomeOffline,
  type HomeProtocol,
  type ServicesOverview,
  type ServiceStatus
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { HttpApiError } from "effect/http-api"
import { Alerts } from "../alerts/Alerts.ts"
import { HomeLink, offlineMessage } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { setIndexer } from "../integrations/prowlarr.ts"
import { setDownloadsPaused } from "../integrations/qbittorrent.ts"
import { Journal } from "../journal/Journal.ts"
import * as ControlId from "./ControlId.ts"
import { type Figures, figuresOf } from "./Figures.ts"

/** One service on the screen: what it answered, and what the alerts say of it. */
export const serviceStatus = (
  service: HomeProtocol.HomeService,
  figures: Option.Option<Figures>,
  alerts: ReadonlyArray<ActiveAlert>
): ServiceStatus => {
  const own = alerts.filter((alert) => alert.source === service)
  const down = own.find((alert) => alert.kind === "serviceDown")
  const since = Option.isNone(figures) && down !== undefined ? { notAnsweringSince: down.since } : {}
  if (Option.isNone(figures)) {
    return { service, answers: false, ...since, attention: false, alerts: own.length, controls: [] }
  }
  const { summary, attention, controls, controlsTitle } = figures.value
  return {
    service,
    answers: true,
    ...(summary === undefined ? {} : { summary }),
    attention,
    alerts: own.length,
    controls,
    ...(controlsTitle === undefined ? {} : { controlsTitle })
  }
}

/** The Home tile's line: qBittorrent's speeds (or its pause), then what Jellyfin plays. */
export const glanceOf = (answered: ReadonlyArray<Figures>) => {
  const parts = answered.flatMap((figures) => figures.glance === undefined ? [] : [figures.glance])
  return {
    ...(parts.length === 0 ? {} : { glance: parts.join(" · ") }),
    glanceAttention: answered.some((figures) => figures.glance !== undefined && figures.attention)
  }
}

type ControlError = HomeOffline | ControlFailed | HttpApiError.NotFound

/**
 * The Services screen (GLOSSARY, ADR 4): each service Quai Home reaches, read now, with its
 * figures, its controls and how many alerts go on about it. A control is a switch applied at once,
 * one journal line each.
 */
export class Services extends Context.Service<Services, {
  readonly overview: Effect.Effect<ServicesOverview, HomeOffline>
  readonly setControl: (id: string, on: boolean) => Effect.Effect<void, ControlError>
}>()("quai/Services") {
  static readonly layer = Layer.effect(
    Services,
    Effect.gen(function*() {
      const reads = yield* HomeReads
      const link = yield* HomeLink
      const alerts = yield* Alerts
      const journal = yield* Journal

      /** What the last overview named each control, to name it in the journal. */
      const labels = new Map<string, string>()

      const overview = Effect.gen(function*() {
        const home = yield* link.home
        if (Option.isNone(home)) return yield* Effect.fail(new HomeOffline({ message: offlineMessage }))
        const reached = home.value.services
        const now = yield* Clock.currentTimeMillis
        const read = yield* Effect.forEach(
          figuresOf.filter(([service]) => reached.includes(service)),
          ([service, figures]) => Effect.map(figures(reads, now), (found) => [service, found] as const),
          { concurrency: "unbounded" }
        )
        const going = (yield* alerts.active).items
        const items = read.map(([service, figures]) => serviceStatus(service, figures, going))
        for (const item of items) for (const control of item.controls) labels.set(control.id, control.label)
        return { items, ...glanceOf(read.flatMap(([, figures]) => Option.toArray(figures))) }
      })

      const refused = (message: string) => new ControlFailed({ message })

      /** The service a control acts on, when Quai Home reaches it. */
      const reaching = (service: HomeProtocol.HomeService) =>
        Effect.flatMap(
          reads.services,
          (services) => services.includes(service) ? Effect.void : Effect.fail(new HttpApiError.NotFound())
        )

      const setControl = (id: string, on: boolean): Effect.Effect<void, ControlError> => {
        const control = ControlId.parse(id)
        if (control === undefined) return Effect.fail(new HttpApiError.NotFound())
        if (control._tag === "PauseDownloads") {
          return Effect.andThen(
            reaching("qbittorrent"),
            journal.outcome(
              {
                level: "info",
                source: "qbittorrent",
                kind: on ? "control.downloadsPaused" : "control.downloadsStarted",
                text: on ? "Paused every download" : "Started every download again"
              },
              setDownloadsPaused(reads, on, refused)
            )
          )
        }
        const name = labels.get(id) ?? `Indexer ${control.indexerId}`
        return Effect.andThen(
          reaching("prowlarr"),
          journal.outcome(
            {
              level: "info",
              source: "prowlarr",
              kind: on ? "control.indexerOn" : "control.indexerOff",
              text: `${name} turned ${on ? "on" : "off"}`
            },
            setIndexer(reads, control.indexerId, on, refused)
          )
        )
      }

      return { overview, setControl }
    })
  )
}
