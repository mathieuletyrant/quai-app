// Run by the `cloud` workflow before deploying: fingerprints what the hosted Cloud would run, reads
// the fingerprint of what runs now from the deployed version's message, and prints the decision
// ("Deploying: …" or "Not deploying: …") then, last, the message to deploy with.
//
//   node scripts/decide.ts --version 3.16.1 --forced false bundle=../../apps/cloud/dist/main.js …
import { readFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { decide, type Decision, deployMessage, fingerprintOf } from "./deployDecision.ts"

const accountId = "8edebadfefbc90337426af94551173ec"
const scriptName = "quai-cloud"

const { values, positionals } = parseArgs({
  options: { version: { type: "string" }, forced: { type: "string", default: "false" } },
  allowPositionals: true
})
const version = values.version
if (!version) throw new Error("--version is required")

const parts = positionals.map((entry) => {
  const [name, path] = entry.split("=", 2)
  if (!name || !path) throw new Error(`expected name=path, got ${entry}`)
  return { name, bytes: new Uint8Array(readFileSync(path)) }
})

interface Envelope<T> {
  readonly success: boolean
  readonly result: T
}

const api = async <T>(path: string): Promise<T> => {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${path}`, {
    headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN ?? ""}` }
  })
  const body = (await response.json()) as Envelope<T>
  if (!response.ok || !body.success) throw new Error(`GET ${path}: ${response.status}`)
  return body.result
}

/** The message of the version deployed now, from its annotations. */
const readDeployedMessage = async (): Promise<string | undefined> => {
  const { deployments } = await api<
    { deployments: ReadonlyArray<{ versions: ReadonlyArray<{ version_id: string }> }> }
  >(
    `${scriptName}/deployments`
  )
  const versionId = deployments[0]?.versions[0]?.version_id
  if (versionId === undefined) return undefined
  const deployed = await api<{ annotations?: Record<string, string> }>(`${scriptName}/versions/${versionId}`)
  return deployed.annotations?.["workers/message"]
}

const fingerprint = await fingerprintOf(parts)
let decision: Decision
try {
  decision = decide({ forced: values.forced === "true", deployedMessage: await readDeployedMessage(), fingerprint })
} catch (error) {
  // Not knowing what runs is no reason to skip a release: it deploys, as before this check.
  decision = { deploy: true, reason: `couldn't read the deployed version (${String(error)})` }
}

const message = deployMessage(version, fingerprint)
console.log(`${decision.deploy ? "Deploying" : "Not deploying"}: ${decision.reason}`)
console.log(message)
