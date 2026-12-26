import { expect } from "vitest"
import { inLanguage, isSaid } from "../src/index.ts"

// Quai Home writes its texts in every language until they leave for someone (`say`, GLOSSARY: Text). A test that
// reads one before it left expects its English: `toEqual("Grabbed")` holds for the text said "Grabbed" in English.
// `toBe`, `toContain` and `toMatch` compare the string as it is: read it first, `inLanguage(text, "en")`.
// A test of the French reads it too: `inLanguage(text, "fr")`.
expect.addEqualityTesters([
  (received: unknown, expected: unknown) => {
    if (typeof received !== "string" || typeof expected !== "string") return undefined
    if (isSaid(received) === isSaid(expected)) return undefined
    return inLanguage(received, "en") === inLanguage(expected, "en")
  }
])
