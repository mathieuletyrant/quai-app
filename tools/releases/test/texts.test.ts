import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { Announcement } from "../src/Announcement.ts"

const texts = join(import.meta.dirname, "../texts")
const versions = existsSync(texts) ? readdirSync(texts) : []

it("the versions' texts fit Discord's and Apple's limits", () => {
  for (const version of versions) {
    expect(version).toMatch(/^\d+\.\d+\.\d+$/)
    const announcement = Announcement.of(version, texts)!
    const message = announcement.discordMessage("the App Store")
    expect(message, version).toMatch(/^## /)
    expect(message.length, `${version}: Discord`).toBeLessThanOrEqual(2000)
    expect(announcement.whatsNew, version).not.toBe("")
    expect(announcement.whatsNew.length, `${version}: What's New`).toBeLessThanOrEqual(4000)
    expect(announcement.promotional, version).not.toBe("")
    expect(announcement.promotional.length, `${version}: promotional text`).toBeLessThanOrEqual(170)
  }
})
