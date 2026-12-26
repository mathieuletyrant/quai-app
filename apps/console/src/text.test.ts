import { afterEach, describe, expect, it } from "vitest"
import { language, showIn, tell, tellCount, tellDate, tellNumber } from "./text.ts"

afterEach(() => showIn("en"))

describe("the console's texts", () => {
  it("read in English where no browser asks for French: a test, a browser in another language", () => {
    expect(language()).toBe("en")
    expect(tell({ en: "Settings", fr: "Réglages" })).toBe("Settings")
  })

  it("read in French once shown in French", () => {
    showIn("fr")
    expect(tell({ en: "Settings", fr: "Réglages" })).toBe("Réglages")
  })

  it("agree with their count: French has 0 in the singular", () => {
    const iphones = (count: number) =>
      tellCount(count, { en: [`${count} iPhone`, `${count} iPhones`], fr: [`${count} iPhone`, `${count} iPhones`] })
    const lines = (count: number) =>
      tellCount(count, { en: [`${count} line`, `${count} lines`], fr: [`${count} ligne`, `${count} lignes`] })
    expect([0, 1, 2].map(lines)).toEqual(["0 lines", "1 line", "2 lines"])
    expect(iphones(2)).toBe("2 iPhones")
    showIn("fr")
    expect([0, 1, 2].map(lines)).toEqual(["0 ligne", "1 ligne", "2 lignes"])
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
