import { afterEach, describe, expect, it } from "vitest"
import { showIn } from "../text.ts"
import { cloudStateOf, homeStateOf, needsSettings, versionLabel } from "./shell.ts"

const hosted = { configured: true, linked: true, url: "https://cloud.quai.stream", version: "2.5.0" }
afterEach(() => showIn("en"))

const own = { configured: true, linked: true, url: "http://cloud.lan:8787", version: "2.5.0" }

describe("the Settings page", () => {
  it("shows the Cloud's settings for a Cloud of one's own, or none set yet; Quai's hosted Cloud has nothing to set", () => {
    expect(needsSettings(own)).toBe(true)
    expect(needsSettings({ configured: false, linked: false })).toBe(true)
    expect(needsSettings(hosted)).toBe(false)
    expect(needsSettings({ ...hosted, url: "https://cloud.quai.stream/" })).toBe(false)
    // Not known yet: shown, so the page doesn't jump once Quai Home answers.
    expect(needsSettings(null)).toBe(true)
  })
})

describe("Quai Cloud in the sidebar", () => {
  it("says its version while linked, as Quai Home's", () => {
    expect(cloudStateOf("online", hosted)).toEqual({ tone: "ok", text: "v2.5.0" })
    expect(cloudStateOf("online", { ...hosted, version: "dev" })).toEqual({ tone: "ok", text: "dev" })
  })

  it("says Connected for a Cloud too old to say its version", () => {
    const { version: _, ...older } = hosted
    expect(cloudStateOf("online", older)).toEqual({ tone: "ok", text: "Connected" })
    expect(cloudStateOf("online", null)).toEqual({ tone: "ok", text: "Connected" })
  })

  it("says the link's state otherwise, and Not set before there is a Cloud", () => {
    expect(cloudStateOf("offline", hosted)).toEqual({ tone: "danger", text: "Not connected" })
    expect(cloudStateOf("checking", hosted)).toEqual({ tone: "neutral", text: "Checking…" })
    expect(cloudStateOf("online", { configured: false, linked: false })).toEqual({ tone: "warn", text: "Not set" })
  })

  it("says the link's state in French, the version as it is", () => {
    showIn("fr")
    const { version: _, ...older } = hosted
    expect(cloudStateOf("online", older).text).toBe("Connecté")
    expect(cloudStateOf("offline", hosted).text).toBe("Non connecté")
    expect(cloudStateOf("checking", hosted).text).toBe("Vérification…")
    expect(cloudStateOf("online", { configured: false, linked: false }).text).toBe("Non défini")
    expect(cloudStateOf("online", hosted).text).toBe("v2.5.0")
  })

  it("writes a release's version with a v, anything else as is", () => {
    expect(versionLabel("2.5.0")).toBe("v2.5.0")
    expect(versionLabel("dev")).toBe("dev")
  })
})

describe("Quai Home in the sidebar", () => {
  const overview = { homeId: "a".repeat(32), version: "3.15.2", protocol: 15, cloud: hosted }

  it("says its version, and the newer one when one is out", () => {
    expect(homeStateOf(overview)).toEqual({ tone: "ok", text: "v3.15.2" })
    expect(homeStateOf({ ...overview, update: { version: "3.16.0" } })).toEqual({
      tone: "warn",
      text: "v3.15.2 → v3.16.0"
    })
  })
})
