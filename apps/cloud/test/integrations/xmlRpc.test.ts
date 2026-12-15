import { describe, expect, it } from "@effect/vitest"
import { isFault, xmlRpcAnswer, xmlRpcCall, xmlRpcMulticall } from "@quai/domain/integrations/xmlRpc.ts"
import { Option } from "effect"
import { fixtureText } from "../fixtures.ts"

const answer = (value: string) =>
  `<?xml version="1.0"?><methodResponse><params><param>${value}</param></params></methodResponse>`

describe("XML-RPC, as rTorrent speaks it", () => {
  it("a call: its method, its parameters as strings, lists and structs, what XML reserves escaped", () => {
    expect(xmlRpcCall("d.name", ["A&B<C>"])).toBe(
      "<?xml version=\"1.0\"?><methodCall><methodName>d.name</methodName><params>"
        + "<param><value><string>A&amp;B&lt;C&gt;</string></value></param></params></methodCall>"
    )
    expect(xmlRpcCall("system.client_version", [])).toContain("<params></params>")
    expect(xmlRpcMulticall([{ method: "d.name", params: ["AB"] }])).toContain(
      "<methodName>system.multicall</methodName><params><param><value><array><data><value><struct>"
        + "<member><name>methodName</name><value><string>d.name</string></value></member>"
        + "<member><name>params</name><value><array><data><value><string>AB</string></value></data></array></value></member>"
        + "</struct></value></data></array></value></param>"
    )
  })

  it("an answer: strings, integers, booleans, lists and structs; a value without a type is a string", () => {
    const read = (value: string) => Option.getOrThrow(xmlRpcAnswer(answer(value)))
    expect(read("<value><string>0.9.8</string></value>")).toBe("0.9.8")
    expect(read("<value><string>A&amp;B &lt;&#233;&gt;</string></value>")).toBe("A&B <é>")
    expect(read("<value><string/></value>")).toBe("")
    expect(read("<value><string></string></value>")).toBe("")
    expect(read("<value>bare</value>")).toBe("bare")
    expect([
      read("<value><i8>3000007</i8></value>"),
      read("<value><i4>-1</i4></value>"),
      read("<value><int>7</int></value>")
    ])
      .toEqual([3_000_007, -1, 7])
    expect(read("<value><boolean>1</boolean></value>")).toBe(true)
    expect(read("<value><array><data></data></array></value>")).toEqual([])
    expect(read("<value><struct><member><name>a</name><value><i8>1</i8></value></member></struct></value>")).toEqual({
      a: 1
    })
  })

  it("rTorrent's own answers: rows of values, and a multicall's faults among its answers", () => {
    expect(Option.getOrThrow(xmlRpcAnswer(fixtureText("rtorrent/torrent-files.xml")))).toEqual([
      ["Dune.nfo", 7],
      ["Dune.Part.Two.2024.1080p.WEB-DL-FLUX.mkv", 3_000_000]
    ])
    const answers = Option.getOrThrow(xmlRpcAnswer(fixtureText("rtorrent/torrents-progress.xml"))) as ReadonlyArray<
      never
    >
    expect(answers.map(isFault)).toEqual([false, false, false, true, false])
    expect(answers[3]).toEqual({ faultCode: -501, faultString: "Could not find info-hash." })
  })

  it("a fault is no answer; nor is what isn't XML-RPC, an empty body, a page", () => {
    expect(Option.isNone(xmlRpcAnswer(fixtureText("rtorrent/fault.xml")))).toBe(true)
    for (
      const body of ["", "<html><body>502 Bad Gateway</body></html>", "{\"result\":1}", answer("<value><i8>1</i8>")]
    ) {
      expect(Option.isNone(xmlRpcAnswer(body))).toBe(true)
    }
  })
})
