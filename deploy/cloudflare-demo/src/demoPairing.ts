import { canonicalPath } from "@quai/api/Path"

/** The Worker's secret for the Review home: the code App Review pairs with. */
export interface ReviewSettings {
  readonly QUAI_REVIEW_CODE?: string
}

export const demoContainer = "quai-demo"
export const reviewContainer = "quai-review"

/**
 * How long a container stays up without a request; asleep, it costs nothing and forgets its iPhones.
 * Cloudflare bills each one for every second it is up: with the hosted Quai Cloud always up, these times
 * keep the three within what the plan includes. The review home's is longer, for App Review's pauses.
 */
export const sleepAfterOf = (container: string) => container === demoContainer ? "10m" : "1h"

/** A made-up home this Worker serves: its container's name, and the code that pairs any number of iPhones with it. */
export interface MadeUpHome {
  readonly container: string
  /** None: the home pairs nobody. */
  readonly code: string | undefined
}

/**
 * The home at this address; none at any other. Each is in a container of its own: what one's
 * iPhones do, and the Live Activities they hold, never reach the other's.
 */
export const homeAt = (hostname: string, settings: ReviewSettings): MadeUpHome | undefined => {
  switch (hostname) {
    // The demo home: whoever tries Quai, from the app's first screen or the site. Its code is public.
    case "demo.quai.stream":
      return { container: demoContainer, code: "QUAIDEMO" }
    // App Review's: its code is told to Apple alone, in the review notes, so it isn't written here.
    case "review.quai.stream":
      return { container: reviewContainer, code: settings.QUAI_REVIEW_CODE?.trim().toUpperCase() || undefined }
    default:
      return undefined
  }
}

/** What an iPhone sends to pair (`POST /api/devices`), only the field the Worker reads. */
interface PairRequest {
  readonly code?: unknown
}

/** This home's code, typed in any case and with spaces around it, like Quai Cloud reads a code. */
export const isCodeOf = (home: MadeUpHome, code: unknown) =>
  home.code !== undefined && typeof code === "string" && code.trim().toUpperCase() === home.code

/** Pairing with the home's code: the body sent on, with the fresh one-time code that stands for it. */
export const withFreshCode = <A extends PairRequest>(body: A, fresh: string): A => ({ ...body, code: fresh })

/**
 * Where a request may go: the app's routes. The demo's console routes answer only the Worker
 * (`/console-api`, a fresh pairing code): from outside, nobody pairs other iPhones' codes or removes
 * the demo's iPhones. The rest is robots looking for flaws, which would wake the container.
 */
export const isPublic = (path: string) => {
  const route = canonicalPath(path)
  return route !== undefined && route.startsWith("/api/")
}
