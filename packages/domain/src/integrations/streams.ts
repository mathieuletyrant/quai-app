import type { PlaybackStream, PlayMethod } from "@quai/api"
import { Option, Schema } from "effect"

// What a playback's file holds and what its player is sent, in the same words whatever the media
// server. A server's own fields for it are read leniently: one Quai can't read says nothing, and
// never costs the playback itself.

/** Reads a part of an answer by its schema: undefined for one that isn't as expected. */
export const readLeniently = <A>(schema: Schema.Codec<A, unknown>) => {
  const decode = Schema.decodeUnknownOption(schema)
  return (value: unknown): A | undefined => Option.getOrUndefined(decode(value))
}

/** A text a server gave; undefined for none, an empty one or anything else. */
export const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined

/** A number above zero, as a number or as text. */
export const countOf = (value: unknown): number | undefined => {
  const count = typeof value === "string" && value !== "" ? Number(value) : value
  return typeof count === "number" && Number.isFinite(count) && count > 0 ? count : undefined
}

/** A flag, as Plex writes it in JSON or left from its XML. */
export const isOn = (value: unknown): boolean => value === true || value === 1 || value === "1"

/** The sizes people know, each from the width or the height it takes: a wide film has a 4K width and fewer lines. */
const sizes = [
  { name: "8K", width: 7000, height: 4000 },
  { name: "4K", width: 3200, height: 2000 },
  { name: "1440p", width: 2400, height: 1400 },
  { name: "1080p", width: 1800, height: 1000 },
  { name: "720p", width: 1200, height: 700 }
] as const

/** "4K", "1080p": from its pixels, else from the size its server names ("4k", "1080", "2160p", "1920x1080", "sd"). */
export const resolutionName = (
  { height, named, width }: { readonly width?: unknown; readonly height?: unknown; readonly named?: unknown }
): string | undefined => {
  const [wide, high] = [countOf(width) ?? 0, countOf(height) ?? 0]
  const size = sizes.find((candidate) => wide >= candidate.width || high >= candidate.height)
  if (size !== undefined) return size.name
  if (high > 0) return `${high}p`
  const name = String(named ?? "").toLowerCase()
  if (name === "") return undefined
  const pixels = /^(?:(\d+)x)?(\d+)p?$/.exec(name)
  if (pixels !== null) return resolutionName({ width: pixels[1], height: pixels[2] })
  return /^\d+i$/.test(name) ? name : name.toUpperCase()
}

const codecNames: Readonly<Record<string, string>> = {
  hevc: "HEVC",
  h265: "HEVC",
  h264: "H.264",
  avc: "H.264",
  mpeg2video: "MPEG-2",
  mpeg4: "MPEG-4",
  vc1: "VC-1",
  eac3: "E-AC-3",
  ac3: "AC-3",
  truehd: "TrueHD",
  dca: "DTS",
  opus: "Opus",
  vorbis: "Vorbis"
}

/** "HEVC", "E-AC-3": a codec as people write it; one Quai doesn't know, in capitals. */
export const codecName = (codec: unknown): string | undefined => {
  const name = textOf(codec)?.toLowerCase()
  if (name === undefined) return undefined
  if (name.startsWith("pcm")) return "PCM"
  return Object.hasOwn(codecNames, name) ? codecNames[name] : name.toUpperCase()
}

/** "5.1": a count of channels, the low one apart from six on. */
export const channelsName = (channels: unknown): string | undefined => {
  const count = countOf(channels)
  if (count === undefined) return undefined
  return count >= 6 ? `${count - 1}.1` : `${count}.0`
}

const joined = (parts: ReadonlyArray<string | undefined>, by: string): string | undefined =>
  parts.filter((part) => part !== undefined).join(by) || undefined

/** "4K · HEVC · Dolby Vision". */
export const videoName = (
  { codec, range, resolution }: {
    readonly resolution?: string | undefined
    readonly codec?: unknown
    readonly range?: string | undefined
  }
) => joined([resolution, codecName(codec), range], " · ")

/** "E-AC-3 5.1". */
export const audioName = ({ channels, codec }: { readonly codec?: unknown; readonly channels?: unknown }) =>
  joined([codecName(codec), channelsName(channels)], " ")

/** A playback's video or audio; undefined when its server says nothing of it. What is sent is said only when it is converted. */
export const streamOf = (
  { file, method, sent }: {
    readonly file?: string | undefined
    readonly sent?: string | undefined
    readonly method?: PlayMethod | undefined
  }
): PlaybackStream | undefined => {
  const converted = method === "transcode" ? sent : undefined
  if (file === undefined && converted === undefined && method === undefined) return undefined
  return {
    ...(file === undefined ? {} : { file }),
    ...(converted === undefined ? {} : { sent: converted }),
    ...(method === undefined ? {} : { method })
  }
}

/** The two streams of a playback, those its server says something of. */
export const streamsOf = (
  { audio, video }: { readonly video: PlaybackStream | undefined; readonly audio: PlaybackStream | undefined }
): { readonly video?: PlaybackStream; readonly audio?: PlaybackStream } => ({
  ...(video === undefined ? {} : { video }),
  ...(audio === undefined ? {} : { audio })
})
