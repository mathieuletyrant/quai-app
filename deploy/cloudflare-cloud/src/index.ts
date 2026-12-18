// The hosted Quai Cloud on Cloudflare: one container running the generic `cloud` image, behind a
// Worker on cloud.quai.stream. Quai Cloud keeps its homes' links in memory, so every request goes
// to the same instance. A Quai Home's WebSocket keeps the container awake; with none open, it
// sleeps after an hour and starts again on the next request. The container and the Durable Object
// in front of it both stay in the EU. It stores nothing, so a restart only makes each Quai Home
// reconnect, and forgets those offline then, whose iPhones aren't told: the container starts again
// when the Worker's settings changed (a secret added), which a rollout alone doesn't pass on.
import { Container } from "@cloudflare/containers"
import { type CloudSettings, containerEnvironment, needsRestart, settingsFingerprint } from "./environment.ts"

interface Env extends CloudSettings {
  readonly QUAI_CLOUD: DurableObjectNamespace<QuaiCloud>
}

/** The Durable Object's key for the settings the running container was started with. */
const startedWithKey = "startedWith"

export class QuaiCloud extends Container<Env> {
  override defaultPort = 8787
  override sleepAfter = "1h"
  override pingEndpoint = "localhost/api/health"

  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the type Container's constructor takes
  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env)
    this.envVars = containerEnvironment(env)
  }

  /** Once per Durable Object: a new deployment makes a new one, which checks the settings again. */
  private settingsChecked: Promise<void> | undefined

  override async onStart() {
    await this.ctx.storage.put(startedWithKey, await settingsFingerprint(this.envVars ?? {}))
  }

  override async fetch(request: Request) {
    // A failed check leaves the container as it is rather than failing every request.
    this.settingsChecked ??= this.restartOnNewSettings().catch((error: unknown) => {
      console.error("couldn't check the container's settings", error)
    })
    await this.settingsChecked
    return super.fetch(request)
  }

  /** Stops a container running with other settings than the Worker's: the request starts it again with them. */
  private async restartOnNewSettings() {
    const startedWith = await this.ctx.storage.get<string>(startedWithKey)
    const wanted = await settingsFingerprint(this.envVars ?? {})
    if (!needsRestart(startedWith, wanted, this.ctx.container?.running ?? false)) return
    console.log("the Worker's settings changed since the container started: starting it again")
    await this.destroy()
  }
}

export default {
  fetch: (request, env) => env.QUAI_CLOUD.jurisdiction("eu").getByName("quai-cloud").fetch(request)
} satisfies ExportedHandler<Env>
