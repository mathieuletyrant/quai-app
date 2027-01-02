import { actionCatalog, catalog, CurrentDevice, type DeviceId, type Flow, QuaiApi } from "@quai/api"
import { Effect, Option } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { Activities } from "../flows/Activities.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { ownedFlowId } from "../flows/Owned.ts"
import { TestRunner } from "../flows/TestRunner.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { Hub } from "../integrations/Hub.ts"
import { knownPlayers } from "../integrations/mediaServer.ts"
import { readOfEach } from "../integrations/mediaServers.ts"
import { Notifier } from "../push/Notifier.ts"
import { AppReads } from "./AppReads.ts"

/** The calling iPhone's flows: every route reads and changes its own, and only its own. */
export const FlowsHandlers = HttpApiBuilder.group(QuaiApi, "flows", (handlers) =>
  Effect.gen(function*() {
    const store = yield* FlowStore
    const tests = yield* TestRunner
    const hub = yield* Hub
    const homeReads = yield* HomeReads
    const activities = yield* Activities
    const notifier = yield* Notifier
    /** The players each of the home's media servers knows. */
    const playersByServer = Effect.provideService(readOfEach((server) => server.playersRead), HomeReads, homeReads)
    // A playback flow saved or reset may follow other players: what plays is its own, or no longer, at once.
    const playbacksAgain = (flow: Flow) =>
      flow.subject === "playback" ? activities.playbacksAgain(notifier.send) : Effect.void
    // A flow added, changed or deleted changes what Quai Home must watch.
    const withHubSynced = <A, E>(effect: Effect.Effect<A, E>) => Effect.tap(effect, () => hub.sync)
    const orNotFound = <A>(option: Option.Option<A>) =>
      Option.match(option, { onNone: () => Effect.fail(new HttpApiError.NotFound()), onSome: Effect.succeed })
    /** A flow answered, as the app asking can read it. */
    const readableFlowOf = <E>(flow: Effect.Effect<Flow, E>) =>
      Effect.flatMap(AppReads.ofRequest, (appReads) => Effect.map(flow, (read) => appReads.readableFlow(read)))
    /**
     * The iPhone that asks, its flows its own to choose viewers for once its app does: the viewers
     * an app from before chose for the whole iPhone are moved into them first.
     */
    const askingDevice = Effect.gen(function*() {
      const device = yield* CurrentDevice
      if ((yield* AppReads.ofRequest).has("flowFollows")) yield* store.ownViewers(device.id)
      return device
    })
    /**
     * A flow as its app saves it. An app from before reads no player nor viewer in a filter
     * (`AppReads.readableFlow`) and sends none back: those the flow follows stay.
     */
    const withKeptFollows = (deviceId: DeviceId, flow: Flow, app: AppReads) =>
      Effect.gen(function*() {
        if (app.has("flowFollows")) return flow
        const savedFilter = (yield* store.of(deviceId)).find((own) => own.id === flow.id)?.filter
        if (savedFilter === undefined) return flow
        const { players, viewers } = savedFilter
        return {
          ...flow,
          filter: {
            ...flow.filter,
            ...(players === undefined ? {} : { players }),
            ...(viewers === undefined ? {} : { viewers })
          }
        }
      })
    return handlers
      .handle("list", () =>
        Effect.gen(function*() {
          const device = yield* askingDevice
          const appReads = yield* AppReads.ofRequest
          return (yield* store.of(device.id)).map((flow) => appReads.readableFlow(flow))
        }))
      // An event's services, without those the app can't read.
      .handle("catalog", () =>
        Effect.map(AppReads.ofRequest, (appReads) =>
          appReads.readableEvents(catalog).map((event) => ({
            ...event,
            services: event.services.filter(appReads.readsService)
          }))))
      .handle("actions", () =>
        Effect.succeed(actionCatalog))
      .handle("players", () =>
        Effect.map(playersByServer, (answers) => knownPlayers(answers).map((name) => ({ name }))))
      .handle("save", ({ params, payload }) =>
        Effect.flatMap(askingDevice, (device) =>
          readableFlowOf(Effect.tap(
            withHubSynced(Effect.gen(function*() {
              const app = yield* AppReads.ofRequest
              const flow = yield* withKeptFollows(device.id, { ...payload, id: params.id }, app)
              return yield* store.save(device.id, flow, app.has("downloaded"))
            })),
            playbacksAgain
          ))))
      .handle("remove", ({ params }) =>
        Effect.flatMap(CurrentDevice, (device) =>
          Effect.flatMap(withHubSynced(store.remove(device.id, params.id)), (removed) =>
            removed ? Effect.void : Effect.fail(new HttpApiError.NotFound()))))
      .handle("reset", ({ params }) =>
        Effect.flatMap(askingDevice, (device) =>
          readableFlowOf(
            Effect.tap(Effect.flatMap(withHubSynced(store.reset(device.id, params.id)), orNotFound), playbacksAgain)
          )))
      // On the iPhone that asks: one of its own flows.
      .handle("test", ({ params }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          return yield* Effect.flatMap(tests.play(ownedFlowId(device.id, params.id)), orNotFound)
        }))
  }))
