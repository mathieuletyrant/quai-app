/** What is read of `GET /status` (`apps/cloud/src/Status.ts`). */
interface StatusAnswer {
  readonly version: string
  readonly uptimeSeconds: number
  readonly linked: ReadonlyArray<{
    readonly homeId: string
    readonly homeVersion: string
    readonly channels: number
  }>
}

/** The hosted Quai Cloud's status, and the totals the channel shows of it. */
export class CloudStatus {
  readonly version: string
  readonly homeIds: ReadonlyArray<string>
  /** Each Live Activity has its own channel. */
  readonly liveActivities: number
  /** Of the homes linked, those on the Cloud's own version. */
  readonly upToDatePercent: number
  /** Just started: its homes are still linking again, so their number means nothing yet. */
  readonly homesStillLinking: boolean

  constructor(answer: StatusAnswer) {
    const { linked, uptimeSeconds, version } = answer
    this.version = version
    this.homeIds = linked.map(({ homeId }) => homeId)
    this.liveActivities = linked.reduce((total, { channels }) => total + channels, 0)
    const upToDate = linked.filter(({ homeVersion }) => homeVersion === version).length
    this.upToDatePercent = linked.length === 0 ? 0 : Math.round(100 * upToDate / linked.length)
    this.homesStillLinking = uptimeSeconds < 5 * 60
  }
}

export interface StatusReaderSettings {
  readonly url: string
  readonly token: string
  readonly wait: (milliseconds: number) => Promise<void>
}

/** A new version restarts the Cloud, for a few minutes at most: it is down once it missed every try, a minute apart. */
const tries = 6

export class StatusReader {
  readonly #settings: StatusReaderSettings

  constructor(settings: StatusReaderSettings) {
    this.#settings = settings
  }

  /** None while the Cloud is down. A refusal (the token, the address) is our mistake, not an outage: it throws. */
  async read(): Promise<CloudStatus | undefined> {
    for (let attempt = 1; attempt <= tries; attempt++) {
      if (attempt > 1) await this.#settings.wait(60_000)
      const response = await fetch(this.#settings.url, {
        headers: { authorization: `Bearer ${this.#settings.token}` },
        signal: AbortSignal.timeout(20_000)
      }).catch(() => undefined)
      if (response?.ok) return new CloudStatus(await response.json())
      await response?.body?.cancel()
      // 429 is Cloudflare's, when it can't start the container again yet.
      if (response !== undefined && response.status < 500 && response.status !== 429) {
        throw new Error(`Quai Cloud refused its status: ${response.status}`)
      }
    }
    return undefined
  }
}
