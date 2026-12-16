/** A made-up home this Worker serves: its container's name, and the code that pairs any number of iPhones with it. */
export interface MadeUpHome {
  readonly container: string
  readonly code: string
}

/**
 * The homes, by the address they answer on, each in a container of its own: what one's iPhones do,
 * and the Live Activities they hold, never reach the other's. The codes are public: they reach
 * nothing else.
 */
const homes: Readonly<Record<string, MadeUpHome>> = {
  /** The demo home: whoever tries Quai, from the app's first screen or the site. */
  "demo.quai.stream": { container: "quai-demo", code: "QUAIDEMO" },
  /** App Review's, told to Apple alone in the review notes. */
  "review.quai.stream": { container: "quai-review", code: "QUAIREVIEW" }
}

/** The home at this address; none at any other. */
export const homeAt = (hostname: string): MadeUpHome | undefined =>
  Object.hasOwn(homes, hostname) ? homes[hostname] : undefined

/** What an iPhone sends to pair (`POST /api/devices`), only the field the Worker reads. */
interface PairRequest {
  readonly code?: unknown
}

/** This home's code, typed in any case and with spaces around it, like Quai Cloud reads a code. */
export const isCodeOf = (home: MadeUpHome, code: unknown) =>
  typeof code === "string" && code.trim().toUpperCase() === home.code

/** Pairing with the home's code: the body sent on, with the fresh one-time code that stands for it. */
export const withFreshCode = <A extends PairRequest>(body: A, fresh: string): A => ({ ...body, code: fresh })

/**
 * Where a request may go. The demo's console routes answer only the Worker (`/console-api`, a fresh
 * pairing code): from outside, nobody pairs other iPhones' codes or removes the demo's iPhones.
 */
export const isPublic = (path: string) => !path.startsWith("/console-api")
