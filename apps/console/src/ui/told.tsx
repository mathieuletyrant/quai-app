import { Fragment, type ReactNode } from "react"
import { tell, type TextKey, type Values } from "../text.ts"
import { Code } from "./layout.tsx"

/** A piece of a text: plain words, words in a tag (`<code>QUAI_CLOUD_URL</code>`), or a `{place}` for an element. */
export type Piece =
  | { readonly kind: "words"; readonly words: string }
  | { readonly kind: "code" | "b"; readonly words: string }
  | { readonly kind: "place"; readonly name: string }

/** A text cut into its pieces: the sentence stays whole in the JSON, its marks are put back here. */
export const piecesOf = (text: string): ReadonlyArray<Piece> =>
  text.split(/(<code>.*?<\/code>|<b>.*?<\/b>|\{\w+\})/).filter((part) => part !== "").map((part): Piece => {
    const tagged = /^<(code|b)>(.*)<\/\1>$/.exec(part)
    if (tagged !== null) return { kind: tagged[1] === "code" ? "code" : "b", words: tagged[2] ?? "" }
    const place = /^\{(\w+)\}$/.exec(part)
    return place === null ? { kind: "words", words: part } : { kind: "place", name: place[1] ?? "" }
  })

/**
 * A text of the console's that holds more than words: `<code>…</code>` and `<b>…</b>` written in the text itself,
 * and `{name}` places filled with an element (`parts`, a link) or a value (`values`).
 */
export function Told({ text, values = {}, parts = {} }: {
  text: TextKey
  values?: Values
  parts?: Readonly<Record<string, ReactNode>>
}) {
  return (
    <>
      {piecesOf(tell(text, values)).map((piece, index) => (
        // The pieces of one text never move: their place is their key.
        <Fragment key={index}>
          {piece.kind === "words" && piece.words}
          {piece.kind === "code" && <Code>{piece.words}</Code>}
          {piece.kind === "b" && <b>{piece.words}</b>}
          {piece.kind === "place" && (parts[piece.name] ?? `{${piece.name}}`)}
        </Fragment>
      ))}
    </>
  )
}
