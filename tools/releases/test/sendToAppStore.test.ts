import { generateKeyPairSync } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppStoreConnect } from "../src/AppStoreConnect.ts"
import { GitHubReleases } from "../src/GitHubReleases.ts"
import { Run } from "../src/Run.ts"
import { sendToAppStore } from "../src/sendToAppStore.ts"

const p8 = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" })
const key = { id: "K", issuer: "I", p8: p8.toString() }

describe("sending a version to the App Store", () => {
  let processing: string
  let versions: Array<[version: string, state: string]>
  let openSubmission: { data: Array<unknown>; included?: Array<unknown> }
  let writes: Array<[request: string, data: any]>
  let texts: string

  const answer = (url: URL): unknown => {
    const path = url.pathname
    if (url.hostname === "api.github.com") return [{ id: 1, tag_name: "v3.64.0", body: "", draft: false }]
    if (path.endsWith("/builds")) {
      const attributes = { version: "202701030900", processingState: processing }
      return { data: processing === "" ? [] : [{ id: "build", attributes }] }
    }
    if (path.endsWith("/appStoreVersionLocalizations")) {
      return { data: [{ id: "english", attributes: { locale: "en-US" } }] }
    }
    if (path.endsWith("/reviewSubmissions")) return openSubmission
    return {
      data: versions.map(([versionString, appVersionState]) => ({
        id: `id-${versionString}`,
        attributes: { versionString, appVersionState }
      }))
    }
  }

  const send = async (asked?: string, preview = false) => {
    const run = new Run(preview)
    await sendToAppStore({ run, apple: new AppStoreConnect(key), releases: new GitHubReleases("token"), texts }, asked)
    return run.said.join("\n")
  }

  beforeEach(() => {
    processing = "VALID"
    versions = [["3.63.0", "READY_FOR_DISTRIBUTION"], ["3.9.0", "REPLACED_WITH_NEW_VERSION"]]
    openSubmission = { data: [] }
    writes = []
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
      const url = new URL(address)
      if (!init?.method || init.method === "GET") return Response.json(answer(url))
      const { data } = JSON.parse(String(init.body))
      writes.push([`${init.method} ${url.pathname.replace("/v1/", "")}`, data])
      return Response.json({ data: { id: `new-${data.type}` } })
    })
    texts = mkdtempSync(join(tmpdir(), "quai-texts-"))
    mkdirSync(join(texts, "3.64.0"))
    writeFileSync(join(texts, "3.64.0", "discord.md"), "## 🚢 Quai 3.64\n")
    writeFileSync(join(texts, "3.64.0", "whats-new.txt"), "• Collections: a sentence.\n")
    writeFileSync(join(texts, "3.64.0", "promotional.txt"), "A sentence.\n")
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    rmSync(texts, { recursive: true })
  })

  it("makes the version, with its texts and its build, and submits it", async () => {
    await send()
    expect(writes.map(([request]) => request)).toEqual([
      "POST appStoreVersions",
      "PATCH appStoreVersionLocalizations/english",
      "PATCH appStoreVersions/new-appStoreVersions/relationships/build",
      "POST reviewSubmissions",
      "POST reviewSubmissionItems",
      "PATCH reviewSubmissions/new-reviewSubmissions"
    ])
    expect(writes[0]![1].attributes).toEqual({
      platform: "IOS",
      versionString: "3.64.0",
      releaseType: "AFTER_APPROVAL"
    })
    expect(writes[1]![1].attributes).toEqual({
      whatsNew: "• Collections: a sentence.",
      promotionalText: "A sentence."
    })
    expect(writes[2]![1]).toEqual({ type: "builds", id: "build" })
    expect(writes[4]![1].relationships.appStoreVersion.data.id).toBe("new-appStoreVersions")
    expect(writes[5]![1].attributes).toEqual({ submitted: true })
  })

  it("takes over the version already being prepared, whatever its number", async () => {
    versions.push(["3.63.1", "PREPARE_FOR_SUBMISSION"])
    await send()
    expect(writes[0]![0]).toBe("PATCH appStoreVersions/id-3.63.1")
    expect(writes[0]![1].attributes.versionString).toBe("3.64.0")
  })

  it("finishes what an interrupted run left open", async () => {
    versions.push(["3.64.0", "READY_FOR_REVIEW"])
    openSubmission = { data: [{ id: "open" }], included: [{ type: "appStoreVersions", id: "id-3.64.0" }] }
    await send()
    expect(writes.map(([request]) => request)).not.toContain("POST reviewSubmissionItems")
    expect(writes.at(-1)![0]).toBe("PATCH reviewSubmissions/open")
  })

  it.each(["WAITING_FOR_REVIEW", "IN_REVIEW", "REJECTED", "PENDING_APPLE_RELEASE"])(
    "sends nothing while a version is %s",
    async (state) => {
      versions.push(["3.63.1", state])
      await expect(send()).rejects.toThrow(`3.63.1 is ${state}`)
      expect(writes).toEqual([])
    }
  )

  it("sends no version the App Store already had, or is past", async () => {
    versions.push(["3.64.0", "READY_FOR_DISTRIBUTION"])
    await expect(send()).rejects.toThrow("already on the App Store")
    versions = [["3.100.0", "READY_FOR_DISTRIBUTION"]]
    await expect(send("3.64.0")).rejects.toThrow("3.100.0 was already on the App Store")
    expect(writes).toEqual([])
  })

  it("needs the version's texts and its build", async () => {
    await expect(send("3.65.0")).rejects.toThrow("3.65.0 has no texts")
    processing = "PROCESSING"
    await expect(send()).rejects.toThrow("no build of 3.64.0 ready")
    processing = ""
    await expect(send()).rejects.toThrow("no build of 3.64.0 ready")
    expect(writes).toEqual([])
  })

  it("shows the texts and writes nothing in a preview", async () => {
    const said = await send("", true)
    expect(said).toContain("• Collections: a sentence.")
    expect(said).toContain("Would send 3.64.0 (202701030900) to the App Store review")
    expect(writes).toEqual([])
  })
})
