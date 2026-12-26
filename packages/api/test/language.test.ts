import { describe, expect, it } from "vitest"
import {
  fitsIn,
  inLanguage,
  inLanguageDeep,
  isSaid,
  jsonInLanguage,
  keysByLanguage,
  languageOf,
  said,
  say,
  sayCount,
  sayDate,
  sayNumber
} from "../src/index.ts"

const grabbed = say("describe.grabbed")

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
    const line = `Sintel · ${grabbed} · ${said({ en: "today", fr: "aujourd'hui" })}`
    expect(inLanguage(line, "en")).toBe("Sintel · Grabbed · today")
    expect(inLanguage(line, "fr")).toBe("Sintel · Récupéré · aujourd'hui")
  })

  it("can hold another text", () => {
    const line = said({ en: `Radarr: ${grabbed}!`, fr: `Radarr : ${grabbed} !` })
    expect(inLanguage(line, "en")).toBe("Radarr: Grabbed!")
    expect(inLanguage(line, "fr")).toBe("Radarr : Récupéré !")
  })

  it("has its places filled: a name, a number", () => {
    const refused = say("trackerAdapter.answeredStatus", { name: "C411", status: 500 })
    expect(inLanguage(refused, "en")).toBe("C411 answered HTTP 500")
    expect(inLanguage(refused, "fr")).toBe("C411 a répondu HTTP 500")
  })

  it("has a place filled with another text of Quai Home's", () => {
    const line = say("journal.failedText", { text: grabbed, reason: say("journal.goneReason") })
    expect(inLanguage(line, "en")).toBe("Grabbed: failed, it's no longer there")
    expect(inLanguage(line, "fr")).toBe("Récupéré\u00a0: échec, cela n'existe plus")
  })

  it("agrees with its count: French has 0 in the singular", () => {
    const quiet = (count: number) => sayCount("notifier.quietOn", count)
    expect([0, 1, 2].map((count) => inLanguage(quiet(count), "en"))).toEqual([
      "0 iPhones quiet",
      "1 iPhone quiet",
      "2 iPhones quiet"
    ])
    expect([0, 1, 2].map((count) => inLanguage(quiet(count), "fr"))).toEqual([
      "0 iPhone silencieux",
      "1 iPhone silencieux",
      "2 iPhones silencieux"
    ])
  })

  it("said before a language was added reads in English there", () => {
    // What a journal line on the disk holds: the marks around the languages there were then, here English alone.
    const before = "\u0001Grabbed\u0003"
    expect(inLanguage(before, "en")).toBe("Grabbed")
    expect(inLanguage(before, "fr")).toBe("Grabbed")
    expect(inLanguage(`Radarr: ${before}!`, "fr")).toBe("Radarr: Grabbed!")
  })

  it("is under the same key in every language", () => {
    const keys = keysByLanguage()
    expect(keys.en.length).toBeGreaterThan(0)
    for (const language of Object.values(keys)) expect(language).toEqual(keys.en)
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
    const ready = say("catalog.stepReady")
    expect(ready.length).toBeGreaterThan(24)
    expect(fitsIn(ready, 24)).toBe(true)
    expect(fitsIn(said({ en: "Ready", fr: "Vraiment prêt à être regardé" }), 24)).toBe(false)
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
