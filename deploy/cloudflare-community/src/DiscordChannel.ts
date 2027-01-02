/** Discord answered no: nothing was posted. Never names the webhook's address, which is a secret. */
export class DiscordRefusal extends Error {
  readonly status: number

  constructor(status: number, reason: string) {
    super(`Discord answered ${status}: ${reason.slice(0, 500)}`)
    this.status = status
  }
}

/** The Discord channel behind a webhook. */
export class DiscordChannel {
  readonly #webhook: string

  constructor(webhook: string) {
    this.#webhook = webhook
  }

  /** The id of the message posted. */
  async post(content: string): Promise<string> {
    const message: { id: string } = await (await this.#send("POST", "?wait=true", content)).json()
    return message.id
  }

  async edit(messageId: string, content: string): Promise<void> {
    await (await this.#send("PATCH", `/messages/${messageId}`, content)).body?.cancel()
  }

  async #send(method: string, path: string, content: string): Promise<Response> {
    const response = await fetch(`${this.#webhook}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(20_000)
    })
    if (!response.ok) throw new DiscordRefusal(response.status, await response.text())
    return response
  }
}
