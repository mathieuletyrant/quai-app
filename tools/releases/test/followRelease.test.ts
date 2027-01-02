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

interface FakeBuild {
  number: string
  processing: string
  external: string
  groups: Array<string>
  notes?: string
}

/** A release's text, with the build made of it. */
const changelog = (build: string) => `changelog\n<!-- quai:build-${build} -->`

/** Apple, GitHub and Discord, as the run sees them: each answers from this state, and its writes change it. */
class FakeServices {
  builds: Record<string, FakeBuild> = {
    "3.64.0": { number: "64", processing: "VALID", external: "READY_FOR_BETA_SUBMISSION", groups: ["internal"] },
    "3.62.1": { number: "62", processing: "VALID", external: "IN_BETA_TESTING", groups: ["internal", "public"] }
  }
  reviewingAnother = false
  appleRefusesGroups = false
  onTheAppStore = ["3.62.1", "3.9.0"]
  bodies: Record<string, string> = { "3.64.0": changelog("64"), "3.62.1": changelog("62") }
  discordStatus = 200
  discordLosesTheAnswer = false
  messages: Array<any> = []
  writes: Array<string> = []

  readonly fetch = async (address: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(address))
    const method = init?.method ?? "GET"
    const sent = init?.body ? JSON.parse(String(init.body)) : undefined
    if (method !== "GET") this.writes.push(`${method} ${url.hostname === "discord.com" ? "discord" : url.pathname}`)
    if (url.hostname === "discord.com") return this.#discord(sent)
    if (url.hostname === "api.github.com") return Response.json(this.#gitHub(url.pathname, sent))
    if (this.appleRefusesGroups && method === "POST" && url.pathname.startsWith("/v1/betaGroups/")) {
      return new Response("not allowed", { status: 409 })
    }
    const answer = this.#apple(url, method, sent)
    return answer === undefined ? new Response(null, { status: 204 }) : Response.json(answer)
  }

  #discord(sent: any): Response {
    if (this.discordStatus !== 200) return new Response("down", { status: this.discordStatus })
    this.messages.push(sent)
    if (this.discordLosesTheAnswer) throw new TypeError("fetch failed")
    return Response.json({ id: "1" })
  }

  #gitHub(path: string, sent: any): unknown {
    const versions = Object.keys(this.bodies)
    const last = path.split("/").at(-1)!
    if (sent) {
      expect(sent.make_latest).toBe("legacy")
      this.bodies[versions[Number(last)]!] = sent.body
      return {}
    }
    const releases = versions.map((version, id) => ({ id, tag_name: `v${version}`, body: this.bodies[version] }))
    return last === "releases" ? releases : releases.find((release) => release.tag_name === last)
  }

  #apple(url: URL, method: string, sent: any): unknown {
    const path = url.pathname.replace("/v1/", "")
    return method === "GET" ? this.#appleRead(path, url.searchParams) : this.#appleWrite(path, sent)
  }

  #appleWrite(path: string, sent: any): unknown {
    if (path.startsWith("betaGroups/")) {
      this.builds[sent.data[0].id]!.groups.push(path.split("/")[1]!)
      return undefined
    }
    const build = this.builds[sent.data.relationships?.build.data.id ?? sent.data.id.replace("notes-", "")]!
    if (path.startsWith("betaBuildLocalizations")) build.notes = sent.data.attributes.whatsNew
    if (path === "betaAppReviewSubmissions") build.external = "WAITING_FOR_BETA_REVIEW"
    return { data: {} }
  }

  #appleRead(path: string, asked: URLSearchParams): unknown {
    if (path.endsWith("/appStoreVersions")) {
      const appVersionState = "READY_FOR_DISTRIBUTION"
      return { data: this.onTheAppStore.map((versionString) => ({ attributes: { versionString, appVersionState } })) }
    }
    if (path.endsWith("/betaGroups")) {
      return { data: ["internal", "public"].map((id) => ({ id, attributes: { isInternalGroup: id === "internal" } })) }
    }
    if (path.endsWith("/betaBuildLocalizations")) {
      const version = path.split("/")[1]!
      const whatsNew = this.builds[version]!.notes
      return { data: whatsNew ? [{ id: `notes-${version}`, attributes: { locale: "en-US", whatsNew } }] : [] }
    }
    if (asked.has("filter[betaAppReviewSubmission.betaReviewState]")) {
      return { data: this.reviewingAnother ? [{}] : [] }
    }
    if (asked.has("filter[betaGroups]")) {
      const groups = this.builds[asked.get("filter[id]")!]!.groups
      return { data: groups.includes(asked.get("filter[betaGroups]")!) ? [{}] : [] }
    }
    const version = asked.get("filter[preReleaseVersion.version]")!
    const build = this.builds[version]
    if (build === undefined || build.number !== asked.get("filter[version]")) return { data: [] }
    return {
      data: [{ id: version, attributes: { version: build.number, processingState: build.processing } }],
      included: [
        { type: "buildBetaDetails", id: version, attributes: { externalBuildState: build.external } }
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
    expect(services.builds["3.64.0"]).toMatchObject({
      notes: "• Collections: a sentence.",
      groups: ["internal", "public"],
      external: "WAITING_FOR_BETA_REVIEW"
    })
    expect(services.messages).toEqual([])
  })

  it("does nothing more while Apple reviews it", async () => {
    await follow()
    services.writes = []
    await follow()
    expect(services.writes).toEqual([])
  })

  it("announces it once it is out on TestFlight, and never twice", async () => {
    services.builds["3.64.0"]!.external = "IN_BETA_TESTING"
    await follow()
    await follow()
    expect(services.messages).toEqual([{
      content: "## 🚢 Quai 3.64.0\nOut now on TestFlight.\n\n🎬 **Collections**: a sentence.\n\n" +
        "🧪 TestFlight: <https://testflight.apple.com/join/RpYX68mQ>",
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

  it("doesn't repeat on the App Store the list TestFlight's message had", async () => {
    services.builds["3.64.0"]!.external = "IN_BETA_TESTING"
    await follow()
    services.onTheAppStore = ["3.64.0"]
    await follow()
    expect(services.messages).toHaveLength(2)
    expect(services.messages[1].content).toBe(
      "## 🚢 Quai 3.64.0\nOut now on the App Store.\n\n📱 App Store: <https://apps.apple.com/app/id6836390669>"
    )
  })

  it("announces on the App Store a version that isn't the latest release", async () => {
    writeTexts("3.62.1")
    services.bodies["3.62.1"] += "\n<!-- quai:announced-testflight -->"
    await follow()
    expect(services.messages).toHaveLength(1)
    expect(services.bodies["3.62.1"]).toContain("announced-app-store")
    expect(services.bodies["3.64.0"]).toBe(changelog("64"))
  })

  it("brings a version without texts to the testers, and announces nothing", async () => {
    rmSync(join(texts, "3.64.0"), { recursive: true })
    expect(await follow()).toContain("3.64.0 has no texts")
    expect(services.builds["3.64.0"]!.notes).toBeUndefined()
    expect(services.builds["3.64.0"]!.external).toBe("WAITING_FOR_BETA_REVIEW")
    services.builds["3.64.0"]!.external = "IN_BETA_TESTING"
    await follow()
    expect(services.messages).toEqual([])
  })

  it("writes nothing for a release the testers already have", async () => {
    rmSync(join(texts, "3.64.0"), { recursive: true })
    services.builds["3.64.0"] = {
      number: "64",
      processing: "VALID",
      external: "IN_BETA_TESTING",
      groups: ["internal", "public"]
    }
    await follow()
    expect(services.writes).toEqual([])
  })

  it("corrects notes that changed, and leaves the same ones", async () => {
    services.builds["3.64.0"]!.notes = "Old notes"
    await follow()
    expect(services.writes).toContain("PATCH /v1/betaBuildLocalizations/notes-3.64.0")
    services.writes = []
    await follow()
    expect(services.writes).toEqual([])
  })

  it("waits for a build Apple hasn't received or processed", async () => {
    services.builds["3.64.0"]!.processing = "PROCESSING"
    await follow()
    delete services.builds["3.64.0"]
    await follow()
    expect(services.writes).toEqual([])
  })

  it("leaves a release whose build wasn't recorded, and one made from a branch", async () => {
    services.bodies["3.64.0"] = "changelog"
    await follow()
    services.bodies["3.64.0"] = changelog("63")
    await follow()
    expect(services.writes).toEqual([])
  })

  it("waits for the build Apple is already reviewing", async () => {
    services.reviewingAnother = true
    expect(await follow()).toContain("reviewing another build")
    expect(services.writes).not.toContain("POST /v1/betaAppReviewSubmissions")
  })

  it("fails once for a build Apple refused, then only says it", async () => {
    services.builds["3.64.0"]!.external = "BETA_REJECTED"
    await expect(follow()).rejects.toThrow("3.64.0 (64): Apple refused it")
    expect(await follow()).toContain("BETA_REJECTED")
  })

  it("announces at the next run when Discord didn't answer, and keeps its address out of the error", async () => {
    services.builds["3.64.0"]!.external = "IN_BETA_TESTING"
    services.discordStatus = 503
    const failure = await follow().catch((error: Error) => error.message)
    expect(failure).toBe("Discord answered 503: down")
    expect(services.bodies["3.64.0"]).toBe(changelog("64"))
    services.discordStatus = 200
    await follow()
    expect(services.messages).toHaveLength(1)
  })

  it("never posts again a message whose answer was lost", async () => {
    services.builds["3.64.0"]!.external = "IN_BETA_TESTING"
    services.discordLosesTheAnswer = true
    await expect(follow()).rejects.toThrow("fetch failed")
    await follow()
    expect(services.messages).toHaveLength(1)
  })

  describe("when a newer release came out meanwhile", () => {
    beforeEach(() => {
      writeTexts("3.65.0")
      services.bodies = { "3.65.0": changelog("65"), ...services.bodies }
      services.builds["3.65.0"] = {
        number: "65",
        processing: "VALID",
        external: "WAITING_FOR_BETA_REVIEW",
        groups: ["internal", "public"]
      }
    })

    it("still sends the one before to the beta review, then announces it", async () => {
      await follow()
      expect(services.builds["3.64.0"]!.external).toBe("WAITING_FOR_BETA_REVIEW")
      services.builds["3.64.0"]!.external = "IN_BETA_TESTING"
      await follow()
      expect(services.messages.map(({ content }) => content.split("\n")[0])).toEqual(["## 🚢 Quai 3.64.0"])
    })

    it("leaves the one before alone once the testers have the newer", async () => {
      services.builds["3.65.0"]!.external = "IN_BETA_TESTING"
      await follow()
      expect(services.messages.map(({ content }) => content.split("\n")[0])).toEqual(["## 🚢 Quai 3.65.0"])
      expect(services.builds["3.64.0"]!.external).toBe("READY_FOR_BETA_SUBMISSION")
    })
  })

  it("fails again for a new build Apple refuses too", async () => {
    services.builds["3.64.0"]!.external = "BETA_REJECTED"
    await expect(follow()).rejects.toThrow("(64)")
    services.builds["3.64.0"]!.number = "65"
    services.bodies["3.64.0"] += "\n<!-- quai:build-65 -->"
    await expect(follow()).rejects.toThrow("(65)")
  })

  it("leaves a build that expired alone, and follows the one before", async () => {
    services.builds["3.64.0"]!.external = "EXPIRED"
    services.builds["3.62.1"]!.external = "READY_FOR_BETA_SUBMISSION"
    await follow()
    expect(services.writes).toEqual(["POST /v1/betaAppReviewSubmissions"])
    expect(services.builds["3.62.1"]!.external).toBe("WAITING_FOR_BETA_REVIEW")
  })

  it("tells once what Apple refuses to do, and still announces the App Store's version", async () => {
    services.appleRefusesGroups = true
    services.onTheAppStore = ["3.64.0"]
    await expect(follow()).rejects.toThrow("App Store Connect answered 409")
    expect(services.messages).toHaveLength(1)
    expect(await follow()).toContain("App Store Connect answered 409")
  })

  it("writes nothing in a preview", async () => {
    expect(await follow(true)).toContain("Would send 3.64.0 to the beta review")
    services.builds["3.64.0"]!.external = "IN_BETA_TESTING"
    expect(await follow(true)).toContain("Would announce 3.64.0")
    services.builds["3.64.0"]!.external = "BETA_REJECTED"
    await follow(true)
    expect(services.writes).toEqual([])
  })
})
