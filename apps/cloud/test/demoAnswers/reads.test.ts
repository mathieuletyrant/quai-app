import { describe, expect, it } from "@effect/vitest"
import { readFileSync } from "node:fs"
import type { Json } from "./movedDates.ts"
import {
  type Contract,
  keptSettings,
  keyOf,
  plainReads,
  quietWrites,
  readsWithIds,
  unrecordedReads,
  urlOf
} from "./reads.ts"

const contract = JSON.parse(
  readFileSync(new URL("../../../../packages/api/openapi.json", import.meta.url), "utf8")
) as Contract

const answer = { responses: { "200": {} } }

/** A contract of a few routes, to say what is read of one. */
const small: Contract = {
  components: { schemas: { Period: { enum: ["7d", "30d"] } } },
  paths: {
    "/api/library": { get: { operationId: "getLibrary", ...answer } },
    "/api/storage": {
      get: {
        operationId: "getStorage",
        ...answer,
        parameters: [
          { name: "period", in: "query", schema: { $ref: "#/components/schemas/Period" } },
          { name: "marks", in: "query", schema: { enum: ["withFreeUpSpace"] } },
          { name: "unless", in: "query", schema: {} }
        ]
      }
    },
    "/api/choices": {
      get: {
        operationId: "choices",
        ...answer,
        parameters: [{ name: "kind", in: "query", required: true, schema: { enum: ["movie", "series"] } }]
      }
    },
    "/api/found": {
      get: { operationId: "found", ...answer, parameters: [{ name: "query", in: "query", required: true, schema: {} }] }
    },
    "/api/library/{id}/cast": { get: { operationId: "cast", ...answer } },
    "/api/requests": { post: { operationId: "request", ...answer } },
    "/console-api/devices": { get: { operationId: "listDevices", ...answer } }
  }
}

describe("the reads the demo home in the app answers", () => {
  it("records every read of the contract: a new one with an id says where its ids come from", () => {
    expect(unrecordedReads(contract)).toEqual([])
  })

  it("names a new read with an id, or with a query it can't do without, until readsWithIds has it", () => {
    expect(unrecordedReads(small)).toEqual(["/api/found", "/api/library/{id}/cast"])
  })

  it("finds in the contract the reads without an id, asked each way their listed values allow", () => {
    expect(plainReads(small).map(keyOf)).toEqual([
      "GET /api/library",
      "GET /api/storage",
      "GET /api/storage?marks=withFreeUpSpace",
      "GET /api/storage?period=7d",
      "GET /api/storage?marks=withFreeUpSpace&period=7d",
      "GET /api/storage?period=30d",
      "GET /api/storage?marks=withFreeUpSpace&period=30d",
      // `kind` is required: never left out.
      "GET /api/choices?kind=movie",
      "GET /api/choices?kind=series"
    ])
  })

  it("names an answer by its method, its path and its query sorted by name", () => {
    expect(keyOf({ path: "/api/library/movie:48" })).toBe("GET /api/library/movie:48")
    expect(keyOf({ path: "/api/storage", query: { period: "7d", marks: "withFreeUpSpace" } })).toBe(
      "GET /api/storage?marks=withFreeUpSpace&period=7d"
    )
    expect(keyOf({ path: "/api/search", query: { query: "sintel" }, whateverTheQuery: true })).toBe("GET /api/search")
  })

  it("asks the preview server with ids and values encoded", () => {
    expect(urlOf({ path: "/api/library/movie:48" })).toBe("/api/library/movie%3A48")
    expect(urlOf({ path: "/api/search", query: { query: "big buck" }, whateverTheQuery: true })).toBe(
      "/api/search?query=big+buck"
    )
  })

  it("reads the ids of the reads with one from the answers recorded before", () => {
    const recorded = new Map<string, Json>([
      ["GET /api/library", { items: [{ id: "movie:48" }, { id: "series:3" }] }],
      ["GET /api/suggestions", { items: [{ title: { kind: "series", tmdbId: 90228 } }] }],
      ["GET /api/search", {
        items: [{ kind: "series", tmdbId: 90228, tvdbId: 422712 }, { kind: "movie", tmdbId: 841 }]
      }],
      ["GET /api/titles/movie/841", { cast: [{ personId: 7006 }], crew: [{ personId: 7006 }] }]
    ])
    const reads = (path: string) => (readsWithIds[path]?.(recorded) ?? []).map(keyOf)
    expect(reads("/api/library/{id}/torrents")).toEqual([
      "GET /api/library/movie:48/torrents",
      "GET /api/library/series:3/torrents"
    ])
    expect(reads("/api/titles/{kind}/{tmdbId}")).toEqual(["GET /api/titles/series/90228", "GET /api/titles/movie/841"])
    expect(reads("/api/search/series/{tmdbId}")).toEqual(["GET /api/search/series/90228"])
    expect(reads("/api/people/{id}")).toEqual(["GET /api/people/7006"])
    // A series is added by its TVDB id: the answer that names it wins over the one that doesn't.
    expect(reads("/api/library/add-choices")).toEqual([
      "GET /api/library/add-choices?kind=series&tmdbId=90228&tvdbId=422712",
      "GET /api/library/add-choices?kind=movie&tmdbId=841"
    ])
  })

  it("has nothing to ask by id while nothing is recorded, apart from the Search", () => {
    const reads = Object.values(readsWithIds).flatMap((ask) => ask(new Map()))
    expect(reads.map(keyOf)).toEqual(["GET /api/search"])
  })

  it("answers the app's own housekeeping without doing anything", () => {
    expect(quietWrites(contract)).toEqual([
      "PATCH /api/devices/me",
      "DELETE /api/devices/me",
      "POST /api/devices/me/activity-tokens",
      "PUT /api/devices/me/activities/shown"
    ])
  })

  it("keeps the settings read and saved in the same shape, and no other write", () => {
    expect(keptSettings(contract)).toEqual([
      "/api/devices/me/preferences",
      "/api/fixes/settings",
      "/api/alerts/settings"
    ])
  })
})
