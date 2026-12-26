import { describe, expect, it } from "vitest"
import { piecesOf } from "./told.tsx"

describe("the pieces of a text", () => {
  it("is one piece of words when the text holds nothing else", () => {
    expect(piecesOf("Shown once Quai Home has started.")).toEqual([
      { kind: "words", words: "Shown once Quai Home has started." }
    ])
  })

  it("is no piece for an empty text", () => {
    expect(piecesOf("")).toEqual([])
  })

  it("cuts a <code> out of the words around it", () => {
    expect(piecesOf("Quai Home's <code>QUAI_HOME_PASSWORD</code>.")).toEqual([
      { kind: "words", words: "Quai Home's " },
      { kind: "code", words: "QUAI_HOME_PASSWORD" },
      { kind: "words", words: "." }
    ])
  })

  it("cuts each <code> of a text that holds several, one right at its start", () => {
    expect(piecesOf("<code>QUAI_APNS_KEY_FILE</code> (or <code>QUAI_APNS_KEY</code>)")).toEqual([
      { kind: "code", words: "QUAI_APNS_KEY_FILE" },
      { kind: "words", words: " (or " },
      { kind: "code", words: "QUAI_APNS_KEY" },
      { kind: "words", words: ")" }
    ])
  })

  it("cuts a <b> out", () => {
    expect(piecesOf("Tap <b>Open in Quai</b> on the iPhone")).toEqual([
      { kind: "words", words: "Tap " },
      { kind: "b", words: "Open in Quai" },
      { kind: "words", words: " on the iPhone" }
    ])
  })

  it("cuts a {place} out, for the element that fills it", () => {
    expect(piecesOf("Il contient aussi les en-têtes d'accès pour votre proxy\u00a0: {headers}.")).toEqual([
      { kind: "words", words: "Il contient aussi les en-têtes d'accès pour votre proxy\u00a0: " },
      { kind: "place", name: "headers" },
      { kind: "words", words: "." }
    ])
  })

  it("leaves braces that name no place as words", () => {
    expect(piecesOf("a { b } c")).toEqual([{ kind: "words", words: "a { b } c" }])
  })
})
