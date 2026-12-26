import { Schema } from "effect"

/** The languages Quai is in (GLOSSARY: Language). English is the one an app from before reads. */
export const Language = Schema.Literals(["en", "fr"]).annotate({ identifier: "Language" })
export type Language = typeof Language.Type

export const defaultLanguage: Language = "en"

// A text Quai Home wrote is kept in both languages inside one string, between three marks no text holds, until it
// leaves for someone: "\u0001" + English + "\u0002" + French + "\u0003". It stays a string everywhere in between (in
// the journal on disk too), so it can sit inside a longer text or hold another one.
const opens = "\u0001"
const splits = "\u0002"
const closes = "\u0003"
/** `opens` as JSON writes it. */
const openedInJson = "\\u0001"

/**
 * A text of Quai Home's, in every language (GLOSSARY: Text). Whoever sends it to someone picks their language with
 * `inLanguage`: a route's answer, a notification.
 */
export const say = (words: { readonly en: string; readonly fr: string }): string =>
  `${opens}${words.en}${splits}${words.fr}${closes}`

/** A plural of `say`: one form for 1 (and for 0 in French), one for more. */
export const sayCount = (
  count: number,
  words: { readonly en: readonly [one: string, other: string]; readonly fr: readonly [one: string, other: string] }
): string => say({ en: words.en[count === 1 ? 0 : 1], fr: words.fr[count < 2 ? 0 : 1] })

/** A number as each language writes it: "7.8" in English, "7,8" in French. `digits` after the decimal mark, always. */
export const sayNumber = (value: number, digits: number = 0): string => {
  const written = (locale: string) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false })
      .format(value)
  return say({ en: written("en-US"), fr: written("fr-FR") })
}

/**
 * A date or a time as each language writes it: "Sat, Dec 26" in English, "sam. 26 déc." in French. `shown` is
 * what `Intl.DateTimeFormat` takes, its time zone with it: a home's own (`HomeTime`), never the machine's.
 */
export const sayDate = (at: number | Date, shown: Intl.DateTimeFormatOptions & { readonly timeZone: string }): string =>
  say({
    en: new Intl.DateTimeFormat("en-US", shown).format(at),
    fr: new Intl.DateTimeFormat("fr-FR", shown).format(at)
  })

/** Whether a text is at most `length` characters long in every language: what a field's limit is checked with. */
export const fitsIn = (text: string, length: number): boolean =>
  Language.literals.every((language) => inLanguage(text, language).length <= length)

/** Whether Quai Home wrote this text in every language (`say`), rather than a person or a service. */
export const isSaid = (text: string): boolean => text.includes(opens)

/** A text as one language reads it: each `say` in it replaced by its words in that language. One without any is as it was. */
export const inLanguage = (text: string, language: Language): string => {
  if (!text.includes(opens)) return text
  let read = ""
  // For each `say` being read: whether its words in the language asked for are the ones under the cursor.
  const kept: Array<boolean> = []
  for (const character of text) {
    if (character === opens) kept.push(language === "en")
    else if (character === splits && kept.length > 0) kept[kept.length - 1] = language !== "en"
    else if (character === closes) kept.pop()
    else if (kept.every((keeps) => keeps)) read += character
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
