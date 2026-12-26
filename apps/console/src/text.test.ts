import { afterEach, describe, expect, it } from "vitest"
import { keysByLanguage, language, showIn, tell, tellCount, tellDate, tellNumber } from "./text.ts"

afterEach(() => showIn("en"))

describe("the console's texts", () => {
  it("read in English where no browser asks for French: a test, a browser in another language", () => {
    expect(language()).toBe("en")
    expect(tell("nav.settings")).toBe("Settings")
  })

  it("read in French once shown in French", () => {
    showIn("fr")
    expect(tell("nav.settings")).toBe("Réglages")
  })

  it("agree with their count: French has 0 in the singular", () => {
    const paired = (count: number) => tellCount("pairing.paired", count)
    const allowing = (count: number) => tellCount("pairing.allowing", count)
    expect([0, 1, 2].map(paired)).toEqual(["0 paired", "1 paired", "2 paired"])
    showIn("fr")
    expect([0, 1, 2].map(paired)).toEqual(["0 associé", "1 associé", "2 associés"])
    expect([0, 1, 2].map(allowing)).toEqual([
      "0 autorise les Activités en direct",
      "1 autorise les Activités en direct",
      "2 autorisent les Activités en direct"
    ])
  })

  it("fill their places, and leave one that got no value as it is written", () => {
    expect(tell("iphones.remove", { name: "Léa's iPhone" })).toBe("Remove Léa's iPhone")
    expect(tell("iphones.remove")).toBe("Remove {name}")
    showIn("fr")
    expect(tell("iphones.remove", { name: "iPhone de Léa" })).toBe("Retirer iPhone de Léa")
    expect(tell("shell.cloud.dot", { state: "v2.5.0" })).toBe("Quai Cloud\u00a0: v2.5.0")
  })

  it("have the same keys in every language", () => {
    const keys = keysByLanguage()
    expect(keys.en.length).toBeGreaterThan(0)
    for (const own of Object.values(keys)) expect(own).toEqual(keys.en)
  })

  it("write a number and a date as the language does", () => {
    const at = new Date(2026, 11, 26, 18, 12)
    expect(tellNumber(1.5, 2)).toBe("1.50")
    expect(tellDate(at, { day: "numeric", month: "short" })).toBe("Dec 26")
    showIn("fr")
    expect(tellNumber(1.5, 2)).toBe("1,50")
    expect(tellDate(at, { day: "numeric", month: "short" })).toBe("26 déc.")
    expect(tellDate(at, { hour: "2-digit", minute: "2-digit" })).toBe("18:12")
  })
})
