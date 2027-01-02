import type { ReleaseRecord } from "@quai/domain/integrations/arr.ts"
import { releaseFacts, releasePageUrl } from "@quai/domain/releases/ReleaseFacts.ts"
import { describe, expect, it } from "vitest"

const key = "k3y0k3y0k3y0k3y0k3y0"
const release = (fields: Partial<ReleaseRecord>): ReleaseRecord => ({ guid: "one", indexerId: 1, ...fields })

describe("a release's page on its indexer's site", () => {
  it.each([
    "https://tracker.example/torrents/42",
    "https://tracker.example/details.php?id=42",
    "https://tracker.example/index.php?page=torrent-details&id=6f1e2d3c4b5a69788796",
    "https://tracker.example/t/The.Movie.2026.1080p.x264-GRP",
    "https://tracker.example/t/the-movie-2026-1080p-web-h264-grp",
    "https://tracker.example/t/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b",
    "https://usenet.example/geekseek.php?guid=0123456789abcdef0123456789abcdef",
    "https://usenet.example/details/0123456789abcdef0123456789abcdef"
  ])("%s is opened as it is", (infoUrl) => expect(releasePageUrl(infoUrl)).toBe(infoUrl))

  const page = "https://tracker.example/torrents/42"
  it.each([
    [`https://tracker.example/details.php?id=42&passkey=${key}&hit=1`, "https://tracker.example/details.php?id=42"],
    [`${page}?apikey=${key}#comments`, page],
    [`${page}?${key}`, page],
    [`${page}?passkey=123456789012`, page],
    [`${page}?token=abcdefghijklmnopqrst`, page],
    [`${page}?uid=7&pin=ab12`, page],
    [`${page}?page=${key}`, page],
    [`https://me:${key}@tracker.example/torrents/42`, page]
  ])("%s loses the account's key", (infoUrl, link) => expect(releasePageUrl(infoUrl)).toBe(link))

  it.each([
    // A key may be in it.
    `https://tracker.example/${key}/torrents/42`,
    "https://tracker.example/rss/aB3dE5fG7hJ9kL_mN1pQ3rS5/42",
    `https://${key}.tracker.example/torrents/42`,
    // What is left would open another page.
    "https://tracker.example/#/torrents/1234",
    "https://tracker.example/",
    `https://tracker.example/v2/details.php?release=${key}`,
    "https://tracker.example/details.php?page=details&cat=2",
    "https://tracker.example/details.php?id=",
    // No page.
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
