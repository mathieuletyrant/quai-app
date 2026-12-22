import { describe, expect, it } from "@effect/vitest"
import { canonicalPath } from "../src/Path.ts"

describe("canonicalPath", () => {
  it("reads a path as the router does, before any filter sees it", () => {
    expect(canonicalPath("/api/%2e%2e/console%2dapi/devices")).toBe("/console-api/devices")
    expect(canonicalPath("/api/%2e%2e//console-api/devices")).toBe("/console-api/devices")
    expect(canonicalPath("/api/%2e%2e/%63onsole-api/devices")).toBe("/console-api/devices")
    expect(canonicalPath("/api/%252e%252e/console%252dapi/devices")).toBe("/console-api/devices")
    expect(canonicalPath("//console-api/devices")).toBe("/console-api/devices")
  })

  it("fails closed on encodings it can't settle, and keeps legitimate app paths", () => {
    expect(canonicalPath("/api/%25252e%25252e/console%252dapi/devices")).toBeUndefined()
    expect(canonicalPath("/api/%")).toBeUndefined()
    expect(canonicalPath("https://quai.example.com/api/library")).toBeUndefined()
    expect(canonicalPath("/api/library/movie%3A48")).toBe("/api/library/movie:48")
    expect(canonicalPath("/api/search?query=coffee%20shop")).toBe("/api/search")
    expect(canonicalPath("/api/upcoming?days=7")).toBe("/api/upcoming")
  })
})
