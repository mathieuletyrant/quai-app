import { describe, expect, it } from "vitest"
import { decide, deployedFingerprint, deployMessage, fingerprintOf } from "../scripts/deployDecision.ts"

const bytes = (text: string) => new TextEncoder().encode(text)
const fingerprint = "a".repeat(64)

describe("fingerprintOf", () => {
  it("is the same for the same parts, in any order", async () => {
    const bundle = { name: "bundle", bytes: bytes("console.log(1)") }
    const image = { name: "image", bytes: bytes("FROM node:22-alpine") }
    expect(await fingerprintOf([bundle, image])).toBe(await fingerprintOf([image, bundle]))
    expect(await fingerprintOf([bundle, image])).toMatch(/^[0-9a-f]{64}$/)
  })

  it("changes when one part changes", async () => {
    const image = { name: "image", bytes: bytes("FROM node:22-alpine") }
    expect(await fingerprintOf([{ name: "bundle", bytes: bytes("console.log(1)") }, image])).not.toBe(
      await fingerprintOf([{ name: "bundle", bytes: bytes("console.log(2)") }, image])
    )
  })

  it("changes when bytes move from one part to the next", async () => {
    expect(await fingerprintOf([{ name: "first", bytes: bytes("ab") }, { name: "second", bytes: bytes("c") }])).not
      .toBe(await fingerprintOf([{ name: "first", bytes: bytes("a") }, { name: "second", bytes: bytes("bc") }]))
  })

  it("fingerprints nothing too", async () => {
    expect(await fingerprintOf([])).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe("deployMessage and deployedFingerprint", () => {
  it("reads back the fingerprint a deployment was made with", () => {
    expect(deployMessage("3.16.1", fingerprint)).toBe(`Quai Cloud 3.16.1 cloud-fingerprint:${fingerprint}`)
    expect(deployedFingerprint(deployMessage("3.16.1", fingerprint))).toBe(fingerprint)
  })

  it("finds none in a message without one, or no message", () => {
    expect(deployedFingerprint("Automatic deployment on upload.")).toBeUndefined()
    expect(deployedFingerprint("cloud-fingerprint:short")).toBeUndefined()
    expect(deployedFingerprint(undefined)).toBeUndefined()
  })
})

describe("decide", () => {
  const deployed = deployMessage("3.16.0", fingerprint)

  it("keeps the deployment, and the homes' links, when what the Cloud runs didn't change", () => {
    expect(decide({ forced: false, deployedMessage: deployed, fingerprint }).deploy).toBe(false)
  })

  it("deploys when what the Cloud runs changed", () => {
    expect(decide({ forced: false, deployedMessage: deployed, fingerprint: "b".repeat(64) })).toEqual({
      deploy: true,
      reason: "what the Cloud runs changed"
    })
  })

  it("deploys when the deployed version has no fingerprint", () => {
    expect(decide({ forced: false, deployedMessage: "Automatic deployment on upload.", fingerprint }).deploy).toBe(true)
    expect(decide({ forced: false, deployedMessage: undefined, fingerprint }).deploy).toBe(true)
  })

  it("deploys when asked by hand, even unchanged", () => {
    expect(decide({ forced: true, deployedMessage: deployed, fingerprint }).deploy).toBe(true)
  })
})
