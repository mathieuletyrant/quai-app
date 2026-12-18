import { describe, expect, it } from "vitest"
import { cloudAddressToType, withConsoleAddresses } from "./pairing.ts"

const link = "quai://pair?code=ABCD&url=https%3A%2F%2Fcloud.quai.stream"

describe("cloudAddressToType", () => {
  const linkTo = (...urls: ReadonlyArray<string>) =>
    `quai://pair?code=ABCD${urls.map((url) => `&url=${encodeURIComponent(url)}`).join("")}`

  it("nothing for the hosted Quai Cloud, which the app fills in, nor without an address", () => {
    expect(cloudAddressToType(linkTo("https://cloud.quai.stream"), false)).toBeUndefined()
    expect(cloudAddressToType(linkTo("https://cloud.quai.stream/"), false)).toBeUndefined()
    expect(cloudAddressToType(linkTo(), false)).toBeUndefined()
  })

  it("the home's own Quai Cloud: its address from outside when it has one", () => {
    expect(cloudAddressToType(linkTo("http://umbrel.local:3078"), false)).toBe("http://umbrel.local:3078")
    expect(cloudAddressToType(linkTo("http://umbrel.local:3078", "https://quai.example.com"), false))
      .toBe("https://quai.example.com")
  })

  it("the one at home when the proxy outside wants headers, which can't be typed", () => {
    expect(cloudAddressToType(linkTo("http://umbrel.local:3078", "https://quai.example.com"), true))
      .toBe("http://umbrel.local:3078")
  })
})

describe("withConsoleAddresses", () => {
  it("adds the address the console was opened at, then the public one", () => {
    expect(withConsoleAddresses(link, "http://umbrel.local:3078", "https://quai.example.com/"))
      .toBe(`${link}&console=http%3A%2F%2Fumbrel.local%3A3078&console=https%3A%2F%2Fquai.example.com`)
  })

  it("adds it once when the console was opened at its public address", () => {
    expect(withConsoleAddresses(link, "https://quai.example.com", "https://quai.example.com"))
      .toBe(`${link}&console=https%3A%2F%2Fquai.example.com`)
  })

  it("without a public address, only the one the console was opened at", () => {
    expect(withConsoleAddresses("quai://pair", "http://umbrel.local:3078", undefined)).toBe(
      "quai://pair?console=http%3A%2F%2Fumbrel.local%3A3078"
    )
  })
})
