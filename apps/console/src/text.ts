import { type Language, languageOf } from "@quai/api"
import en from "./texts/en.json"
import frTexts from "./texts/fr.json"

// The console's texts (GLOSSARY: Text): one JSON per language in `texts/`, a text under the same key in each.
// English is the reference: a key another language lacks doesn't compile.
const fr: typeof en = frTexts
const texts: Record<Language, Record<string, string>> = { en, fr }

/** The key of a text: "settings.title". */
export type TextKey = keyof typeof en

/** The key of a text that agrees with a count: "journal.lines" for "journal.lines_one" and "journal.lines_other". */
export type CountKey = { [Key in TextKey]: Key extends `${infer Name}_other` ? Name : never }[TextKey]

/** What fills a text's `{name}` places. */
export type Values = Readonly<Record<string, string | number>>

/** The languages this browser asks for, in order; none where there is no browser (a test). */
const asked = (): string =>
  typeof navigator === "undefined" ? "" : (navigator.languages ?? [navigator.language]).join(",")

// The console follows the browser, as the app follows the iPhone (GLOSSARY: Language): no setting for it. The
// browser sends the same languages with each request (`Accept-Language`), so Quai Home's own texts come in this one.
let shown: Language = languageOf(asked())

/** The language the console is shown in. */
export const language = (): Language => shown

/** Shows the console in a language, whatever the browser asks for: for a test of the French. */
export const showIn = (next: Language): void => {
  shown = next
}

const filled = (text: string, values: Values): string =>
  text.replace(/\{(\w+)\}/g, (place, name: string) => name in values ? String(values[name]) : place)

/** A text of the console's, in the language it is shown in, its `{name}` places filled. */
export const tell = (key: TextKey, values: Values = {}): string => filled(texts[shown][key] ?? key, values)

/**
 * A text that agrees with a count, as the language does (French has 0 in the singular): the text under
 * `key_one`, `key_other`, or another form the language has (`key_few`), `{count}` filled with the count.
 */
export const tellCount = (key: CountKey, count: number, values: Values = {}): string => {
  const form = new Intl.PluralRules(shown).select(count)
  const text = texts[shown][`${key}_${form}`] ?? texts[shown][`${key}_other`] ?? key
  return filled(text, { count, ...values })
}

/** A number as the language writes it: "7.8" in English, "7,8" in French. `digits` after the decimal mark, always. */
export const tellNumber = (value: number, digits: number = 0): string =>
  new Intl.NumberFormat(shown, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false })
    .format(value)

/** A date or a time as the language writes it, in the browser's time zone: "Dec 26, 6:12 PM", "26 déc., 18:12". */
export const tellDate = (at: number | Date, how: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat(shown, how).format(at)

/** The keys every language must have, and each language's own: for the test that they are the same. */
export const keysByLanguage = (): Record<Language, ReadonlyArray<string>> => ({
  en: Object.keys(texts.en).sort(),
  fr: Object.keys(texts.fr).sort()
})
