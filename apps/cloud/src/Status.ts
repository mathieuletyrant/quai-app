import { Apns } from "@quai/domain/push/Apns.ts"
import { ServerInfo } from "@quai/domain/Version.ts"
import { Clock, Config, Effect, Option, Redacted } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { createHash, timingSafeEqual } from "node:crypto"
import { HomeLinks } from "./home/HomeLinks.ts"

/** An epoch time as ISO 8601, for whoever reads the status. */
const iso = (at: number) => new Date(at).toISOString()

/** Whether the request carries the status token, compared in constant time. */
export const carriesToken = (authorization: string | undefined, token: string): boolean => {
  if (authorization === undefined || !/^bearer /i.test(authorization)) return false
  const digest = (text: string) => createHash("sha256").update(text).digest()
  return timingSafeEqual(digest(authorization.slice("bearer ".length).trim()), digest(token))
}

/**
 * `GET /status`: where this Quai Cloud stands, for whoever runs it, to debug a home's link: its
 * version, its push key, every Quai Home linked (its version and protocol, since when, what waits on
 * it) and those it turned away lately (why, how often). Only what the Cloud holds in memory: home
 * ids and versions, never what a home relays. Behind `QUAI_STATUS_TOKEN` (`Authorization: Bearer`);
 * without it, there is no such page.
 */
export const StatusRoute = HttpRouter.use((router) =>
  Effect.gen(function*() {
    const token = yield* Config.option(Config.Redacted("QUAI_STATUS_TOKEN")).pipe(Effect.orDie)
    if (Option.isNone(token) || Redacted.value(token.value).trim() === "") return
    const secret = Redacted.value(token.value).trim()
    const links = yield* HomeLinks
    const info = yield* ServerInfo
    const apns = yield* Apns
    yield* router.add(
      "GET",
      "/status",
      Effect.gen(function*() {
        const request = yield* HttpServerRequest.HttpServerRequest
        if (!carriesToken(request.headers["authorization"], secret)) {
          return HttpServerResponse.empty({ status: 401 })
        }
        const now = yield* Clock.currentTimeMillis
        const { linked, refused } = yield* links.status
        return HttpServerResponse.jsonUnsafe({
          version: info.version,
          uptimeSeconds: Math.max(0, Math.floor((now - info.startedAt) / 1000)),
          push: { configured: yield* apns.configured },
          linked: linked.map((home) => ({
            ...home,
            connectedAt: iso(home.connectedAt),
            lastHeardAt: iso(home.lastHeardAt)
          })),
          refused: refused.map((refusal) => ({
            ...refusal,
            firstAt: iso(refusal.firstAt),
            lastAt: iso(refusal.lastAt)
          }))
        }, { headers: { "cache-control": "no-store" } })
      })
    )
  })
)
