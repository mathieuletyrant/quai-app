import type { ReleaseRecord } from "@quai/domain/integrations/arr.ts"
import { releaseFacts, releasePageUrl } from "@quai/domain/releases/ReleaseFacts.ts"
import { describe, expect, it } from "vitest"

const key = "k3y0k3y0k3y0k3y0k3y0"
const release = (fields: Partial<ReleaseRecord>): ReleaseRecord => ({ guid: "one", indexerId: 1, ...fields })

describe("a release's page on its indexer's site", () => {
  it.each([
    ["https://tracker.example/torrents/42", "https://tracker.example/torrents/42"],
    ["https://tracker.example/details.php?id=42&hit=1", "https://tracker.example/details.php?id=42&hit=1"],
    [
      "https://tracker.example/t/The.Movie.2026.1080p.x264-GRP",
      "https://tracker.example/t/The.Movie.2026.1080p.x264-GRP"
    ],
    [
      "https://tracker.example/t/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b",
      "https://tracker.example/t/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"
    ]
  ])("%s is opened as it is", (infoUrl, page) => expect(releasePageUrl(infoUrl)).toBe(page))

  it.each([
    [`https://tracker.example/details.php?id=42&passkey=${key}`, "https://tracker.example/details.php?id=42"],
    [`https://tracker.example/torrents/42?apikey=${key}#comments`, "https://tracker.example/torrents/42"],
    [`https://tracker.example/torrents/42?${key}`, "https://tracker.example/torrents/42"],
    [`https://tracker.example/torrents/42?pin=ab12`, "https://tracker.example/torrents/42"],
    [`https://me:${key}@tracker.example/torrents/42`, "https://tracker.example/torrents/42"]
  ])("%s loses the account's key", (infoUrl, page) => expect(releasePageUrl(infoUrl)).toBe(page))

  it.each([
    `https://tracker.example/${key}/torrents/42`,
    `https://tracker.example/index.php?page=details&id=${key}`,
    `magnet:?xt=urn:btih:${key}`,
    "javascript:alert(1)",
    "not an address",
    "",
    null,
    undefined
  ])("%s gives no link", (infoUrl) => expect(releasePageUrl(infoUrl)).toBeUndefined())
})

describe("what an indexer says of a release", () => {
  it.each([
    [["G_Freeleech"], { freeleechPercent: 100 }],
    [["G_Freeleech75"], { freeleechPercent: 75 }],
    [["G_Halfleech", "G_Internal"], { freeleechPercent: 50, internal: true }],
    [["G_Freeleech25", "G_Scene"], { freeleechPercent: 25 }],
    [["AHD_Internal"], { internal: true }],
    [["G_Scene", "toString"], {}],
    // Sonarr's sums.
    [1, { freeleechPercent: 100 }],
    [32, { freeleechPercent: 75 }],
    [2 + 8, { freeleechPercent: 50, internal: true }],
    [64 + 16, { freeleechPercent: 25 }],
    [0, {}],
    [null, {}],
    [undefined, {}]
  ])("the flags %j", (indexerFlags, facts) => expect(releaseFacts(release({ indexerFlags }))).toEqual(facts))

  it("its group and its edition, only when it has some", () => {
    expect(releaseFacts(release({ releaseGroup: "NTb", edition: "Director's Cut" })))
      .toEqual({ releaseGroup: "NTb", edition: "Director's Cut" })
    expect(releaseFacts(release({ releaseGroup: null, edition: "" }))).toEqual({})
  })
})
