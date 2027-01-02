// What our Discord's Quai Cloud channel shows: every 30 minutes, this Worker reads the hosted Cloud's status, updates
// one message and posts what is new (a home, an outage). It is apart from Quai Cloud, which knows nothing of Discord.
import { DurableObject } from "cloudflare:workers"
import { CloudNews, type NewsMemory } from "./CloudNews.ts"
import { StatusReader } from "./CloudStatus.ts"
import { DiscordChannel } from "./DiscordChannel.ts"

interface Env {
  readonly QUAI_COMMUNITY: DurableObjectNamespace<QuaiCommunity>
  readonly QUAI_STATUS_URL: string
  readonly QUAI_MINIMUM_HOMES: string
  readonly QUAI_STATUS_TOKEN?: string
  readonly QUAI_DISCORD_CLOUD_WEBHOOK?: string
}

const memoryKey = "memory"

/** Keeps what was already told, in the EU. */
export class QuaiCommunity extends DurableObject<Env> {
  async tell(): Promise<void> {
    const { QUAI_DISCORD_CLOUD_WEBHOOK: webhook, QUAI_STATUS_TOKEN: token } = this.env
    if (!webhook || !token) {
      console.warn("QUAI_DISCORD_CLOUD_WEBHOOK or QUAI_STATUS_TOKEN isn't set: nothing is told")
      return
    }
    const { storage } = this.ctx
    const news = new CloudNews({
      statusReader: new StatusReader({
        url: this.env.QUAI_STATUS_URL,
        token,
        wait: (milliseconds) => scheduler.wait(milliseconds)
      }),
      channel: new DiscordChannel(webhook),
      store: {
        read: async () => await storage.get<NewsMemory>(memoryKey) ?? {},
        write: (memory) => storage.put(memoryKey, memory)
      },
      minimumHomes: Number(this.env.QUAI_MINIMUM_HOMES)
    })
    await news.tell(Date.now())
  }
}

export default {
  scheduled: (_controller, env) => env.QUAI_COMMUNITY.jurisdiction("eu").getByName("quai-community").tell()
} satisfies ExportedHandler<Env>
