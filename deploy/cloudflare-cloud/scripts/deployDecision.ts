// Whether a release deploys the hosted Quai Cloud. Every deployment resets the Durable Object and
// rolls the container, which drops every Quai Home's link at once and refuses them for a few
// minutes while the new container starts. So a release deploys only when what the Cloud runs
// changed: its bundle, its image, the Worker in front of it, its settings or its secrets.

/** What a deployment's message carries after it: the fingerprint of what it runs. */
const fingerprintTag = "cloud-fingerprint:"

/** One thing the hosted Cloud runs, by the name it is fingerprinted under. */
export interface Part {
  readonly name: string
  readonly bytes: Uint8Array
}

/**
 * The digest of what the hosted Cloud runs, as hex. The parts are sorted by name and each is
 * framed by its name and length, so moving bytes from one part to the next changes it.
 */
export const fingerprintOf = async (parts: ReadonlyArray<Part>): Promise<string> => {
  const encoder = new TextEncoder()
  const sorted = [...parts].sort((left, right) => left.name.localeCompare(right.name))
  const chunks = sorted.flatMap((part) => [encoder.encode(`${part.name}\0${part.bytes.byteLength}\0`), part.bytes])
  const joined = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0))
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.byteLength
  }
  const digest = await crypto.subtle.digest("SHA-256", joined)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** The message a deployment is made with: the version it shows, then the fingerprint of what it runs. */
export const deployMessage = (version: string, fingerprint: string): string =>
  `Quai Cloud ${version} ${fingerprintTag}${fingerprint}`

/** The fingerprint a deployment was made with, if its message carries one. */
export const deployedFingerprint = (message: string | undefined): string | undefined =>
  message?.match(new RegExp(`${fingerprintTag}([0-9a-f]{64})`))?.[1]

export interface Decision {
  readonly deploy: boolean
  readonly reason: string
}

/**
 * Deploys when asked by hand, when what runs now has no fingerprint (made before this check, or by
 * hand) and when the fingerprint changed; otherwise keeps the deployment and the homes' links.
 */
export const decide = (input: {
  readonly forced: boolean
  readonly deployedMessage: string | undefined
  readonly fingerprint: string
}): Decision => {
  if (input.forced) return { deploy: true, reason: "deployment asked by hand" }
  const deployed = deployedFingerprint(input.deployedMessage)
  if (deployed === undefined) return { deploy: true, reason: "the deployed version has no fingerprint" }
  if (deployed !== input.fingerprint) return { deploy: true, reason: "what the Cloud runs changed" }
  return { deploy: false, reason: "what the Cloud runs is already deployed: the homes keep their links" }
}
