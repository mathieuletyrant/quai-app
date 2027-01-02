import type { CloudStatus } from "./CloudStatus.ts"
import { type DiscordChannel, DiscordRefusal } from "./DiscordChannel.ts"
import { newHomePost, statusMessage } from "./texts.ts"

/** What is kept from one run to the next. */
export interface NewsMemory {
  /** The message kept up to date. */
  readonly messageId?: string
  /** When each home was last seen linked, by the hash of its id. Absent before the first run. */
  readonly homesSeen?: Readonly<Record<string, number>>
}

export interface NewsStore {
  readonly read: () => Promise<NewsMemory>
  readonly write: (memory: NewsMemory) => Promise<void>
}

/** A home not seen for this long is forgotten, as the privacy policy says. */
export const homeForgottenAfterMs = 365 * 24 * 60 * 60_000

/** Just started, the Cloud has its homes still linking again: their number means nothing yet. */
const homesLinkAgainSeconds = 5 * 60

/** Tells a home already seen without keeping its id. */
export const homeIdHash = async (homeId: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(homeId))
  return [...new Uint8Array(digest).slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** What the Discord channel is told of the hosted Quai Cloud: totals, never anything of one home. */
export class CloudNews {
  readonly #channel: DiscordChannel
  readonly #store: NewsStore

  constructor(channel: DiscordChannel, store: NewsStore) {
    this.#channel = channel
    this.#store = store
  }

  async tell(status: CloudStatus, now: number): Promise<void> {
    if (status.uptimeSeconds < homesLinkAgainSeconds) return
    await this.#tellNewHomes(status, now)
    await this.#updateMessage(statusMessage(status, now))
  }

  /** The first run only learns the homes already there. */
  async #tellNewHomes({ linked }: CloudStatus, now: number): Promise<void> {
    const { homesSeen } = await this.#store.read()
    const homes = await Promise.all(linked.map(({ homeId }) => homeIdHash(homeId)))
    const remembered = Object.fromEntries(
      Object.entries(homesSeen ?? {}).filter(([, seenAt]) => now - seenAt < homeForgottenAfterMs)
    )
    const newHomes = homesSeen === undefined ? [] : homes.filter((home) => !(home in remembered))
    for (const home of homes) if (!newHomes.includes(home)) remembered[home] = now
    await this.#remember({ homesSeen: remembered })

    for (const [index, home] of newHomes.entries()) {
      // Remembered before it is posted: an answer lost on the way leaves a post out rather than posts it twice.
      await this.#remember({ homesSeen: { ...remembered, [home]: now } })
      try {
        await this.#channel.post(newHomePost(homes.length - newHomes.length + index + 1))
      } catch (error) {
        // Discord refused it: told on the next run.
        if (error instanceof DiscordRefusal) await this.#remember({ homesSeen: remembered })
        throw error
      }
      remembered[home] = now
    }
  }

  /** Posted again when someone deleted it on Discord. */
  async #updateMessage(content: string): Promise<void> {
    const { messageId } = await this.#store.read()
    if (messageId !== undefined) {
      try {
        return await this.#channel.edit(messageId, content)
      } catch (error) {
        if (!(error instanceof DiscordRefusal) || error.status !== 404) throw error
      }
    }
    await this.#remember({ messageId: await this.#channel.post(content) })
  }

  async #remember(change: NewsMemory): Promise<void> {
    await this.#store.write({ ...await this.#store.read(), ...change })
  }
}
