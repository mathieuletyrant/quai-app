import { describe, expect, it } from "@effect/vitest"
import type { MediaRequest } from "@quai/api"
import { nextRequests } from "@quai/domain/requests/Requests.ts"
import { Option } from "effect"

const request = (id: number, requestedAt: number): MediaRequest => ({
  id,
  title: `Title ${id}`,
  kind: "movie",
  seasons: [],
  requester: "Julie",
  is4k: false,
  requestedAt
})

describe("the requests waiting, worked out", () => {
  it("oldest first, Seerr's silence forgotten once it answers", () => {
    const silent = { list: { items: [request(1, 10)], status: "unavailable" as const }, silentSince: 5 }
    expect(nextRequests(silent, Option.some([request(2, 20), request(1, 10)]), 100)).toEqual({
      list: { items: [request(1, 10), request(2, 20)], status: "ok" }
    })
  })

  it("Seerr silent: what it listed last, since the first working out it missed", () => {
    const listed = { list: { items: [request(1, 10)], status: "ok" as const } }
    const first = nextRequests(listed, Option.none(), 100)
    expect(first).toEqual({ list: { items: [request(1, 10)], status: "unavailable" }, silentSince: 100 })
    expect(nextRequests(first, Option.none(), 160).silentSince).toBe(100)
    // Silent from the start: nothing to keep.
    expect(nextRequests(undefined, Option.none(), 100)).toEqual({
      list: { items: [], status: "unavailable" },
      silentSince: 100
    })
  })

  it("Seerr taken out of the configuration: its requests go at once", () => {
    const listed = { list: { items: [request(1, 10)], status: "ok" as const } }
    expect(nextRequests(listed, "notConfigured", 100)).toEqual({ list: { items: [], status: "notConfigured" } })
  })
})
