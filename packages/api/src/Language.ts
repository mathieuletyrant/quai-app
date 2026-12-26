import { Schema } from "effect"

/** The languages Quai is in (GLOSSARY: Language). English is the one an app from before reads. */
export const Language = Schema.Literals(["en", "fr"]).annotate({ identifier: "Language" })
export type Language = typeof Language.Type

export const defaultLanguage: Language = "en"

// A text Quai Home wrote is kept in every language inside one string, between marks no text holds, until it leaves
// for someone: "\u0001" + English + "\u0002" + French + "\u0003", in the order of `Language`. It stays a string
// everywhere in between (in the journal on disk too), so it can sit inside a longer text or hold another one.
const opens = "\u0001"
const splits = "\u0002"
const closes = "\u0003"
/** `opens` as JSON writes it. */
const openedInJson = "\\u0001"

/**
 * Words in every language, as one text. For what a language writes by a rule (a number, a date) and for a test:
 * Quai's own texts are in `texts/` and said by their key (`say`, in `Texts.ts`).
 */
export const said = (words: Readonly<Record<Language, string>>): string =>
  `${opens}${Language.literals.map((language) => words[language]).join(splits)}${closes}`

/** How each language writes its numbers and its dates. */
const locales: Readonly<Record<Language, string>> = { en: "en-US", fr: "fr-FR" }

/** What each language makes of something: a text in every language from one rule. */
export const saidBy = (write: (language: Language, locale: string) => string): string =>
  said({ en: write("en", locales.en), fr: write("fr", locales.fr) })

/** A number as each language writes it: "7.8" in English, "7,8" in French. `digits` after the decimal mark, always. */
export const sayNumber = (value: number, digits: number = 0): string =>
  saidBy((_, locale) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false })
      .format(value)
  )

/**
 * A date or a time as each language writes it: "Sat, Dec 26" in English, "sam. 26 déc." in French. `shown` is
 * what `Intl.DateTimeFormat` takes, its time zone with it: a home's own (`HomeTime`), never the machine's.
 */
export const sayDate = (at: number | Date, shown: Intl.DateTimeFormatOptions & { readonly timeZone: string }): string =>
  saidBy((_, locale) => new Intl.DateTimeFormat(locale, shown).format(at))

/** Whether a text is at most `length` characters long in every language: what a field's limit is checked with. */
export const fitsIn = (text: string, length: number): boolean =>
  Language.literals.every((language) => inLanguage(text, language).length <= length)

/** Whether Quai Home wrote this text in every language (`say`), rather than a person or a service. */
export const isSaid = (text: string): boolean => text.includes(opens)

/**
 * A text as one language reads it: each said text in it replaced by its words in that language. One without any is
 * as it was. A text said before a language was added (a journal line on the disk) reads in English there.
 */
export const inLanguage = (text: string, language: Language): string => {
  if (!text.includes(opens)) return text
  const wanted = Language.literals.indexOf(language)
  let at = 0
  // Reads one said text, the cursor just after its opening mark: its words in each language, then the ones wanted.
  const readSaid = (): string => {
    const words = [""]
    while (at < text.length) {
      const character = text[at]!
      at += 1
      if (character === closes) break
      if (character === splits) words.push("")
      else words[words.length - 1] += character === opens ? readSaid() : character
    }
    return words[wanted] ?? words[0]!
  }
  let read = ""
  while (at < text.length) {
    const character = text[at]!
    at += 1
    if (character === opens) read += readSaid()
    else if (character !== closes) read += character
  }
  return read
}

/** Anything about to leave (a route's answer, a push's body) with every text in it in one language. */
export const inLanguageDeep = <Value>(value: Value, language: Language): Value => {
  if (typeof value === "string") return inLanguage(value, language) as Value
  if (Array.isArray(value)) return value.map((item) => inLanguageDeep(item, language)) as Value
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, inLanguageDeep(item, language)])
    ) as Value
  }
  return value
}

/** A JSON body with every text in it in one language. One that holds no `say` is passed on as it is, unread. */
export const jsonInLanguage = (json: string, language: Language): string =>
  json.includes(openedInJson) ? JSON.stringify(inLanguageDeep(JSON.parse(json), language)) : json

/**
 * The language a request asks for: the first of its `Accept-Language` Quai is in ("fr-FR,fr;q=0.9,en;q=0.8" is
 * French). None of them, or no header (an app from before): English.
 */
export const languageOf = (acceptLanguage: string | undefined): Language => {
  for (const asked of (acceptLanguage ?? "").split(",")) {
    const code = asked.trim().split(";")[0]!.split("-")[0]!.toLowerCase()
    const language = Language.literals.find((known) => known === code)
    if (language !== undefined) return language
  }
  return defaultLanguage
}
