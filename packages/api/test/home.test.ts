import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import * as HomeId from "../src/HomeId.ts"
import { HomeProtocol } from "../src/index.ts"

describe("home id", () => {
  it("is the first 32 hex chars of the SHA-256 of the public key (SPKI DER)", () => {
    // A fixed Ed25519 key, so the id can't change under a home that already linked with it.
    expect(HomeId.homeId("MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=")).toBe(
      "a1e9156054e04fac899ae9f275132cdc"
    )
  })
})

describe("app relay", () => {
  it("relays the API's routes, never the console's nor a path that climbs out", () => {
    expect(HomeProtocol.isAppPath("/api/library")).toBe(true)
    expect(HomeProtocol.isAppPath("/api/upcoming?days=7")).toBe(true)
    expect(HomeProtocol.isAppPath("/api/library/movie%3A48")).toBe(true)
    expect(HomeProtocol.isAppPath("/api/search?query=coffee%20shop")).toBe(true)
    expect(HomeProtocol.isAppPath("/api/search?query=100%25")).toBe(true)
    expect(HomeProtocol.isAppPath("/console-api/devices")).toBe(false)
    expect(HomeProtocol.isAppPath("/api/../console-api/devices")).toBe(false)
    expect(HomeProtocol.isAppPath("/home")).toBe(false)
  })

  it("doesn't read an encoded path as an API route before the router decodes it", () => {
    for (
      const path of [
        "/api/%2e%2e/console-api/devices",
        "/api/%2e%2e//console-api/devices",
        "/api/%2e%2e/%63onsole-api/devices",
        "/api/%2e%2e/console%2dapi/devices",
        "/api/%2e%2e/CONSOLE-API/devices",
        "/api/%2e%2e/console%2dapi/pairing-codes",
        "/api/%2e%2e/console%2dapi%2fdevices",
        "/api/%252e%252e/console%252dapi/devices",
        "/api/library/movie%25",
        "/api/%"
      ]
    ) {
      expect(HomeProtocol.isAppPath(path), path).toBe(false)
    }
  })
})

describe("protocol", () => {
  it("a Cloud serves the Quai Homes that run Quai, from protocol 13 on", () => {
    expect(HomeProtocol.minProtocolVersion).toBe(13)
    expect(HomeProtocol.protocolVersion).toBeGreaterThanOrEqual(HomeProtocol.minProtocolVersion)
  })

  it("a Hello from protocol 13, with the services it no longer needs to say, still reads", () => {
    const hello = {
      _tag: "Hello",
      protocol: 13,
      homeVersion: "2.5.0",
      publicKey: "key",
      services: ["radarr"],
      webUrls: { radarr: ["http://umbrel.local:7878"] }
    }
    expect(Schema.decodeUnknownSync(HomeProtocol.HomeMessage)(hello)).toEqual({
      _tag: "Hello",
      protocol: 13,
      homeVersion: "2.5.0",
      publicKey: "key"
    })
  })
})
