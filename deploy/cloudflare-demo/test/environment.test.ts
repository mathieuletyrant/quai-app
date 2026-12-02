import { describe, expect, it } from "vitest"
import { containerEnvironment } from "../src/environment.ts"

describe("the demo container's environment", () => {
  it("carries the APNs key when its three parts are set", () => {
    expect(containerEnvironment({ QUAI_APNS_KEY: " pem ", QUAI_APNS_KEY_ID: "K", QUAI_APNS_TEAM_ID: "T" })).toEqual({
      QUAI_APNS_KEY: "pem",
      QUAI_APNS_KEY_ID: "K",
      QUAI_APNS_TEAM_ID: "T"
    })
  })

  it("carries none when a part is missing or blank: no pushes rather than a broken key", () => {
    expect(containerEnvironment({})).toEqual({})
    expect(containerEnvironment({ QUAI_APNS_KEY: "pem", QUAI_APNS_KEY_ID: "K" })).toEqual({})
    expect(containerEnvironment({ QUAI_APNS_KEY: "pem", QUAI_APNS_KEY_ID: " ", QUAI_APNS_TEAM_ID: "T" })).toEqual({})
  })
})
