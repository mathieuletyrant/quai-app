import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CloudNews, homeForgottenAfterMs, homeIdHash, type NewsMemory } from "../src/CloudNews.ts"
import { readCloudStatus } from "../src/CloudStatus.ts"
import { DiscordChannel } from "../src/DiscordChannel.ts"

const statusUrl = "https://cloud.test/status"
const webhook = "https://discord.com/api/webhooks/1/secret"
const start = Date.UTC(2027, 0, 2, 12)
const halfHour = 30 * 60_000

/** The hosted Cloud and Discord, as the Worker sees them: each answers from this state. */
class FakeServices {
  homes: Array<{ homeId: string; homeVersion: string }> = []
  uptimeSeconds = 86_400
  cloudStatus = 200
  discordStatus = 200
  discordLosesTheAnswer = false
  /** Every message in the channel, by its id. */
  messages = new Map<string, string>()
  #lastId = 0

  link(...homeIds: ReadonlyArray<string>) {
    this.homes.push(...homeIds.map((homeId) => ({ homeId, homeVersion: "3.64.0" })))
  }

  readonly fetch = async (address: string, init: RequestInit): Promise<Response> =>
    address === statusUrl ? this.#cloud(init) : this.#discord(address, init)

  #cloud(init: RequestInit): Response {
    expect(init.headers).toEqual({ authorization: "Bearer token" })
    if (this.cloudStatus !== 200) return new Response("no", { status: this.cloudStatus })
    return Response.json({ version: "3.64.0", uptimeSeconds: this.uptimeSeconds, linked: this.homes, refused: [] })
  }

  #discord(address: string, init: RequestInit): Response {
    expect(address.startsWith(webhook)).toBe(true)
    if (this.discordStatus !== 200) return new Response("no", { status: this.discordStatus })
    const sent = JSON.parse(String(init.body))
    expect(sent.allowed_mentions).toEqual({ parse: [] })
    const edited = address.split("/messages/")[1]
    if (edited !== undefined && !this.messages.has(edited)) return new Response("Unknown Message", { status: 404 })
    const id = edited ?? String(++this.#lastId)
    this.messages.set(id, sent.content)
    if (edited === undefined && this.discordLosesTheAnswer) throw new TypeError("fetch failed")
    return Response.json({ id })
  }
}

describe("the Quai Cloud channel", () => {
  let services: FakeServices
  let memory: NewsMemory

  const tell = async (now = start) => {
    const store = { read: async () => memory, write: async (changed: NewsMemory) => void (memory = changed) }
    await new CloudNews(new DiscordChannel(webhook), store).tell(await readCloudStatus(statusUrl, "token"), now)
  }
  const channel = () => [...services.messages.values()]
  const newHome = (homes: string) => `🏠 **A new home just joined Quai Cloud!** We're now ${homes}.`

  beforeEach(() => {
    services = new FakeServices()
    memory = {}
    vi.stubGlobal("fetch", services.fetch)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("starts with one message, and no post for the homes already there", async () => {
    services.link("a", "b", "c")
    services.homes[0]!.homeVersion = "3.60.0"
    await tell()
    expect(channel()).toEqual([
      [
        "## ☁️ Quai Cloud",
        "🚢 Version **3.64.0**",
        "🏠 **3 homes** linked",
        "✨ **67%** on the latest version",
        `-# Updated <t:${start / 1000}:R>`
      ].join("\n")
    ])
  })

  it("updates the same message, and posts nothing when nothing is new", async () => {
    services.link("a")
    await tell()
    await tell(start + halfHour)
    expect(channel()).toHaveLength(1)
    expect(channel()[0]).toContain("**1 home** linked")
    expect(channel()[0]).toContain(`<t:${(start + halfHour) / 1000}:R>`)
  })

  it("gives no share of homes up to date when none is linked", async () => {
    await tell()
    expect(channel()[0]).toContain("**0 homes** linked")
    expect(channel()[0]).not.toContain("%")
  })

  it("posts each new home with the total, once", async () => {
    await tell()
    services.link("a")
    await tell()
    services.link("b", "c")
    await tell()
    await tell()
    expect(channel().slice(1)).toEqual([newHome("1 home"), newHome("2 homes"), newHome("3 homes")])
  })

  it("doesn't take a home that links again for a new one, until it is forgotten", async () => {
    services.link("a", "b")
    await tell()
    const [away] = services.homes.splice(0, 1)
    await tell(start + homeForgottenAfterMs - 1)
    services.homes.push(away!)
    await tell(start + homeForgottenAfterMs - 1)
    expect(channel()).toHaveLength(1)
    services.homes = services.homes.filter((home) => home !== away)
    await tell(start + 3 * homeForgottenAfterMs)
    expect(Object.keys(memory.homesSeen!)).toEqual([await homeIdHash("b")])
  })

  it("keeps and posts no home's id", async () => {
    const homeId = "0123456789abcdef0123456789abcdef"
    await tell()
    services.link(homeId)
    await tell()
    expect(JSON.stringify(memory)).not.toContain(homeId)
    expect(channel().join()).not.toContain(homeId)
  })

  it("leaves the channel as it is while the homes link again after a restart", async () => {
    services.link("a")
    await tell()
    const before = channel()
    services.homes = []
    services.uptimeSeconds = 60
    await tell(start + halfHour)
    expect(channel()).toEqual(before)
  })

  it.each([401, 503])("leaves the channel as it is when the Cloud gives no status (%i)", async (refusal) => {
    await tell()
    const before = channel()
    services.cloudStatus = refusal
    await expect(tell(start + halfHour)).rejects.toThrow(`Quai Cloud didn't give its status: ${refusal}`)
    expect(channel()).toEqual(before)
  })

  it("posts its message again when it was deleted", async () => {
    await tell()
    services.messages.clear()
    await tell()
    await tell()
    expect(channel()).toHaveLength(1)
  })

  it("posts later what Discord refused, without naming the webhook", async () => {
    await tell()
    services.link("a", "b")
    services.discordStatus = 500
    await expect(tell()).rejects.toThrow(/^Discord answered 500: no$/)
    services.discordStatus = 200
    await tell()
    expect(channel().slice(1)).toEqual([newHome("1 home"), newHome("2 homes")])
  })

  it("posts a home once when Discord's answer is lost", async () => {
    await tell()
    services.link("a")
    services.discordLosesTheAnswer = true
    await expect(tell()).rejects.toThrow("fetch failed")
    services.discordLosesTheAnswer = false
    await tell()
    expect(channel().slice(1)).toEqual([newHome("1 home")])
  })
})
