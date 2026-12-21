import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"

/** The route that says them: the app's screenshot tests ask it, with the iPhone's token. */
export const previewRequestsPath = "/preview/requests"

/** "GET /api/fixes" for `GET /api/fixes?library=id`: a read is the same whatever its query. */
const routeOf = (request: HttpServerRequest.HttpServerRequest) => `${request.method} ${request.url.split("?")[0]}`

const tokenOf = (request: HttpServerRequest.HttpServerRequest): string | undefined => {
  const authorization = request.headers["authorization"]
  return authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : undefined
}

/**
 * The preview server's count of the requests each iPhone made, by its token: `GET
 * /preview/requests` says the caller's, `{ "GET /api/library": 1 }`. The app's tests check with it
 * that a screen reads what it shows once, not twice.
 */
export const PreviewRequestsLive = Layer.unwrap(Effect.sync(() => {
  const counts = new Map<string, Map<string, number>>()
  const counting = HttpRouter.middleware((httpEffect) =>
    Effect.gen(function*() {
      const request = yield* HttpServerRequest.HttpServerRequest
      const token = tokenOf(request)
      if (token !== undefined && !request.url.startsWith(previewRequestsPath)) {
        const routes = counts.get(token) ?? new Map<string, number>()
        routes.set(routeOf(request), (routes.get(routeOf(request)) ?? 0) + 1)
        counts.set(token, routes)
      }
      return yield* httpEffect
    }), { global: true })
  const said = HttpRouter.add("GET", previewRequestsPath, (request) => {
    const token = tokenOf(request)
    if (token === undefined) return Effect.succeed(HttpServerResponse.empty({ status: 401 }))
    return Effect.succeed(HttpServerResponse.jsonUnsafe(Object.fromEntries(counts.get(token) ?? [])))
  })
  return Layer.mergeAll(counting, said)
}))
