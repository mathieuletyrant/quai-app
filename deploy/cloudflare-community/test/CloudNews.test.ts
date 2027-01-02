import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CloudNews, homeForgottenAfterMs, homeIdHash, type NewsMemory } from "../src/CloudNews.ts"
import { StatusReader } from "../src/CloudStatus.ts"
import { DiscordChannel } from "../src/DiscordChannel.ts"

const statusUrl = "https://cloud.test/status"
const webhook = "https://discord.com/api/webhooks/1/secret"
const start = Date.UTC(2027, 0, 2, 12)
const halfHour = 30 * 60_000

/** The hosted Cloud and Discord, as the Worker sees them: each answers from this state. */
class FakeServices {
  homes: Array<{ homeId: string; homeVersion: string; channels: number }> = []
  uptimeSeconds = 86_400
  /** What the Cloud answers to the next tries, before 200. */
  cloudFailures: Array<number | "unreachable"> = []
  discordStatus = 200
  discordLosesTheAnswer = false
  /** Every message in the channel, by its id. */
  messages = new Map<string, string>()
  #lastId = 0

  link(...names: ReadonlyArray<string>) {
    this.homes.push(...names.map((homeId) => ({ homeId, homeVersion: "3.64.0", channels: 1 })))
  }

  readonly fetch = async (address: string, init: RequestInit): Promise<Response> =>
    address === statusUrl ? this.#cloud(init) : this.#discord(address, init)

  #cloud(init: RequestInit): Response {
    expect(init.headers).toEqual({ authorization: "Bearer token" })
    const failure = this.cloudFailures.shift()
    if (failure === "unreachable") throw new TypeError("fetch failed")
    if (failure !== undefined) return new Response("no", { status: failure })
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
  let waits: number

  const tell = (at = start, minimumHomes = 3) =>
    new CloudNews({
      statusReader: new StatusReader({ url: statusUrl, token: "token", wait: async () => void waits++ }),
      channel: new DiscordChannel(webhook),
      store: { read: async () => memory, write: async (changed) => void (memory = changed) },
      minimumHomes
    }).tell(at)
  const channel = () => [...services.messages.values()]
  const down = () => services.cloudFailures.push(503, "unreachable", 502, 429, 503, 503)

  beforeEach(() => {
    services = new FakeServices()
    memory = {}
    waits = 0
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
        "🟢 Online · version 3.64.0",
        "🏠 **3** homes linked",
        "📲 **3** Live Activities running",
        "✨ **67%** of homes on the latest version",
        `-# Updated <t:${start / 1000}:R>`
      ].join("\n")
    ])
  })

  it("updates the same message, and posts nothing when nothing is new", async () => {
    services.link("a", "b", "c")
    await tell()
    await tell(start + halfHour)
    expect(channel()).toHaveLength(1)
    expect(channel()[0]).toContain(`<t:${(start + halfHour) / 1000}:R>`)
  })

  it("shows only how many homes there are when they are few", async () => {
    services.link("a")
    await tell()
    expect(channel()[0]).toContain("**1** home linked")
    expect(channel()[0]).not.toMatch(/Live Activit|%/)
  })

  it("shows no home linked as zero", async () => {
    await tell(start, 0)
    expect(channel()[0]).toContain("**0** homes linked")
    expect(channel()[0]).toContain("**0%**")
  })

  it("tells of a new home with the total, once", async () => {
    services.link("a", "b")
    await tell()
    services.link("c")
    await tell()
    await tell()
    expect(channel().slice(1)).toEqual(["🏠 **A new home just joined Quai Cloud!** We're now 3 homes."])
  })

  it("tells of several new homes in one post", async () => {
    services.link("a")
    await tell()
    services.link("b", "c")
    await tell()
    expect(channel().slice(1)).toEqual(["🏠 **2 new homes just joined Quai Cloud!** We're now 3 homes."])
  })

  it("tells of the very first home", async () => {
    await tell()
    services.link("a")
    await tell()
    expect(channel()[1]).toBe("🏠 **A new home just joined Quai Cloud!** We're now 1 home.")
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

  it("waits for the homes to link again after the Cloud started", async () => {
    services.link("a")
    services.uptimeSeconds = 60
    await tell()
    expect(memory.homesSeen).toBeUndefined()
    expect(channel()[0]).toContain("🟢 Online")
    expect(channel()[0]).not.toContain("linked")
  })

  it("takes a restart for no outage", async () => {
    services.cloudFailures.push(503, "unreachable", 429, 503, 503)
    await tell()
    expect(waits).toBe(5)
    expect(channel()).toHaveLength(1)
    expect(channel()[0]).toContain("🟢 Online")
  })

  it("tells of an outage once, then of its end", async () => {
    await tell()
    down()
    await tell(start + halfHour)
    down()
    await tell(start + 2 * halfHour)
    const downSince = `<t:${(start + halfHour) / 1000}:f>`
    expect(channel()).toHaveLength(2)
    expect(channel()[0]).toContain(`🔴 Down since ${downSince}`)
    expect(channel()[1]).toContain("Quai Cloud is down")

    await tell(start + 3 * halfHour)
    expect(channel()[2]).toBe(`🟢 **Quai Cloud is back.** It was down since ${downSince}.`)
    expect(channel()[0]).toContain(`Last outage <t:${(start + 3 * halfHour) / 1000}:R>`)
    await tell(start + 4 * halfHour)
    expect(channel()).toHaveLength(3)
  })

  it.each([401, 403, 404])("doesn't call a refused status an outage (%i)", async (refusal) => {
    services.cloudFailures.push(refusal)
    await expect(tell()).rejects.toThrow(`Quai Cloud refused its status: ${refusal}`)
    expect(channel()).toEqual([])
  })

  it("posts its message again when it was deleted", async () => {
    await tell()
    services.messages.clear()
    await tell()
    await tell()
    expect(channel()).toHaveLength(1)
  })

  it("tells later what Discord refused, without naming the webhook", async () => {
    await tell()
    services.link("a", "b")
    services.discordStatus = 500
    await expect(tell()).rejects.toThrow(/^Discord answered 500: no$/)
    services.discordStatus = 200
    await tell()
    expect(channel()[1]).toContain("2 new homes")
  })

  it("posts once when Discord's answer is lost", async () => {
    await tell()
    services.link("a", "b")
    services.discordLosesTheAnswer = true
    await expect(tell()).rejects.toThrow("fetch failed")
    services.discordLosesTheAnswer = false
    await tell()
    expect(channel()).toHaveLength(2)
  })
})
