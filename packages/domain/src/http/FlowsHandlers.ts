import { actionCatalog, catalog, CurrentDevice, type Flow, QuaiApi } from "@quai/api"
import { Effect, Option } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { Activities } from "../flows/Activities.ts"
import { FlowStore } from "../flows/FlowStore.ts"
import { ownedFlowId } from "../flows/Owned.ts"
import { TestRunner } from "../flows/TestRunner.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { Hub } from "../integrations/Hub.ts"
import { knownPlayers } from "../integrations/mediaServer.ts"
import { mediaServersOf } from "../integrations/mediaServers.ts"
import { Notifier } from "../push/Notifier.ts"
import { AppReads, readable, readableEvents, readableFlow } from "./AppReads.ts"

/** The calling iPhone's flows: every route reads and changes its own, and only its own. */
export const FlowsHandlers = HttpApiBuilder.group(QuaiApi, "flows", (handlers) =>
  Effect.gen(function*() {
    const store = yield* FlowStore
    const tests = yield* TestRunner
    const hub = yield* Hub
    const reads = yield* HomeReads
    const activities = yield* Activities
    const notifier = yield* Notifier
    /** The players each of the home's media servers knows: nothing while the home is offline. */
    const known = Effect.gen(function*() {
      const servers = mediaServersOf(yield* reads.services)
      return yield* Effect.forEach(servers, (server) => reads.read(server.playersRead), { concurrency: "unbounded" })
    }).pipe(Effect.catchTag("HomeOffline", () => Effect.succeed([])))
    // A playback flow saved may follow other players: what plays is its own, or no longer, at once.
    const playbacksAgain = (flow: Flow) =>
      flow.subject === "playback" ? activities.playbacksAgain(notifier.send) : Effect.void
    // A flow added, changed or deleted changes what Quai Home must watch.
    const synced = <A, E>(effect: Effect.Effect<A, E>) => Effect.tap(effect, () => hub.sync)
    const orNotFound = <A>(option: Option.Option<A>) =>
      Option.match(option, { onNone: () => Effect.fail(new HttpApiError.NotFound()), onSome: Effect.succeed })
    /** A flow answered, as the app asking can read it. */
    const asRead = <E>(flow: Effect.Effect<Flow, E>) =>
      Effect.flatMap(AppReads, (app) => Effect.map(flow, (read) => readableFlow(app, read)))
    return handlers
      .handle("list", () =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          const app = yield* AppReads
          return (yield* store.of(device.id)).map((flow) => readableFlow(app, flow))
        }))
      // An event's services, without those the app can't read.
      .handle("catalog", () =>
        Effect.map(AppReads, (reads) =>
          readableEvents(reads, catalog).map((event) => ({
            ...event,
            services: event.services.filter(readable(reads))
          }))))
      .handle("actions", () => Effect.succeed(actionCatalog))
      .handle("players", () => Effect.map(known, (answers) => knownPlayers(answers).map((name) => ({ name }))))
      .handle("save", ({ params, payload }) =>
        Effect.flatMap(CurrentDevice, (device) =>
          asRead(Effect.tap(synced(store.save(device.id, { ...payload, id: params.id })), playbacksAgain))))
      .handle("remove", ({ params }) =>
        Effect.flatMap(CurrentDevice, (device) =>
          Effect.flatMap(synced(store.remove(device.id, params.id)), (removed) =>
            removed ? Effect.void : Effect.fail(new HttpApiError.NotFound()))))
      .handle("reset", ({ params }) =>
        Effect.flatMap(CurrentDevice, (device) =>
          asRead(Effect.flatMap(synced(store.reset(device.id, params.id)), orNotFound))))
      // On the iPhone that asks: one of its own flows.
      .handle("test", ({ params }) =>
        Effect.gen(function*() {
          const device = yield* CurrentDevice
          return yield* Effect.flatMap(tests.play(ownedFlowId(device.id, params.id)), orNotFound)
        }))
  }))
