import type { HomeLogLine, HomeUpdate } from "@quai/api"
import { Context, type Effect, Layer, Option } from "effect"

/** Facts about the running process, as a Layer so tests can pin them. */
export class ServerInfo extends Context.Service<ServerInfo, {
  readonly version: string
  readonly startedAt: number
  /** Quai Home only: the version of the Quai Cloud that last welcomed it, once one did. */
  readonly cloudVersion?: () => string | undefined
  /** Quai Home only: its last log lines, oldest first, its secrets taken out (`recordLogs`, `redact`). */
  readonly recentLogs?: Effect.Effect<ReadonlyArray<HomeLogLine>>
}>()("quai/ServerInfo") {
  static readonly layer = Layer.sync(ServerInfo, () => ({
    version: process.env.QUAI_VERSION ?? "dev",
    // eslint-disable-next-line no-restricted-syntax -- AGENTS.md's one exception: when the server started
    startedAt: Date.now()
  }))
}

/** A release's version as its three numbers: "3.15.2", or "v3.15.2". None for anything else ("dev", a pre-release). */
export const releaseNumbers = (version: string): Option.Option<readonly [number, number, number]> => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim())
  return match === null ? Option.none() : Option.some([Number(match[1]), Number(match[2]), Number(match[3])])
}

/** Whether release `candidate` comes after release `current`. False when either isn't a release. */
export const isNewerRelease = (candidate: string, current: string): boolean => {
  const next = releaseNumbers(candidate)
  const now = releaseNumbers(current)
  if (Option.isNone(next) || Option.isNone(now)) return false
  const index = next.value.findIndex((part, position) => part !== now.value[position])
  return index !== -1 && next.value[index]! > now.value[index]!
}

/**
 * A newer Quai Home is out: Quai Home and Quai Cloud are released together, so a Cloud on a newer
 * release than this Quai Home's says one is. Nothing for a build that isn't a release ("dev").
 */
export const homeUpdate = (homeVersion: string, cloudVersion: string | undefined): Option.Option<HomeUpdate> =>
  cloudVersion !== undefined && isNewerRelease(cloudVersion, homeVersion)
    ? Option.some({ version: cloudVersion.replace(/^v/, "") })
    : Option.none()
