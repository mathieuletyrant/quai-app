import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { gunzipSync } from "node:zlib"
import { compressed, compressedFromBytes } from "../src/Compressed.ts"

describe("an answer to the app, compressed for the home link", () => {
  const library = JSON.stringify({
    items: Array.from({ length: 200 }, (_, id) => ({ id: `movie:${id}`, title: "Dune" }))
  })
  const asked = (accepts?: string) => ({
    method: "GET",
    path: "/api/library",
    headers: accepts === undefined ? {} : { "accept-encoding": accepts }
  })

  it.effect("is gzip, in base64, for an app that accepts it: smaller, and the same once read", () =>
    Effect.gen(function*() {
      const answer = yield* compressed(asked("gzip, deflate, br"), { status: 200, body: library })
      expect(answer).toMatchObject({ status: 200, encoding: "gzip" })
      expect(answer.body.length).toBeLessThan(library.length / 4)
      expect(gunzipSync(Buffer.from(answer.body, "base64")).toString()).toBe(library)
      // Its content type stays.
      expect(yield* compressed(asked("GZIP"), { status: 200, body: library, contentType: "text/plain" })).toMatchObject(
        {
          contentType: "text/plain",
          encoding: "gzip"
        }
      )
    }))

  it.effect("stays as it reads for an app that doesn't accept gzip, or refuses it", () =>
    Effect.gen(function*() {
      const answer = { status: 200, body: library }
      expect(yield* compressed(asked(), answer)).toBe(answer)
      expect(yield* compressed({ method: "GET", path: "/api/library" }, answer)).toBe(answer)
      expect(yield* compressed(asked("br, deflate"), answer)).toBe(answer)
      expect(yield* compressed(asked("gzip;q=0, br"), answer)).toBe(answer)
      expect((yield* compressed(asked("br, gzip;q=0.5"), answer)).encoding).toBe("gzip")
    }))

  it.effect("stays as it reads when it is small, empty, or compressed already", () =>
    Effect.gen(function*() {
      const small = { status: 200, body: "x".repeat(compressedFromBytes - 1) }
      expect(yield* compressed(asked("gzip"), small)).toBe(small)
      expect((yield* compressed(asked("gzip"), { status: 200, body: "x".repeat(compressedFromBytes) })).encoding).toBe(
        "gzip"
      )
      const empty = { status: 304, body: "" }
      expect(yield* compressed(asked("gzip"), empty)).toBe(empty)
      const already = { status: 200, body: library, encoding: "gzip" as const }
      expect(yield* compressed(asked("gzip"), already)).toBe(already)
    }))
})
