import { Option } from "effect"

/**
 * XML-RPC, as rTorrent speaks it: the little of it Quai needs. A call's parameters are strings, or
 * lists and structs of them; an answer's values are strings, integers (`i4`, `i8`, `int`), booleans,
 * lists and structs. Nothing else is read.
 */

const escaped: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" }
const escape = (text: string) => text.replace(/[&<>]/g, (char) => escaped[char]!)
const unescape = (text: string) =>
  text.replace(/&(lt|gt|quot|apos|amp|#(\d+));/g, (_, name: string, code?: string) =>
    code !== undefined
      ? String.fromCodePoint(Number(code))
      : ({ lt: "<", gt: ">", quot: "\"", apos: "'", amp: "&" })[name]!)

/** A parameter of a call. */
export type XmlRpcParam = string | ReadonlyArray<XmlRpcParam> | { readonly [name: string]: XmlRpcParam }

const valueXml = (value: XmlRpcParam): string => {
  if (typeof value === "string") return `<value><string>${escape(value)}</string></value>`
  if (Array.isArray(value)) return `<value><array><data>${value.map(valueXml).join("")}</data></array></value>`
  const members = Object.entries(value as { readonly [name: string]: XmlRpcParam }).map(([name, member]) =>
    `<member><name>${escape(name)}</name>${valueXml(member)}</member>`
  )
  return `<value><struct>${members.join("")}</struct></value>`
}

/** A call's body: `method` with its parameters. */
export const xmlRpcCall = (method: string, params: ReadonlyArray<XmlRpcParam>): string =>
  `<?xml version="1.0"?><methodCall><methodName>${escape(method)}</methodName><params>${
    params.map((param) => `<param>${valueXml(param)}</param>`).join("")
  }</params></methodCall>`

/** Several calls in one (`system.multicall`): each answered a one-value list, or a fault struct. */
export const xmlRpcMulticall = (
  calls: ReadonlyArray<{ readonly method: string; readonly params: ReadonlyArray<string> }>
): string => xmlRpcCall("system.multicall", [calls.map((call) => ({ methodName: call.method, params: call.params }))])

/** What an answer holds. */
export type XmlRpcValue = string | number | boolean | ReadonlyArray<XmlRpcValue> | {
  readonly [name: string]: XmlRpcValue
}

/** A struct an answer gives in place of a value it couldn't: `faultCode`, `faultString`. */
export const isFault = (value: XmlRpcValue | undefined): boolean =>
  typeof value === "object" && !Array.isArray(value) && "faultCode" in value

const token = /<(\/?)([A-Za-z0-9.]+)\s*(\/?)>|([^<]+)/g

/** Reads the document's tags into values, depth first; undefined for what isn't XML-RPC. */
const parse = (xml: string): XmlRpcValue | undefined => {
  type Token = { readonly text?: string; readonly open?: string; readonly close?: string }
  const tokens = [...xml.replace(/<\?[^>]*\?>/g, "").matchAll(token)].flatMap((match): ReadonlyArray<Token> => {
    const name = match[2]
    if (name === undefined) return match[4]!.trim() === "" ? [] : [{ text: match[4]! }]
    // An empty element, `<string/>`: opened and closed.
    if (match[3] === "/") return [{ open: name }, { close: name }]
    return [match[1] === "/" ? { close: name } : { open: name }]
  })
  let at = 0
  // A tag that isn't the one XML-RPC puts there: the document is read to its end, and given up.
  let malformed = false
  const take = (key: "open" | "close", name: string) => {
    if (tokens[at]?.[key] === name) at += 1
    else malformed = true
  }
  const text = () => {
    const found = tokens[at]?.text
    if (found === undefined) return ""
    at += 1
    return unescape(found)
  }
  const scalar = (name: string): XmlRpcValue => {
    const raw = text()
    take("close", name)
    if (name === "string") return raw
    if (name === "boolean") return raw.trim() === "1"
    return Number(raw.trim())
  }
  const array = (): XmlRpcValue => {
    take("open", "data")
    const items: Array<XmlRpcValue> = []
    while (tokens[at]?.open === "value") items.push(value())
    take("close", "data")
    take("close", "array")
    return items
  }
  const struct = (): XmlRpcValue => {
    const members: Record<string, XmlRpcValue> = {}
    while (tokens[at]?.open === "member") {
      at += 1
      take("open", "name")
      const name = text()
      take("close", "name")
      members[name] = value()
      take("close", "member")
    }
    take("close", "struct")
    return members
  }
  const value = (): XmlRpcValue => {
    take("open", "value")
    const type = tokens[at]?.open
    // A value without a type is a string.
    if (type === undefined) {
      const bare = text()
      take("close", "value")
      return bare
    }
    at += 1
    const read = type === "array" ? array() : type === "struct" ? struct() : scalar(type)
    take("close", "value")
    return read
  }
  take("open", "methodResponse")
  if (tokens[at]?.open === "fault") at += 1
  else {
    take("open", "params")
    take("open", "param")
  }
  const read = value()
  return malformed ? undefined : read
}

/** An answer's value. None for a fault (the call refused, in rTorrent's words) and for what isn't XML-RPC. */
export const xmlRpcAnswer = (body: string): Option.Option<XmlRpcValue> => {
  const value = parse(body)
  return value === undefined || isFault(value) ? Option.none() : Option.some(value)
}
