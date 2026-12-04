import { describe, expect, it } from "vitest"
import { containerEnvironment, needsRestart, settingsFingerprint } from "../src/environment.ts"

describe("containerEnvironment", () => {
  it("passes Quai Cloud its settings and the port it listens on", () => {
    expect(containerEnvironment({
      QUAI_CLOUD_PUBLIC_URL: "https://cloud.quai.stream",
      QUAI_MAX_HOMES: "25",
      QUAI_APNS_KEY: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
      QUAI_APNS_KEY_ID: "ABCDE12345",
      QUAI_APNS_TEAM_ID: "FGHIJ67890",
      QUAI_STATUS_TOKEN: "s3cret"
    })).toEqual({
      QUAI_PORT: "8787",
      NODE_OPTIONS: "--max-old-space-size=160 --max-semi-space-size=8",
      QUAI_CLOUD_PUBLIC_URL: "https://cloud.quai.stream",
      QUAI_MAX_HOMES: "25",
      QUAI_APNS_KEY: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
      QUAI_APNS_KEY_ID: "ABCDE12345",
      QUAI_APNS_TEAM_ID: "FGHIJ67890",
      QUAI_STATUS_TOKEN: "s3cret"
    })
  })

  it("leaves out what is unset or blank, so Quai Cloud runs without pushes", () => {
    expect(containerEnvironment({ QUAI_APNS_KEY: "  ", QUAI_APNS_KEY_ID: "" })).toEqual({
      QUAI_PORT: "8787",
      NODE_OPTIONS: "--max-old-space-size=160 --max-semi-space-size=8"
    })
  })

  it("leaves the version to the image, built with it", () => {
    expect(containerEnvironment({ QUAI_VERSION: "0.23.0" } as never)).not.toHaveProperty("QUAI_VERSION")
  })

  it("passes nothing that isn't a Quai Cloud setting", () => {
    const env = { QUAI_CLOUD_PUBLIC_URL: "https://cloud.quai.stream", CLOUDFLARE_API_TOKEN: "secret" }
    expect(containerEnvironment(env)).not.toHaveProperty("CLOUDFLARE_API_TOKEN")
  })
})

describe("the container's settings", () => {
  it("have a digest that changes with any value, not with their order, and shows no value", async () => {
    const one = await settingsFingerprint({ QUAI_PORT: "8787", QUAI_STATUS_TOKEN: "s3cret" })
    expect(one).toMatch(/^[0-9a-f]{64}$/)
    expect(one).not.toContain("s3cret")
    expect(await settingsFingerprint({ QUAI_STATUS_TOKEN: "s3cret", QUAI_PORT: "8787" })).toBe(one)
    expect(await settingsFingerprint({ QUAI_PORT: "8787", QUAI_STATUS_TOKEN: "other" })).not.toBe(one)
    expect(await settingsFingerprint({ QUAI_PORT: "8787" })).not.toBe(one)
  })

  it("restart a running container started with others, or before they were kept; never one that isn't running", () => {
    expect(needsRestart("a", "a", true)).toBe(false)
    expect(needsRestart("a", "b", true)).toBe(true)
    expect(needsRestart(undefined, "b", true)).toBe(true)
    expect(needsRestart("a", "b", false)).toBe(false)
    expect(needsRestart(undefined, "b", false)).toBe(false)
  })
})
