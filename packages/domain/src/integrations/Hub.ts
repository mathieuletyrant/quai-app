import {
  defaultAlertSettings,
  inLanguage,
  type InstanceId,
  journalSourceNames,
  say,
  type Service,
  serviceOf
} from "@quai/api"
import { Clock, Context, Effect, Layer, Option, Schedule, Semaphore } from "effect"
import { Alerts } from "../alerts/Alerts.ts"
import { Activities } from "../flows/Activities.ts"
import type { FlowEvent } from "../flows/Events.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { Gone, type GoneItem } from "../gone/Gone.ts"
import { type HomeEvent, HomeLink, type LinkedHome, type ReadAgain, type Watch } from "../home/HomeLink.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { HomeTime } from "../home/HomeTime.ts"
import { nameIn } from "../home/Instances.ts"
import { eventNote, type From } from "../journal/describe.ts"
import { Journal } from "../journal/Journal.ts"
import { Channels } from "../push/Channels.ts"
import { Notifier } from "../push/Notifier.ts"
import { departureOf, DiskReadings } from "../storage/DiskReadings.ts"
import { isHistoryWatch } from "./arrHistory.ts"
import {
  type Integration,
  Integrations,
  isAlertState,
  isFlowEvent,
  isGone,
  isTitleDeleted,
  type Signal,
  type WatchContext,
  type Watcher
} from "./Integration.ts"
import { makeWebhookSetups } from "./noWebhook.ts"

/** The engine's housekeeping pace, and how often the watches are checked against the flows. */
export const heartbeat = "5 seconds"

/** "Radarr, Sonarr", or "no service". */
const servicesText = (home: LinkedHome) =>
  home.services.length === 0
    ? say("hub.noService")
    : home.services.map((id) => nameIn(home, id)).join(", ")

/** What the journal says when the home is up. */
const linkedNote = (home: LinkedHome) => ({
  level: "info" as const,
  text: say("hub.linked", { services: servicesText(home) })
})

/** The same event about the same title twice in a row (a poll that repeats it) is logged once. */
const makeRepeats = () => {
  const last = new Map<string, string>()
  return (event: FlowEvent): boolean => {
    const key = event.subject?.key ?? ""
    const what = `${event.type}|${event.downloadId ?? ""}`
    if (last.get(key) === what) return true
    last.delete(key)
    last.set(key, what)
    if (last.size > 1000) last.delete(last.keys().next().value!)
    return false
  }
}

type EventOf<Tag extends HomeEvent["_tag"]> = Extract<HomeEvent, { readonly _tag: Tag }>

interface Owner {
  readonly integration: Integration
  readonly watcher: Watcher<Signal>
  readonly watch: Watch
}

interface Sent {
  /** The watch list as sent, to send it again only when it changes. */
  readonly fingerprint: string
  readonly owners: ReadonlyMap<string, Owner>
}

/** An integration's watchers: its flow events', its alerts', then what it says is gone. */
const watchersOf = (integration: Integration): ReadonlyArray<Watcher<Signal>> =>
  [integration.watcher, integration.alertWatcher, integration.goneWatcher].filter((watcher) => watcher !== undefined)

/** A watch's owner, for the watches of the services Quai Home reaches; the first integration to ask wins. */
const watchOwners = (integrations: ReadonlyArray<Integration>, ctx: WatchContext): Map<string, Owner> => {
  const asked = integrations.flatMap((integration) =>
    watchersOf(integration).flatMap((watcher) => watcher.watches(ctx).map((watch) => ({ integration, watcher, watch })))
  )
  const owners = new Map<string, Owner>()
  for (const owner of asked) {
    if (ctx.services.includes(owner.watch.service) && !owners.has(owner.watch.id)) owners.set(owner.watch.id, owner)
  }
  return owners
}

const byId = (left: Watch, right: Watch) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0

/**
 * Where what Quai Home sends meets the engine. Webhooks and watch snapshots go to their
 * integration, whose events go to the engine; the watches Quai Home polls follow what the flows and
 * the running activities need; a heartbeat runs the engine's housekeeping.
 */
export class Hub extends Context.Service<Hub, {
  readonly apply: (events: ReadonlyArray<FlowEvent>) => Effect.Effect<void>
  /** One heartbeat: the integrations' ticks, the engine's tick, then the watches. */
  readonly beat: Effect.Effect<void>
  /** Sends Quai Home the watches needed now, if they changed. */
  readonly sync: Effect.Effect<void>
  /** Has Quai Home read the watches of these services again now (after an action), and no other. */
  readonly refresh: (...services: ReadonlyArray<InstanceId>) => Effect.Effect<void>
  /** One event from Quai Home. */
  readonly handle: (event: HomeEvent) => Effect.Effect<void>
}>()("quai/Hub") {
  static readonly make = Effect.gen(function*() {
    const engine = yield* Activities
    const notifier = yield* Notifier
    const channels = yield* Channels
    const flows = yield* FlowStore
    const integrations = yield* Integrations
    const link = yield* HomeLink
    const reads = yield* HomeReads
    const time = yield* HomeTime
    const journal = yield* Journal
    const alerts = yield* Alerts
    const goneNotes = yield* Gone
    const diskReadings = yield* DiskReadings
    /** What Quai Home polls; null until sent to the home connected now. */
    let sent: Sent | null = null
    const repeated = makeRepeats()
    const webhookSetups = makeWebhookSetups()
    /** One list sent at a time: the last one sent is the last one asked for. */
    const sending = yield* Semaphore.make(1)

    const apply = (events: ReadonlyArray<FlowEvent>) =>
      events.length === 0 ? Effect.void : Effect.asVoid(engine.handle(events, notifier.send))

    /** Something gone is a disk mark, and a notification for the iPhones that want it. */
    const goneNow = (item: GoneItem) => Effect.andThen(diskReadings.gone(departureOf(item)), goneNotes.notify(item))

    /** Alert states go to the alerts, a title deleted ends its activities; flow events are logged, then applied. */
    const applyFrom = (service: From, signals: ReadonlyArray<Signal>) =>
      Effect.andThen(
        Effect.andThen(
          Effect.forEach(signals.filter(isAlertState), alerts.apply, { discard: true }),
          Effect.forEach(signals.filter(isGone), goneNow, { discard: true })
        ),
        Effect.andThen(
          Effect.forEach(
            signals.filter(isTitleDeleted),
            ({ titleKey }) => engine.deleted(titleKey, notifier.send),
            { discard: true }
          ),
          applyEvents(service, signals.filter(isFlowEvent))
        )
      )

    /** Logs what the events of one service mean, then applies them. */
    const applyEvents = (service: From, events: ReadonlyArray<FlowEvent>) =>
      Effect.andThen(
        Effect.forEach(events, (event) => {
          const note = eventNote(event, service)
          return note === null || repeated(event) ? Effect.void : journal.log(note)
        }, { discard: true }),
        apply(events)
      )

    /** None while no home is connected. */
    const context: Effect.Effect<Option.Option<WatchContext>> = Effect.gen(function*() {
      const home = yield* link.home
      if (Option.isNone(home)) return Option.none()
      const { activities } = yield* engine.snapshot
      return Option.some({
        flows: yield* flows.all,
        running: [...activities.values()].filter((activity) => activity.endedAt === null),
        services: home.value.services,
        ...(home.value.instances === undefined ? {} : { instances: home.value.instances }),
        now: yield* Clock.currentTimeMillis,
        timeZone: yield* time.zone,
        alerts: yield* alerts.settings.pipe(Effect.orElseSucceed(() => defaultAlertSettings)),
        gone: yield* goneNotes.wanted.pipe(Effect.orElseSucceed(() => [])),
        noWebhook: webhookSetups.services()
      })
    }).pipe(Effect.orElseSucceed(() => Option.none()))

    /** Sends the watches needed now if they changed, or to have some read `again`. */
    const send = (again?: ReadAgain) =>
      Semaphore.withPermit(sending)(Effect.gen(function*() {
        const ctx = yield* context
        if (Option.isNone(ctx)) return
        const owners = watchOwners(integrations, ctx.value)
        const watches = [...owners.values()].map((owner) => owner.watch).sort(byId)
        const fingerprint = JSON.stringify(watches)
        if (again === undefined && sent?.fingerprint === fingerprint) return
        yield* link.setWatches(watches, again).pipe(
          Effect.tap(() => Effect.sync(() => (sent = { fingerprint, owners }))),
          Effect.catchTag(
            "HomeError",
            (error) => Effect.logDebug(`watches not sent: ${inLanguage(error.message, "en")}`)
          )
        )
      }))
    const sync = send()

    /** Runs one integration's reading, then what it means, then the watches it may change. */
    const fromHome = (service: From, read: (ctx: WatchContext) => Effect.Effect<ReadonlyArray<Signal>>) =>
      Effect.gen(function*() {
        const ctx = yield* context
        if (Option.isNone(ctx)) return
        yield* applyFrom(service, yield* read(ctx.value))
        yield* sync
      })

    const linked = (event: EventOf<"Ready">) => {
      // A new connection: Quai Home starts with no watch.
      sent = null
      const { level, text } = linkedNote(event.home)
      return Effect.andThen(
        journal.log({ level, source: "home", kind: "home.linked", text }),
        Effect.andThen(alerts.reached(event.home.services), sync)
      )
    }

    const servicesChanged = (event: EventOf<"Services">) => {
      // Quai Home reaches other services now, or the same at another address: the watches follow, all read again.
      sent = null
      return Effect.andThen(
        journal.log({
          level: "info",
          source: "home",
          kind: "home.services",
          text: say("hub.servicesChanged", { services: servicesText(event.home) })
        }),
        Effect.andThen(alerts.reached(event.home.services), send("all"))
      )
    }

    const snapshot = (event: EventOf<"Snapshot">) => {
      const owner = sent?.owners.get(event.watchId)
      if (owner === undefined) return Effect.void
      const read = fromHome(
        owner.integration.service,
        (ctx) => owner.watcher.read({ watch: owner.watch, status: event.status, body: event.body }, ctx)
      )
      // A history read instead of a webhook says the same: something changed, what was read before is forgotten.
      return isHistoryWatch(event.watchId) ? Effect.andThen(reads.forget(owner.watch.service), read) : read
    }

    const watchFailed = (event: EventOf<"WatchFailed">) => {
      const owner = sent?.owners.get(event.watchId)
      const failed = owner?.watcher.failed
      if (owner === undefined || failed === undefined) {
        return Effect.logDebug(`Quai Home could not read ${event.watchId}: ${event.reason}`)
      }
      return fromHome(owner.integration.service, (ctx) => failed(owner.watch, event.reason, ctx))
    }

    /** A webhook Quai can't read is logged and means nothing. */
    const unreadableWebhook = (service: Service) =>
      Effect.as(
        Effect.andThen(
          Effect.logWarning(`${service} sent a webhook Quai can't read`),
          journal.log({
            level: "warn",
            source: service,
            kind: "webhook.unreadable",
            text: say("hub.webhookUnreadable", { service: journalSourceNames[service] })
          })
        ),
        []
      )

    /** A service says something changed: what was read of it before is forgotten, then the webhook is read. */
    const webhook = (event: EventOf<"Webhook">) => {
      const reader = integrations.find((integration) => integration.service === serviceOf(event.service))?.webhook
      const service = serviceOf(event.service)
      const forgotten = reads.forget(event.service)
      if (reader === undefined) return forgotten
      return Effect.andThen(
        forgotten,
        fromHome(service, () =>
          reader.read(event.body).pipe(
            Effect.catchTag("SchemaError", () => unreadableWebhook(service))
          ))
      )
    }

    /** Quai Home's word on a webhook: its alert starts or ends, and the watches follow (its history, read instead). */
    const webhookSetup = (event: EventOf<"WebhookSetup">) =>
      Effect.andThen(alerts.apply(webhookSetups.heard(event.service, event.missing)), sync)

    const handle = (event: HomeEvent): Effect.Effect<void> => {
      switch (event._tag) {
        case "Ready":
          return linked(event)
        case "Services":
          return servicesChanged(event)
        case "Journal":
          return journal.noted(event.entries)
        case "Snapshot":
          return snapshot(event)
        case "WatchFailed":
          return watchFailed(event)
        case "Webhook":
          return webhook(event)
        case "WebhookSetup":
          return webhookSetup(event)
      }
    }

    const beat = Effect.gen(function*() {
      const ctx = yield* context
      if (Option.isNone(ctx)) return
      for (const integration of integrations) {
        for (const watcher of watchersOf(integration)) {
          if (watcher.tick !== undefined) yield* applyFrom(integration.service, yield* watcher.tick(ctx.value))
        }
      }
      // Said again: a kind turned back on finds the webhooks still missing.
      yield* Effect.forEach(webhookSetups.states(), alerts.apply, { discard: true })
      yield* engine.tick(notifier.send)
      yield* notifier.retryHeld
      yield* channels.sweep
      yield* sync
    })

    return {
      apply,
      beat,
      sync,
      refresh: (...services: ReadonlyArray<InstanceId>) => send(services),
      handle
    }
  })

  /** The Hub, fed by the home link, without heartbeat: tests call `beat` themselves. */
  static readonly layerFed = Layer.effect(
    Hub,
    Effect.gen(function*() {
      const hub = yield* Hub.make
      const link = yield* HomeLink
      yield* Effect.forever(
        Effect.flatMap(
          link.nextEvent,
          (event) =>
            hub.handle(event).pipe(
              Effect.catchCause((cause) => Effect.logError(`could not handle ${event._tag}`, cause))
            )
        )
      ).pipe(
        Effect.forkScoped
      )
      return hub
    })
  )

  /** The Hub, fed by the home link, with its heartbeat. */
  static readonly layer = Layer.effectDiscard(
    Effect.flatMap(Effect.service(Hub), (hub) =>
      hub.beat.pipe(
        Effect.catchCause((cause) => Effect.logError("heartbeat failed", cause)),
        Effect.repeat(Schedule.spaced(heartbeat)),
        Effect.forkScoped
      ))
  ).pipe(Layer.provideMerge(Hub.layerFed))
}
