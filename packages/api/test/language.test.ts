import { describe, expect, it } from "vitest"
import {
  fitsIn,
  inLanguage,
  inLanguageDeep,
  isSaid,
  jsonInLanguage,
  languageOf,
  say,
  sayCount,
  sayDate,
  sayNumber
} from "../src/index.ts"

const grabbed = say({ en: "Grabbed", fr: "Récupéré" })

describe("a text of Quai Home's", () => {
  it("reads in the language of who it leaves for", () => {
    expect(inLanguage(grabbed, "en")).toBe("Grabbed")
    expect(inLanguage(grabbed, "fr")).toBe("Récupéré")
  })

  it("is left as it was when Quai Home didn't write it: a title, a service's own words", () => {
    expect(inLanguage("Sintel", "fr")).toBe("Sintel")
    expect(inLanguage("", "fr")).toBe("")
  })

  it("can sit inside a longer text, more than once", () => {
    const line = `Sintel · ${grabbed} · ${say({ en: "today", fr: "aujourd'hui" })}`
    expect(inLanguage(line, "en")).toBe("Sintel · Grabbed · today")
    expect(inLanguage(line, "fr")).toBe("Sintel · Récupéré · aujourd'hui")
  })

  it("can hold another text", () => {
    const line = say({ en: `Radarr: ${grabbed}!`, fr: `Radarr : ${grabbed} !` })
    expect(inLanguage(line, "en")).toBe("Radarr: Grabbed!")
    expect(inLanguage(line, "fr")).toBe("Radarr : Récupéré !")
  })

  it("agrees with its count: French has 0 in the singular", () => {
    const episodes = (count: number) =>
      sayCount(count, { en: [`${count} episode`, `${count} episodes`], fr: [`${count} épisode`, `${count} épisodes`] })
    expect([0, 1, 2].map((count) => inLanguage(episodes(count), "en"))).toEqual([
      "0 episodes",
      "1 episode",
      "2 episodes"
    ])
    expect([0, 1, 2].map((count) => inLanguage(episodes(count), "fr"))).toEqual([
      "0 épisode",
      "1 épisode",
      "2 épisodes"
    ])
  })
})

describe("a number and a date", () => {
  it("a number takes each language's decimal mark, and no thousands mark", () => {
    expect(inLanguage(sayNumber(7.84, 1), "en")).toBe("7.8")
    expect(inLanguage(sayNumber(7.84, 1), "fr")).toBe("7,8")
    expect(inLanguage(sayNumber(1500), "fr")).toBe("1500")
    expect(inLanguage(sayNumber(2, 2), "fr")).toBe("2,00")
  })

  it("a date is written as each language does, in the home's time zone", () => {
    // 23:30 UTC on December 26: already the 27th in Paris.
    const at = Date.UTC(2026, 11, 26, 23, 30)
    const day = sayDate(at, { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short" })
    expect(inLanguage(day, "en")).toBe("Sun, Dec 27")
    expect(inLanguage(day, "fr")).toBe("dim. 27 déc.")
    const time = sayDate(at, { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })
    expect(inLanguage(time, "en")).toBe("12:30 AM")
    expect(inLanguage(time, "fr")).toBe("00:30")
  })
})

describe("a field's limit", () => {
  it("is checked on each language's reading, not on the two together", () => {
    const ready = say({ en: "Ready to watch", fr: "Prêt à regarder" })
    expect(ready.length).toBeGreaterThan(24)
    expect(fitsIn(ready, 24)).toBe(true)
    expect(fitsIn(say({ en: "Ready", fr: "Vraiment prêt à être regardé" }), 24)).toBe(false)
    expect(fitsIn("Downloading", 24)).toBe(true)
    expect(fitsIn("x".repeat(25), 24)).toBe(false)
  })

  it("a text of Quai Home's is told from a person's", () => {
    expect(isSaid(grabbed)).toBe(true)
    expect(isSaid("Sintel")).toBe(false)
  })
})

describe("what leaves Quai Home", () => {
  it("has every text in one language, wherever it is", () => {
    const answer = { items: [{ headline: grabbed, count: 2, at: null, on: true }], note: grabbed }
    expect(inLanguageDeep(answer, "fr")).toEqual({
      items: [{ headline: "Récupéré", count: 2, at: null, on: true }],
      note: "Récupéré"
    })
  })

  it("is the same JSON once read, and untouched when it holds no text of Quai Home's", () => {
    expect(JSON.parse(jsonInLanguage(JSON.stringify({ headline: grabbed }), "fr"))).toEqual({ headline: "Récupéré" })
    const plain = "{ \"title\":\"Sintel\" }"
    expect(jsonInLanguage(plain, "fr")).toBe(plain)
    expect(jsonInLanguage("", "fr")).toBe("")
  })
})

describe("the language a request asks for", () => {
  it("is the first one Quai is in", () => {
    expect(languageOf("fr-FR,fr;q=0.9,en;q=0.8")).toBe("fr")
    expect(languageOf("en-GB,fr;q=0.9")).toBe("en")
    expect(languageOf("es-ES, fr-CA;q=0.9")).toBe("fr")
    expect(languageOf("FR")).toBe("fr")
  })

  it("is English when it names none of Quai's, or nothing: an app from before", () => {
    expect(languageOf("es-ES,de;q=0.9")).toBe("en")
    expect(languageOf("")).toBe("en")
    expect(languageOf(undefined)).toBe("en")
  })
})
