import {
  type ActiveAlerts,
  type AlertKind,
  type AlertSettings,
  type AppRead,
  appReads,
  type Flow,
  type HomeAlertSettings,
  isInstanceId,
  isLaterInstance,
  type Machine,
  type MediaFile,
  readsOfAlertKind,
  readsOfService,
  type Release,
  type Releases,
  type ServiceInstance,
  type TitleDetail
} from "@quai/api"
import { Context } from "effect"
import { instanceField } from "../home/Instances.ts"

const isAfterFirst = ({ id }: ServiceInstance) => isInstanceId(id) && isLaterInstance(id)

/**
 * What the app asking can read, by the names it sends (`appReadsHeader`), and each answer as that
 * app can read it: a value or a field it doesn't know would fail its whole answer.
 */
export class AppReads {
  readonly namesRead: ReadonlySet<AppRead>

  constructor(namesRead: Iterable<AppRead>) {
    this.namesRead = new Set(namesRead)
  }

  /** What the app of the current request reads; outside a request of the app, one that reads everything. */
  static readonly ofRequest = Context.Reference<AppReads>("quai/AppReads", {
    defaultValue: () => new AppReads(Object.values(appReads))
  })

  /** What a request's header says the app reads; an app from before sends none. */
  static ofHeader(header: string | undefined): AppReads {
    const namesInHeader = (header ?? "").split(",").map((name) => name.trim())
    return new AppReads(Object.values(appReads).filter((name) => namesInHeader.includes(name)))
  }

  has(name: AppRead): boolean {
    return this.namesRead.has(name)
  }

  /** Whether the app can read this service among a list's values; what is no service (the journal's `home`), always. */
  readonly readsService = (service: string): boolean => {
    const namesNeeded: Readonly<Record<string, ReadonlyArray<AppRead>>> = readsOfService
    return (namesNeeded[service] ?? []).every((name) => this.has(name))
  }

  /** Whether the app can read this kind of alert among a list's values. */
  readonly readsAlertKind = (kind: AlertKind): boolean => readsOfAlertKind[kind].every((name) => this.has(name))

  /** The entries whose service the app can read. */
  readableEntries<A extends { readonly service: string }>(entries: ReadonlyArray<A>): ReadonlyArray<A> {
    return entries.filter((entry) => this.readsService(entry.service))
  }

  /**
   * A list's services that didn't answer, and since when, that the app can read. Their names are
   * temporary (docs/temporary-code.md): an app from before several instances reads none.
   */
  readableUnavailable<S extends string, E extends { readonly service: string; readonly name?: string }>(
    answer: { readonly unavailable: ReadonlyArray<S>; readonly unavailableSince?: ReadonlyArray<E> }
  ) {
    return {
      unavailable: answer.unavailable.filter(this.readsService),
      ...(answer.unavailableSince === undefined ? {} : {
        unavailableSince: this.readableEntries(answer.unavailableSince).map(({ name, ...entry }) =>
          this.has("instances") && name !== undefined ? { ...entry, name } : entry
        )
      })
    }
  }

  /**
   * Temporary (docs/temporary-code.md): the entries as the app can read them. An app from before several
   * instances of a service knows the first alone, by its service, and refuses the whole answer for a field
   * it doesn't know.
   */
  readableInstances<A extends { readonly instance?: ServiceInstance }>(
    entries: ReadonlyArray<A>
  ): ReadonlyArray<A | Omit<A, "instance">> {
    return this.has("instances")
      ? entries
      : entries.flatMap(({ instance, ...entry }) => instance !== undefined && isAfterFirst(instance) ? [] : [entry])
  }

  /**
   * The services of `silentInstances`, those that didn't answer, as the app can read them. Temporary
   * (docs/temporary-code.md): an app from before several instances hears of the first alone.
   */
  readableSilentServices<S extends string>(
    services: ReadonlyArray<S>,
    silentInstances: ReadonlyArray<string>
  ): ReadonlyArray<S> {
    return services.filter((service) =>
      this.readsService(service) && (this.has("instances") || silentInstances.includes(service))
    )
  }

  /**
   * What didn't answer, without the names an app from before several instances can't read. Temporary
   * (docs/temporary-code.md).
   */
  readableUnavailableNames<A extends { readonly unavailableNames?: unknown }>(answer: A): A {
    if (this.has("instances")) return answer
    const { unavailableNames: _, ...answerWithoutNames } = answer
    return answerWithoutNames as A
  }

  /**
   * The alerts as the app can read them: an alert about a service it can't read stays, without its
   * source (its title says it); so does one about an instance it can't tell from the first (Restart on it
   * would restart the first); the services reached, without those it can't read. An alert of a kind it can't read
   * (VPN down, No webhook) is left out, and that kind from the ones the home watches.
   */
  readableAlerts(alerts: ActiveAlerts): ActiveAlerts {
    return {
      ...alerts,
      items: alerts.items.filter((alert) => this.readsAlertKind(alert.kind)).map(
        ({ instance, source, ...alert }) => {
          if (source === undefined || !this.readsService(source)) return alert
          if (this.has("instances")) return { ...alert, source, ...instanceField(instance) }
          return instance !== undefined && isAfterFirst(instance) ? alert : { ...alert, source }
        }
      ),
      enabled: alerts.enabled.filter(this.readsAlertKind),
      ...(alerts.services === undefined ? {} : { services: alerts.services.filter(this.readsService) })
    }
  }

  /** The home's alert settings as the app can read them: without a kind it doesn't read. */
  readableAlertSettings({ noWebhook, vpnDown, ...settingsEveryAppReads }: HomeAlertSettings): AlertSettings {
    return {
      ...settingsEveryAppReads,
      ...(this.readsAlertKind("vpnDown") ? { vpnDown } : {}),
      ...(this.readsAlertKind("noWebhook") ? { noWebhook } : {})
    }
  }

  /**
   * The kinds an iPhone is notified of as its app sent them, with those it can't read as they were:
   * an app from before lists every kind it knows, which says nothing of the others.
   */
  notifiedWithUnread(
    sentKinds: ReadonlyArray<AlertKind>,
    kindsBefore: ReadonlyArray<AlertKind>
  ): ReadonlyArray<AlertKind> {
    return [...sentKinds, ...kindsBefore.filter((kind) => !this.readsAlertKind(kind) && !sentKinds.includes(kind))]
  }

  /** The catalog's events the app can read: without Downloaded for an app from before. */
  readableEvents<A extends { readonly type: string }>(events: ReadonlyArray<A>): ReadonlyArray<A> {
    return this.has("downloaded") ? events : events.filter((event) => event.type !== "media.downloaded")
  }

  /**
   * A flow as the app can read it, of an app from before:
   * - its filter, without the players and the viewers it follows;
   * - a step on Downloaded, as on Imported, the event that step had before (what it saves back is read on
   *   Downloaded again: `onDownloaded`); left out in a flow that has a step on Imported too.
   */
  readableFlow<F extends Pick<Flow, "filter" | "steps">>(flow: F): F {
    const { players, viewers, ...filter } = flow.filter
    const followsPlayersOrViewers = players !== undefined || viewers !== undefined
    const flowWithReadableFilter = this.has("flowFollows") || !followsPlayersOrViewers ? flow : { ...flow, filter }
    const isDownloadedStep = (step: Flow["steps"][number]) => step.on === "media.downloaded"
    if (this.has("downloaded") || !flow.steps.some(isDownloadedStep)) return flowWithReadableFilter
    return {
      ...flowWithReadableFilter,
      steps: flow.steps.some((step) => step.on === "media.imported")
        ? flow.steps.filter((step) => !isDownloadedStep(step))
        : flow.steps.map((step) => isDownloadedStep(step) ? { ...step, on: "media.imported" as const } : step)
    }
  }

  /**
   * Temporary (docs/temporary-code.md): the machine as the app can read it. An app from before its
   * temperature refuses the whole answer for a field it doesn't know, and its tile would go.
   */
  readableMachine(machine: Machine): Machine {
    if (this.has("machineTemperature")) return machine
    const withoutTemperature = <A extends { readonly temperature?: number }>(
      { temperature: _, ...readingWithoutTemperature }: A
    ) => readingWithoutTemperature
    return {
      ...(machine.now === undefined ? {} : { now: withoutTemperature(machine.now) }),
      hours: machine.hours.map(withoutTemperature)
    }
  }

  /**
   * Temporary (docs/temporary-code.md): a title's page, or its title info, as the app can read it. An app from
   * before collections refuses the whole answer for a field it doesn't know.
   */
  readableCollection<A extends { readonly collection?: unknown }>(title: A): A {
    if (this.has("collections")) return title
    const { collection: _, ...titleWithoutCollection } = title
    return titleWithoutCollection as A
  }

  /**
   * Temporary (docs/temporary-code.md): an interactive search's releases as the app can read them. An app from
   * before a release's page refuses the whole list for a field it doesn't know.
   */
  readableReleases(releases: Releases): Releases {
    if (this.has("releasePage")) return releases
    const withoutPage = (
      {
        edition: _edition,
        freeleechPercent: _free,
        internal: _internal,
        pageUrl: _url,
        releaseGroup: _group,
        ...release
      }: Release
    ): Release => release
    return { ...releases, items: releases.items.map(withoutPage) }
  }

  /**
   * Temporary (docs/temporary-code.md): a title's page as the app can read it. An app from before its files'
   * names refuses the whole page for a field it doesn't know.
   */
  readableTitle({ replaceable, ...title }: TitleDetail): TitleDetail {
    if (this.has("titleFiles")) return { ...title, ...(replaceable === undefined ? {} : { replaceable }) }
    const withoutName = ({ name: _, ...file }: MediaFile): MediaFile => file
    return {
      ...title,
      ...(title.file === undefined ? {} : { file: withoutName(title.file) }),
      ...(title.seasons === undefined ? {} : {
        seasons: title.seasons.map((season) => ({
          ...season,
          ...(season.episodes === undefined ? {} : {
            episodes: season.episodes.map((episode) =>
              episode.file === undefined ? episode : { ...episode, file: withoutName(episode.file) }
            )
          })
        }))
      })
    }
  }
}
