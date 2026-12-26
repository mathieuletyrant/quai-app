import { Language, said } from "./Language.ts"
import en from "./texts/en.json"
import frTexts from "./texts/fr.json"

// Quai Home's and Quai Cloud's texts (GLOSSARY: Text): one JSON per language in `texts/`, a text under the same key
// in each. English is the reference: a key another language lacks doesn't compile.
const fr: typeof en = frTexts
const texts: Readonly<Record<Language, Readonly<Record<string, string>>>> = { en, fr }

/** The key of a text: "radarr.unreachable". */
export type TextKey = keyof typeof en

/** The key of a text that agrees with a count: "gone.files" for "gone.files_one" and "gone.files_other". */
export type CountKey = { [Key in TextKey]: Key extends `${infer Name}_other` ? Name : never }[TextKey]

/** What fills a text's `{name}` places: a name, a number, or another text (said or not). */
export type Values = Readonly<Record<string, string | number>>

const filled = (text: string, values: Values): string =>
  text.replace(/\{(\w+)\}/g, (place, name: string) => name in values ? String(values[name]) : place)

const inEvery = (textOf: (language: Language) => string): string => said({ en: textOf("en"), fr: textOf("fr") })

/**
 * A text of Quai Home's or Quai Cloud's, in every language, its `{name}` places filled. Whoever sends it to someone
 * picks their language with `inLanguage`: a route's answer, a notification.
 */
export const say = (key: TextKey, values: Values = {}): string =>
  inEvery((language) => filled(texts[language]![key] ?? key, values))

/**
 * A text that agrees with a count, as each language does (French has 0 in the singular): the text under `key_one`,
 * `key_other`, or another form a language has (`key_few`), `{count}` filled with the count.
 */
export const sayCount = (key: CountKey, count: number, values: Values = {}): string =>
  inEvery((language) => {
    const form = new Intl.PluralRules(language).select(count)
    const text = texts[language]![`${key}_${form}`] ?? texts[language]![`${key}_other`] ?? key
    return filled(text, { count, ...values })
  })

/** Each language's keys: for the test that they are the same. */
export const keysByLanguage = (): Readonly<Record<Language, ReadonlyArray<string>>> => ({
  en: Object.keys(texts.en).sort(),
  fr: Object.keys(texts.fr).sort()
})
