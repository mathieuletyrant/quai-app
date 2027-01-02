import { generateKeyPairSync } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppStoreConnect } from "../src/AppStoreConnect.ts"
import { followRelease } from "../src/followRelease.ts"
import { GitHubReleases } from "../src/GitHubReleases.ts"
import { Run } from "../src/Run.ts"

const webhook = "https://discord.com/api/webhooks/1/secret"
const p8 = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" })
const key = { id: "K", issuer: "I", p8: p8.toString() }

/** Apple, GitHub and Discord, as the run sees them: each answers from this state, and its writes change it. */
class FakeServices {
  build: { processing: string; external: string; groups: Array<string> } | undefined = {
    processing: "VALID",
    external: "READY_FOR_BETA_SUBMISSION",
    groups: ["internal"]
  }
  notes: string | undefined
  reviewingAnother = false
  onTheAppStore = ["3.62.1", "3.9.0"]
  bodies: Record<string, string> = { "3.64.0": "changelog", "3.62.1": "changelog" }
  latest = "3.64.0"
  discordStatus = 200
  messages: Array<any> = []
  writes: Array<string> = []

  readonly fetch = async (address: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(address))
    const method = init?.method ?? "GET"
    const sent = init?.body ? JSON.parse(String(init.body)) : undefined
    if (method !== "GET") this.writes.push(`${method} ${url.hostname === "discord.com" ? "discord" : url.pathname}`)
    if (url.hostname === "discord.com") return this.#discord(sent)
    if (url.hostname === "api.github.com") return Response.json(this.#gitHub(url.pathname, sent))
    const answer = this.#apple(url, method, sent)
    return answer === undefined ? new Response(null, { status: 204 }) : Response.json(answer)
  }

  #discord(sent: any): Response {
    if (this.discordStatus !== 200) return new Response("down", { status: this.discordStatus })
    this.messages.push(sent)
    return Response.json({ id: "1" })
  }

  #gitHub(path: string, sent: any): unknown {
    const versions = Object.keys(this.bodies)
    const last = path.split("/").at(-1)!
    if (sent) {
      this.bodies[versions[Number(last)]!] = sent.body
      return {}
    }
    const version = last === "latest" ? this.latest : last.replace("v", "")
    return { id: versions.indexOf(version), tag_name: `v${version}`, body: this.bodies[version] }
  }

  #apple(url: URL, method: string, sent: any): unknown {
    const path = url.pathname.replace("/v1/", "")
    return method === "GET" ? this.#appleRead(path, url.searchParams) : this.#appleWrite(path, sent)
  }

  #appleWrite(path: string, sent: any): unknown {
    if (path.startsWith("betaGroups/")) {
      this.build!.groups.push(path.split("/")[1]!)
      return undefined
    }
    if (path.startsWith("betaBuildLocalizations")) this.notes = sent.data.attributes.whatsNew
    if (path === "betaAppReviewSubmissions") this.build!.external = "WAITING_FOR_BETA_REVIEW"
    return { data: {} }
  }

  #appleRead(path: string, asked: URLSearchParams): unknown {
    if (path.endsWith("/appStoreVersions")) {
      return { data: this.onTheAppStore.map((versionString) => ({ attributes: { versionString } })) }
    }
    if (path.endsWith("/betaGroups")) {
      return { data: ["internal", "public"].map((id) => ({ id, attributes: { isInternalGroup: id === "internal" } })) }
    }
    if (path.endsWith("/betaBuildLocalizations")) {
      const english = { id: "notes", attributes: { locale: "en-US", whatsNew: this.notes } }
      return { data: this.notes === undefined ? [] : [english] }
    }
    if (asked.has("filter[betaAppReviewSubmission.betaReviewState]")) {
      return { data: this.reviewingAnother ? [{}] : [] }
    }
    if (this.build === undefined) return { data: [] }
    return {
      data: [{ id: "build", attributes: { version: "202701030900", processingState: this.build.processing } }],
      included: [
        { type: "buildBetaDetails", id: "build", attributes: { externalBuildState: this.build.external } },
        ...this.build.groups.map((id) => ({ type: "betaGroups", id }))
      ]
    }
  }
}

describe("following a release", () => {
  let services: FakeServices
  let texts: string

  const follow = async (preview = false) => {
    const run = new Run(preview)
    await followRelease({
      run,
      apple: new AppStoreConnect(key),
      releases: new GitHubReleases("token"),
      discordWebhook: webhook,
      texts
    })
    return run.said.join("\n")
  }

  const writeTexts = (version: string) => {
    mkdirSync(join(texts, version))
    writeFileSync(join(texts, version, "discord.md"), `## 🚢 Quai ${version}\n\n🎬 **Collections**: a sentence.\n`)
    writeFileSync(join(texts, version, "whats-new.txt"), "• Collections: a sentence.\n")
    writeFileSync(join(texts, version, "promotional.txt"), "A sentence.\n")
  }

  beforeEach(() => {
    services = new FakeServices()
    vi.stubGlobal("fetch", services.fetch)
    vi.spyOn(console, "log").mockImplementation(() => {})
    texts = mkdtempSync(join(tmpdir(), "quai-texts-"))
    writeTexts("3.64.0")
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    rmSync(texts, { recursive: true })
  })

  it("gives a processed build its notes, the external testers and the beta review", async () => {
    await follow()
    expect(services.notes).toBe("• Collections: a sentence.")
    expect(services.build).toMatchObject({ groups: ["internal", "public"], external: "WAITING_FOR_BETA_REVIEW" })
    expect(services.messages).toEqual([])
  })

  it("does nothing more while Apple reviews it", async () => {
    await follow()
    services.writes = []
    await follow()
    expect(services.writes).toEqual([])
  })

  it("announces it once it is out on TestFlight, and never twice", async () => {
    services.build!.external = "IN_BETA_TESTING"
    await follow()
    await follow()
    expect(services.messages).toEqual([{
      content: "## 🚢 Quai 3.64.0\nOut now on TestFlight.\n\n🎬 **Collections**: a sentence.",
      allowed_mentions: { parse: [] }
    }])
    expect(services.bodies["3.64.0"]).toMatch(/^changelog\n/)
  })

  it("announces the version on the App Store, not an earlier one Apple still lists", async () => {
    services.onTheAppStore = ["3.9.0", "3.64.0", "3.62.1"]
    await follow()
    await follow()
    expect(services.messages.map(({ content }) => content.split("\n")[1])).toEqual(["Out now on the App Store."])
  })

  it("announces on the App Store a version that isn't the latest release", async () => {
    writeTexts("3.62.1")
    await follow()
    expect(services.messages).toHaveLength(1)
    expect(services.bodies["3.62.1"]).toContain("announced-app-store")
    expect(services.bodies["3.64.0"]).toBe("changelog")
  })

  it("brings a version without texts to the testers, and announces nothing", async () => {
    rmSync(join(texts, "3.64.0"), { recursive: true })
    expect(await follow()).toContain("3.64.0 has no texts")
    expect(services.notes).toBeUndefined()
    expect(services.build!.external).toBe("WAITING_FOR_BETA_REVIEW")
    services.build!.external = "IN_BETA_TESTING"
    await follow()
    expect(services.messages).toEqual([])
  })

  it("corrects notes that changed, and leaves the same ones", async () => {
    services.notes = "Old notes"
    await follow()
    expect(services.writes).toContain("PATCH /v1/betaBuildLocalizations/notes")
    services.writes = []
    await follow()
    expect(services.writes).toEqual([])
  })

  it("waits for a build Apple hasn't received or processed", async () => {
    services.build!.processing = "PROCESSING"
    await follow()
    services.build = undefined
    await follow()
    expect(services.writes).toEqual([])
  })

  it("waits for the build Apple is already reviewing", async () => {
    services.reviewingAnother = true
    expect(await follow()).toContain("reviewing another build")
    expect(services.writes).not.toContain("POST /v1/betaAppReviewSubmissions")
  })

  it("fails once for a build Apple refused, then only says it", async () => {
    services.build!.external = "BETA_REJECTED"
    await expect(follow()).rejects.toThrow("3.64.0 (202701030900) can't be tested")
    expect(await follow()).toContain("BETA_REJECTED")
  })

  it("announces at the next run when Discord didn't answer, and keeps its address out of the error", async () => {
    services.build!.external = "IN_BETA_TESTING"
    services.discordStatus = 503
    const failure = await follow().catch((error: Error) => error.message)
    expect(failure).toBe("Discord answered 503: down")
    expect(services.bodies["3.64.0"]).toBe("changelog")
    services.discordStatus = 200
    await follow()
    expect(services.messages).toHaveLength(1)
  })

  it("writes nothing in a preview", async () => {
    expect(await follow(true)).toContain("Would send 3.64.0 to the beta review")
    services.build!.external = "IN_BETA_TESTING"
    expect(await follow(true)).toContain("Would announce 3.64.0")
    services.build!.external = "BETA_REJECTED"
    await follow(true)
    expect(services.writes).toEqual([])
  })
})
