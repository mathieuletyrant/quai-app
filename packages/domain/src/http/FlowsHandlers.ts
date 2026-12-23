import { actionCatalog, catalog, CurrentDevice, type Flow, QuaiApi } from "@quai/api"
import { Effect, Option } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import { FlowStore } from "../flows/FlowStore.ts"
import { ownedFlowId } from "../flows/Owned.ts"
import { TestRunner } from "../flows/TestRunner.ts"
import { HomeReads } from "../home/HomeReads.ts"
import { Hub } from "../integrations/Hub.ts"
import { followedPlayers, knownPlayers } from "../integrations/mediaServer.ts"
import { mediaServersOf } from "../integrations/mediaServers.ts"
import { AppReads, readable, readableEvents, readableFlow } from "./AppReads.ts"

/** The calling iPhone's flows: every route reads and changes its own, and only its own. */
export const FlowsHandlers = HttpApiBuilder.group(QuaiApi, "flows", (handlers) =>
  Effect.gen(function*() {
    const store = yield* FlowStore
    const tests = yield* TestRunner
    const hub = yield* Hub
    const reads = yield* HomeReads
    // The flows still list offline, or without a media server: only the players to choose from are missing.
    const players = Effect.gen(function*() {
      const servers = mediaServersOf(yield* reads.services)
      return knownPlayers(
        yield* Effect.forEach(servers, (server) => reads.read(server.playersRead), { concurrency: "unbounded" })
      )
    }).pipe(Effect.catchTag("HomeOffline", () => Effect.succeedNone))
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
          const flows = yield* store.of(device.id)
          const known = flows.some((flow) => flow.subject === "playback") ? yield* players : Option.none()
          const app = yield* AppReads
          return flows.map((flow) => readableFlow(app, { ...flow, ...followedPlayers(flow, known) }))
        }))
      // An event's services, without those the app can't read.
      .handle("catalog", () =>
        Effect.map(AppReads, (reads) =>
          readableEvents(reads, catalog).map((event) => ({
            ...event,
            services: event.services.filter(readable(reads))
          }))))
      .handle("actions", () => Effect.succeed(actionCatalog))
      .handle("save", ({ params, payload }) =>
        Effect.flatMap(CurrentDevice, (device) =>
          asRead(synced(store.save(device.id, { ...payload, id: params.id })))))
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
