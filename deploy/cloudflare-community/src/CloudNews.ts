import type { CloudStatus, StatusReader } from "./CloudStatus.ts"
import { type DiscordChannel, DiscordRefusal } from "./DiscordChannel.ts"
import { backPost, downMessage, newHomesPost, outagePost, upMessage } from "./texts.ts"

/** What is kept from one run to the next. */
export interface NewsMemory {
  /** The message kept up to date. */
  readonly messageId?: string | undefined
  /** When each home was last seen linked, by its id's fingerprint. Absent before the first run. */
  readonly homesSeen?: Readonly<Record<string, number>>
  readonly downSince?: number | undefined
  readonly lastOutageAt?: number
}

export interface NewsStore {
  readonly read: () => Promise<NewsMemory>
  readonly write: (memory: NewsMemory) => Promise<void>
}

/** A home not seen for this long is forgotten, as the privacy policy says. */
export const homeForgottenAfterMs = 365 * 24 * 60 * 60_000

/** Tells a home already seen without keeping its id. */
export const fingerprint = async (homeId: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(homeId))
  return [...new Uint8Array(digest).slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

export interface CloudNewsSettings {
  readonly statusReader: Pick<StatusReader, "read">
  readonly channel: DiscordChannel
  readonly store: NewsStore
  /** Under this many homes, the message shows their number only. */
  readonly minimumHomes: number
}

/** What the Discord channel is told of the hosted Quai Cloud: totals, never anything of one home. */
export class CloudNews {
  readonly #settings: CloudNewsSettings

  constructor(settings: CloudNewsSettings) {
    this.#settings = settings
  }

  async tell(now: number): Promise<void> {
    const status = await this.#settings.statusReader.read()
    if (status === undefined) {
      const { downSince } = await this.#settings.store.read()
      if (downSince === undefined) await this.#post(outagePost, { downSince: now })
      await this.#updateMessage(downMessage(downSince ?? now, now))
      return
    }
    const { downSince } = await this.#settings.store.read()
    if (downSince !== undefined) await this.#post(backPost(downSince), { downSince: undefined, lastOutageAt: now })
    if (!status.homesStillLinking) await this.#tellNewHomes(status, now)
    const { lastOutageAt } = await this.#settings.store.read()
    await this.#updateMessage(upMessage(status, { lastOutageAt, minimumHomes: this.#settings.minimumHomes, now }))
  }

  /** The first run only learns the homes already there. */
  async #tellNewHomes(status: CloudStatus, now: number): Promise<void> {
    const { homesSeen } = await this.#settings.store.read()
    const linked = await Promise.all(status.homeIds.map(fingerprint))
    const remembered = Object.entries(homesSeen ?? {}).filter(([, seenAt]) => now - seenAt < homeForgottenAfterMs)
    const known = new Set(remembered.map(([home]) => home))
    const newHomes = linked.filter((home) => !known.has(home)).length
    const change = { homesSeen: Object.fromEntries([...remembered, ...linked.map((home) => [home, now] as const)]) }
    if (homesSeen === undefined || newHomes === 0) await this.#remember(change)
    else await this.#post(newHomesPost(newHomes, linked.length), change)
  }

  async #remember(change: NewsMemory): Promise<void> {
    const { read, write } = this.#settings.store
    await write({ ...await read(), ...change })
  }

  /**
   * Remembered before it is posted: an answer lost on the way leaves a post out rather than posts it twice. What
   * Discord refused is told again on the next run.
   */
  async #post(content: string, change: NewsMemory): Promise<void> {
    const { channel, store } = this.#settings
    const before = await store.read()
    await store.write({ ...before, ...change })
    try {
      await channel.post(content)
    } catch (error) {
      if (error instanceof DiscordRefusal) await store.write(before)
      throw error
    }
  }

  /** Posted again when someone deleted it on Discord. */
  async #updateMessage(content: string): Promise<void> {
    const { channel, store } = this.#settings
    const { messageId } = await store.read()
    if (messageId !== undefined) {
      try {
        return await channel.edit(messageId, content)
      } catch (error) {
        if (!(error instanceof DiscordRefusal) || error.status !== 404) throw error
      }
    }
    await this.#remember({ messageId: await channel.post(content) })
  }
}
