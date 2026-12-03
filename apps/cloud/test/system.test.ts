import { describe, expect, it } from "@effect/vitest"
import { QuaiApi } from "@quai/api"
import { PublicAccess } from "@quai/domain/PublicAccess.ts"
import { homeUpdate, isNewerRelease, releaseNumbers } from "@quai/domain/Version.ts"
import { Effect, Layer, Option } from "effect"
import { HttpApiTest } from "effect/http-api"
import { TestClock } from "effect/testing"
import { TestApp, testAppWith } from "./testApp.ts"

const noPublicAccess = Layer.succeed(PublicAccess, PublicAccess.make(Option.none(), []))

/** The routes, run by a Quai Home on this release, linked to a Cloud on that one (none: never welcomed). */
const homeOn = (version: string, cloudVersion: string | undefined) =>
  testAppWith(noPublicAccess, undefined, undefined, { version, startedAt: 0, cloudVersion: () => cloudVersion })

describe("system", () => {
  it.effect("health returns the version and uptime", () =>
    Effect.gen(function*() {
      const client = yield* HttpApiTest.groups(QuaiApi, ["system"])
      yield* TestClock.adjust("90 seconds")
      const health = yield* client.system.health()
      expect(health.status).toBe("ok")
      expect(health.version).toBe("test")
      expect(health.uptimeSeconds).toBe(90)
      expect(health).not.toHaveProperty("cloudVersion")
      expect(health).not.toHaveProperty("update")
    }).pipe(Effect.provide(TestApp)))

  it.effect("on Quai Home, says the Cloud's version and the newer Quai Home it means", () =>
    Effect.gen(function*() {
      const client = yield* HttpApiTest.groups(QuaiApi, ["system"])
      const health = yield* client.system.health()
      expect(health).toMatchObject({ version: "3.15.2", cloudVersion: "3.16.0", update: { version: "3.16.0" } })
    }).pipe(Effect.provide(homeOn("3.15.2", "3.16.0"))))

  it.effect("on Quai Home, says no update when the Cloud is on the same release, an older one, or none yet", () =>
    Effect.gen(function*() {
      for (const [home, cloud] of [["3.16.0", "3.16.0"], ["3.16.0", "3.15.2"], ["3.16.0", undefined]] as const) {
        const health = yield* Effect.provide(
          Effect.flatMap(HttpApiTest.groups(QuaiApi, ["system"]), (client) => client.system.health()),
          homeOn(home, cloud)
        )
        expect(health).not.toHaveProperty("update")
        expect(health.cloudVersion).toBe(cloud)
      }
    }))
})

describe("a newer Quai Home", () => {
  it("reads a release's three numbers, with or without its v; nothing else is a release", () => {
    expect(releaseNumbers("3.15.2")).toEqual(Option.some([3, 15, 2]))
    expect(releaseNumbers("v10.0.1")).toEqual(Option.some([10, 0, 1]))
    expect(releaseNumbers("dev")).toEqual(Option.none())
    expect(releaseNumbers("3.16.0-rc.1")).toEqual(Option.none())
    expect(releaseNumbers("3.16")).toEqual(Option.none())
  })

  it("compares the numbers, not the text: 3.10 comes after 3.9", () => {
    expect(isNewerRelease("3.10.0", "3.9.9")).toBe(true)
    expect(isNewerRelease("4.0.0", "3.99.99")).toBe(true)
    expect(isNewerRelease("3.15.3", "3.15.2")).toBe(true)
    expect(isNewerRelease("3.15.2", "3.15.2")).toBe(false)
    expect(isNewerRelease("3.15.1", "3.15.2")).toBe(false)
    expect(isNewerRelease("2.0.0", "dev")).toBe(false)
    expect(isNewerRelease("dev", "2.0.0")).toBe(false)
  })

  it("is the Cloud's release when newer than the home's, written without its v", () => {
    expect(homeUpdate("3.15.2", "v3.16.0")).toEqual(Option.some({ version: "3.16.0" }))
    expect(homeUpdate("3.15.2", undefined)).toEqual(Option.none())
    expect(homeUpdate("dev", "3.16.0")).toEqual(Option.none())
  })
})
