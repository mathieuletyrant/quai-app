// The demo home and App Review's on Cloudflare: one container each, running the preview server (the real
// Quai Cloud and a fake Quai Home on the recorded fixtures, `apps/cloud/test/preview.ts`), behind
// a Worker on demo.quai.stream and review.quai.stream (`demoPairing.ts`). Each holds everything in memory: once asleep it starts over, so
// each sleeps after a time of its own (`sleepAfterOf`). It pushes with the
// hosted Quai Cloud's APNs key (the Worker's secrets), so a reviewer sees Live Activities: a flow's
// Test, and the demo's own downloads. A home's code pairs any number of iPhones: the Worker trades it for a fresh
// one-time code, which only it can ask for.
// Temporary (docs/temporary-code.md): the demo home is in the app now (`apps/ios/Quai/Demo`); this one answers the
// apps from before it, and App Review.
import { Container } from "@cloudflare/containers"
import {
  demoContainer,
  homeAt,
  isCodeOf,
  isPublic,
  type MadeUpHome,
  reviewContainer,
  type ReviewSettings,
  sleepAfterOf,
  withFreshCode
} from "./demoPairing.ts"
import { containerEnvironment, type DemoSettings } from "./environment.ts"

interface Env extends DemoSettings, ReviewSettings {
  readonly QUAI_DEMO: DurableObjectNamespace<QuaiDemo>
}

export class QuaiDemo extends Container<Env> {
  override defaultPort = 8787
  override pingEndpoint = "localhost/api/health"

  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the type Container's constructor takes
  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env)
    this.envVars = containerEnvironment(env)
    // By id, not by `ctx.id.name`: an alarm may wake the object without its name.
    this.sleepAfter = sleepAfterOf(ctx.id.equals(idOf(env, demoContainer)) ? demoContainer : reviewContainer)
  }
}

const idOf = (env: Env, container: string) => env.QUAI_DEMO.jurisdiction("eu").idFromName(container)

const containerOf = (env: Env, home: MadeUpHome) => env.QUAI_DEMO.jurisdiction("eu").getByName(home.container)

/** A fresh one-time pairing code, from the home's own console route. */
const freshCode = async (env: Env, home: MadeUpHome, origin: string): Promise<string> => {
  const answer = await containerOf(env, home).fetch(
    new Request(`${origin}/console-api/pairing-codes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ serverUrls: [origin] })
    })
  )
  const { code } = await answer.json<{ code: string }>()
  return code
}

/** `POST /api/devices` with the home's code: sent on with a fresh code; anything else as it came. */
const pair = async (request: Request, env: Env, home: MadeUpHome, url: URL): Promise<Response> => {
  const body = await request.clone().json<{ code?: unknown }>().catch(() => null)
  if (body === null || !isCodeOf(home, body.code)) return containerOf(env, home).fetch(request)
  const fresh = await freshCode(env, home, url.origin)
  return containerOf(env, home).fetch(
    new Request(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(withFreshCode(body, fresh))
    })
  )
}

export default {
  fetch: (request, env) => {
    const url = new URL(request.url)
    const home = homeAt(url.hostname, env)
    if (home === undefined || !isPublic(url.pathname)) return new Response("Not found", { status: 404 })
    if (request.method === "POST" && url.pathname === "/api/devices") return pair(request, env, home, url)
    return containerOf(env, home).fetch(request)
  }
} satisfies ExportedHandler<Env>
