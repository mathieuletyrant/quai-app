import { type Language, languageOf } from "@quai/api"

/** The languages this browser asks for, in order; none where there is no browser (a test). */
const asked = (): string =>
  typeof navigator === "undefined" ? "" : (navigator.languages ?? [navigator.language]).join(",")

// The console follows the browser, as the app follows the iPhone (GLOSSARY: Language): no setting for it. The
// browser sends the same languages with each request (`Accept-Language`), so Quai Home's own texts come in this one.
let shown: Language = languageOf(asked())

/** The language the console is shown in: English or French. */
export const language = (): Language => shown

/** Shows the console in a language, whatever the browser asks for: for a test of the French. */
export const showIn = (next: Language): void => {
  shown = next
}

/** A text of the console's (GLOSSARY: Text), in the language it is shown in. */
export const tell = (words: { readonly en: string; readonly fr: string }): string => words[shown]

/** A plural of `tell`: one form for 1 (and for 0 in French), one for more. */
export const tellCount = (
  count: number,
  words: { readonly en: readonly [one: string, other: string]; readonly fr: readonly [one: string, other: string] }
): string => shown === "fr" ? words.fr[count < 2 ? 0 : 1] : words.en[count === 1 ? 0 : 1]

/** A number as the language writes it: "7.8" in English, "7,8" in French. `digits` after the decimal mark, always. */
export const tellNumber = (value: number, digits: number = 0): string =>
  new Intl.NumberFormat(shown, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false })
    .format(value)

/** A date or a time as the language writes it, in the browser's time zone: "Dec 26, 6:12 PM", "26 déc., 18:12". */
export const tellDate = (at: number | Date, how: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat(shown, how).format(at)
