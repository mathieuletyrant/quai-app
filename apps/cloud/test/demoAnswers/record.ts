import { deviceKeyOf, signatureHeadersOf } from "@quai/domain/home/RequestSignature.ts"
import { type ChildProcess, spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { type Json, withMovedDates } from "./movedDates.ts"
import {
  type Contract,
  keptSettings,
  keyOf,
  plainReads,
  quietWrites,
  type Read,
  readsWithIds,
  unrecordedReads,
  urlOf
} from "./reads.ts"

/**
 * Records what the demo home in the app answers (`pnpm gen:demo`): every read of the contract,
 * asked to the preview server, written to one file of the app's bundle. Never written by hand, and
 * not committed: the app's builds record it again, so it can't fall behind the contract.
 *
 * The preview server runs three times, now, an hour later and a day later: a value that followed
 * the clock is a date (`movedDates.ts`), which the app moves to the day the demo home is opened.
 */

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const recording = file("../../../ios/Quai/Demo/Recorded/demo-home.json")
const posters = file("../../../site/public/posters/")
const contract = JSON.parse(readFileSync(file("../../../../packages/api/openapi.json"), "utf8")) as Contract

const hourMs = 60 * 60 * 1000

interface Preview {
  readonly process: ChildProcess
  readonly address: string
  /** The token of the iPhone the recorder paired as. */
  readonly token: string
  /** How far this server's clock is from the real one: a signature says the time, and the server checks it. */
  readonly clockMovedMs: number
}

/** The recorder's device key: the home answers some reads (what deleting a title would do) only when signed. */
const deviceKey = deviceKeyOf(randomBytes(32))
let nonces = 0

const post = async (address: string, path: string, body: unknown): Promise<Record<string, string>> => {
  const answer = await fetch(`${address}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  })
  if (!answer.ok) throw new Error(`POST ${path} answered ${answer.status}`)
  return await answer.json() as Record<string, string>
}

const answers = async (address: string): Promise<boolean> => {
  try {
    return (await fetch(`${address}/api/health`)).ok
  } catch {
    return false
  }
}

/** The preview server on its own port, its clock started at `startsAt`, paired once it answers. */
const startPreview = async (port: number, startsAt: number): Promise<Preview> => {
  const process_ = spawn(process.execPath, ["--import", "tsx", file("./movedPreview.ts")], {
    env: { ...process.env, QUAI_PORT: `${port}`, QUAI_CLOCK_STARTS_AT_MS: `${startsAt}` },
    stdio: "ignore"
  })
  const address = `http://127.0.0.1:${port}`
  for (let waited = 0; !(await answers(address)); waited++) {
    if (waited === 120) throw new Error(`The preview server on port ${port} didn't answer in a minute`)
    await sleep(500)
  }
  const { code } = await post(address, "/console-api/pairing-codes", { serverUrls: [] })
  const paired = { code, name: "Recorder", apnsEnvironment: "development", deviceKey: deviceKey.publicKey }
  const { token } = await post(address, "/api/devices", paired)
  if (token === undefined) throw new Error("The preview server paired without a token")
  return { process: process_, address, token, clockMovedMs: startsAt - Date.now() }
}

interface Answer {
  readonly status: number
  readonly body: Json
}

const ask = async (preview: Preview, read: Read): Promise<Answer> => {
  const signature = signatureHeadersOf(deviceKey.privateKey, {
    method: "GET",
    path: urlOf(read),
    body: "",
    time: Date.now() + preview.clockMovedMs,
    nonce: `recorder-${++nonces}`
  })
  const answer = await fetch(`${preview.address}${urlOf(read)}`, {
    headers: { authorization: `Bearer ${preview.token}`, ...signature }
  })
  const text = await answer.text()
  return { status: answer.status, body: text === "" ? null : JSON.parse(text) as Json }
}

/** One read asked to the three servers: the first one's answer, its dates marked. */
const record = async (previews: ReadonlyArray<Preview>, read: Read): Promise<Answer> => {
  const [recorded, hourLater, dayLater] = await Promise.all(previews.map((preview) => ask(preview, read)))
  if (recorded === undefined || hourLater === undefined || dayLater === undefined) throw new Error("Three servers")
  return {
    status: recorded.status,
    body: withMovedDates({ recorded: recorded.body, hourLater: hourLater.body, dayLater: dayLater.body })
  }
}

/** The reads with an id that nothing recorded yet: their ids come from the answers recorded so far. */
const nextReads = (recorded: ReadonlyMap<string, Answer>): ReadonlyArray<Read> => {
  const bodies = new Map([...recorded].map(([key, answer]) => [key, answer.body]))
  return Object.values(readsWithIds).flatMap((reads) => reads(bodies)).filter((read) => !recorded.has(keyOf(read)))
}

/**
 * Every read, then the ones their answers name, until none is new: a title names people, who name
 * titles. A read without an id that fails stops the recording: its screen would open on an error.
 */
const recordAll = async (previews: ReadonlyArray<Preview>): Promise<ReadonlyMap<string, Answer>> => {
  const recorded = new Map<string, Answer>()
  for (const read of plainReads(contract)) {
    const answer = await record(previews, read)
    if (answer.status !== 200) throw new Error(`${keyOf(read)} answered ${answer.status}`)
    recorded.set(keyOf(read), answer)
  }
  for (let reads = nextReads(recorded); reads.length > 0; reads = nextReads(recorded)) {
    for (const read of reads) recorded.set(keyOf(read), await record(previews, read))
  }
  return recorded
}

const posterPattern = /https:\/\/quai\.stream\/posters\/([^"]+)/g

/** A poster an answer names and the site doesn't have would be a blank tile in airplane mode. */
const missingPosters = (recorded: ReadonlyMap<string, Answer>): ReadonlyArray<string> => {
  const bodies = JSON.stringify([...recorded.values()].map(({ body }) => body))
  const named = new Set([...bodies.matchAll(posterPattern)].map((match) => match[1] ?? ""))
  return [...named].filter((name) => !existsSync(`${posters}${name}`))
}

const main = async () => {
  const unrecorded = unrecordedReads(contract)
  if (unrecorded.length > 0) throw new Error(`Say in readsWithIds where the ids come from: ${unrecorded.join(", ")}`)
  const now = Date.now()
  const previews = await Promise.all([
    startPreview(8791, now),
    startPreview(8792, now + hourMs),
    startPreview(8793, now + 24 * hourMs)
  ])
  try {
    const recorded = await recordAll(previews)
    const missing = missingPosters(recorded)
    if (missing.length > 0) throw new Error(`Posters missing from apps/site/public/posters: ${missing.join(", ")}`)
    const written = JSON.stringify({
      recordedAt: Math.floor(now / 1000),
      quiet: quietWrites(contract),
      kept: keptSettings(contract),
      // Each body as its text: the app passes an answer on without reading the others.
      answers: Object.fromEntries(
        [...recorded].map((
          [key, { body, status }]
        ) => [key, { status, body: body === null ? null : JSON.stringify(body) }])
      )
    })
    mkdirSync(dirname(recording), { recursive: true })
    writeFileSync(recording, written)
    console.log(`Recorded ${recorded.size} answers of the demo home (${Math.round(written.length / 1024)} KB)`)
  } finally {
    for (const preview of previews) preview.process.kill()
  }
}

await main()
