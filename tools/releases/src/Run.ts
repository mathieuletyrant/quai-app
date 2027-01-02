/** One run of the workflow: says each step, and in a preview writes nothing anywhere. */
export class Run {
  readonly preview: boolean
  readonly said: Array<string> = []

  constructor(preview: boolean) {
    this.preview = preview
  }

  say(line: string): void {
    this.said.push(line)
    console.log(line)
  }

  async write(step: string, action: () => Promise<unknown>): Promise<void> {
    this.say(this.preview ? `Would ${step}` : `Now: ${step}`)
    if (!this.preview) await action()
  }
}

/** A JSON API's answer. A refusal names the service and its reason, never the address: Discord's is a secret. */
export const readJson = async <Answer>(service: string, response: Response): Promise<Answer> => {
  const text = await response.text()
  if (!response.ok) throw new Error(`${service} answered ${response.status}: ${text.slice(0, 500)}`)
  return JSON.parse(text || "null")
}
