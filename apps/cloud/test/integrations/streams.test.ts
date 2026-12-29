import { describe, expect, it } from "@effect/vitest"
import {
  audioName,
  channelsName,
  codecName,
  countOf,
  resolutionName,
  streamOf,
  streamsOf,
  videoName
} from "@quai/domain/integrations/streams.ts"

describe("a playback's streams, in words", () => {
  it("the size people know, whatever the shape of the picture", () => {
    expect(resolutionName({ width: 3840, height: 1600 })).toBe("4K")
    expect(resolutionName({ width: 1920, height: 800 })).toBe("1080p")
    expect(resolutionName({ width: 1440, height: 1080 })).toBe("1080p")
    expect(resolutionName({ width: 1720, height: 720 })).toBe("720p")
    expect(resolutionName({ width: 720, height: 576 })).toBe("576p")
  })

  it("from its server's own name without its pixels; none for neither", () => {
    expect(
      ["4k", "2160p", "4320p", "1080", "1080i", "1920x1080", "720p", "480", "sd", ""].map((named) =>
        resolutionName({ named })
      )
    )
      .toEqual(["4K", "4K", "8K", "1080p", "1080i", "1080p", "720p", "480p", "SD", undefined])
    expect(resolutionName({ width: 0, height: null })).toBeUndefined()
  })

  it("codecs as people write them, one unknown in capitals", () => {
    expect(["hevc", "H264", "eac3", "truehd", "pcm_s16le", "av1", "", null].map(codecName))
      .toEqual(["HEVC", "H.264", "E-AC-3", "TrueHD", "PCM", "AV1", undefined, undefined])
  })

  it("channels: the low one apart from six on", () => {
    expect([1, 2, 6, 8, 0, "6", undefined].map(channelsName))
      .toEqual(["1.0", "2.0", "5.1", "7.1", undefined, "5.1", undefined])
    expect(countOf("many")).toBeUndefined()
  })

  it("only what is known", () => {
    expect(videoName({ resolution: "4K", codec: "hevc", range: "HDR10" })).toBe("4K · HEVC · HDR10")
    expect(videoName({ codec: "hevc" })).toBe("HEVC")
    expect(videoName({})).toBeUndefined()
    expect(audioName({ channels: 6 })).toBe("5.1")
    expect(audioName({})).toBeUndefined()
  })

  it("what is sent is said only when it is converted; a stream nothing is known of isn't there", () => {
    expect(streamOf({ file: "HEVC", sent: "HEVC", method: "directPlay" })).toEqual({
      file: "HEVC",
      method: "directPlay"
    })
    expect(streamOf({ file: "HEVC", sent: "H.264", method: "transcode" }))
      .toEqual({ file: "HEVC", sent: "H.264", method: "transcode" })
    expect(streamOf({ sent: "H.264" })).toBeUndefined()
    expect(streamsOf({ video: undefined, audio: undefined })).toEqual({})
  })
})
