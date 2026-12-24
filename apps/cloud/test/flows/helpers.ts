import { builtInFlows } from "@quai/api"
import { Activities } from "@quai/domain/flows/Activities.ts"
import type { EngineFlow } from "@quai/domain/flows/Engine.ts"
import type { FlowEvent, Subject } from "@quai/domain/flows/Events.ts"
import { FlowStore } from "@quai/domain/flows/FlowStore.ts"
import { HomeDocuments } from "@quai/domain/home/HomeLink.ts"
import { Effect, Layer, Option } from "effect"

export const download = builtInFlows.find((flow) => flow.id === "download")!
export const playback = builtInFlows.find((flow) => flow.id === "playback")!
export const requestFlow = builtInFlows.find((flow) => flow.id === "request")!

export const dune: Subject = { kind: "media", key: "movie:tmdb:1", title: "Dune", mediaType: "movie" }

export const ev = {
  added: (subject: Subject = dune): FlowEvent => ({ type: "media.added", subject }),
  grabbed: (downloadId = "abc", subject: Subject = dune): FlowEvent => ({ type: "media.grabbed", subject, downloadId }),
  progress: (progress: number, downloadId = "abc"): FlowEvent => ({
    type: "download.progress",
    downloadId,
    values: { progress, bytesPerSecond: 1000, remainingSeconds: 60 }
  }),
  imported: (subject: Subject = dune): FlowEvent => ({ type: "media.imported", subject }),
  available: (subject: Subject = dune): FlowEvent => ({ type: "media.available", subject })
}

/** A FlowStore that serves fixed flows, for engine tests without a home: they are run as given. */
export const fixedFlows = (flows: ReadonlyArray<EngineFlow> = builtInFlows) =>
  Layer.succeed(FlowStore, {
    all: Effect.succeed(flows),
    of: () => Effect.succeed(flows),
    save: (_deviceId, flow) => Effect.succeed(flow),
    remove: () => Effect.succeed(false),
    reset: () => Effect.succeed(Option.none()),
    ownViewers: () => Effect.void,
    forget: () => Effect.void,
    newcomers: Effect.succeed(new Set<string>()),
    tookOver: () => Effect.void
  })

/** The engine on fixed flows, its state in in-memory home documents. */
export const engineWith = (flows: ReadonlyArray<EngineFlow> = builtInFlows) =>
  Activities.layer.pipe(Layer.provide([HomeDocuments.memory, fixedFlows(flows)]))
