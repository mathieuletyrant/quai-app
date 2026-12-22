/**
 * A request path as the router reads it: URL dot segments normalized, percent-encoding decoded and
 * duplicate slashes collapsed. Three passes catch nested encoding; anything unsettled or malformed is refused.
 */
export const canonicalPath = (path: string): string | undefined => {
  if (!path.startsWith("/")) return undefined
  let route = path
  for (let pass = 0; pass < 3; pass += 1) {
    try {
      const decoded = decodeURIComponent(new URL(`http://quai${route}`).pathname).replace(/\/{2,}/g, "/")
      if (decoded === route) return decoded
      route = decoded
    } catch {
      return undefined
    }
  }
  return undefined
}
