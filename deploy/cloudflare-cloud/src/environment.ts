/** What the Worker holds for Quai Cloud: its vars from wrangler.jsonc and its secrets. */
export interface CloudSettings {
  readonly QUAI_CLOUD_PUBLIC_URL?: string
  readonly QUAI_MAX_HOMES?: string
  readonly QUAI_HOME_ID?: string
  readonly QUAI_APNS_TOPIC?: string
  readonly QUAI_APNS_KEY?: string
  readonly QUAI_APNS_KEY_ID?: string
  readonly QUAI_APNS_TEAM_ID?: string
  readonly QUAI_STATUS_TOKEN?: string
}

/**
 * Not `QUAI_VERSION`: the image carries its own (built with it), so a container a rollout restarts
 * on the new image never shows the version the previous deployment started it with.
 */
const names = [
  "QUAI_CLOUD_PUBLIC_URL",
  "QUAI_MAX_HOMES",
  "QUAI_HOME_ID",
  "QUAI_APNS_TOPIC",
  "QUAI_APNS_KEY",
  "QUAI_APNS_KEY_ID",
  "QUAI_APNS_TEAM_ID",
  "QUAI_STATUS_TOKEN"
] as const satisfies ReadonlyArray<keyof CloudSettings>

/**
 * Node's heap, sized for the `lite` instance (`wrangler.jsonc`: 256 MiB in all). Node doesn't size its heap to the
 * container: without a limit it grows until the container is killed; with one, the garbage collector works harder
 * first. 160 MiB of old generation and 8 MiB semi-spaces make a 184 MiB heap (`v8.getHeapStatistics()`), which leaves
 * about 70 MiB for what lives outside it (code, buffers, the WebSocket frames).
 */
export const nodeOptions = "--max-old-space-size=160 --max-semi-space-size=8"

/**
 * The container's environment: Quai Cloud's own `QUAI_*` settings, the ones that are set and not
 * blank, and Node's heap limit. An unset APNs secret leaves Quai Cloud without pushes rather than with a broken key.
 */
export const containerEnvironment = (settings: CloudSettings): Record<string, string> => {
  const environment: Record<string, string> = {
    QUAI_PORT: "8787",
    NODE_OPTIONS: nodeOptions
  }
  for (const name of names) {
    const value = settings[name]?.trim()
    if (value) environment[name] = value
  }
  return environment
}

/**
 * What the container's environment is, as a digest: kept when the container starts, to tell
 * whether it runs with the settings the Worker holds now. Order-independent; no value in clear.
 */
export const settingsFingerprint = async (environment: Record<string, string>): Promise<string> => {
  const sorted = Object.keys(environment).sort().map((name) => [name, environment[name]])
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(sorted)))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/**
 * Whether the running container must start again to see the Worker's settings: a rollout starts the
 * new image with the environment the container was first started with, so a secret added since (the
 * status token) only reaches a container this Durable Object starts. Unknown (`undefined`): started
 * before its settings were kept, so started again once.
 */
export const needsRestart = (startedWith: string | undefined, wanted: string, running: boolean): boolean =>
  running && startedWith !== wanted
