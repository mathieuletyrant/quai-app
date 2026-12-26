import { say, type UpdateRequired } from "@quai/api"

/** What the Cloud remembers of the Quai Homes it turned away, in memory only. */
export const Timing = {
  /** A refusal is forgotten this long after its last try: a home that stopped trying is gone. */
  keptMs: 24 * 60 * 60_000
} as const

/** At most this many refusals are remembered at once; past it, the one not tried for the longest goes. */
export const maxRefusals = 200

/** Which side a protocol refusal says to update. */
export type Outdated = UpdateRequired["outdated"]

/** One Quai Home turned away at its handshake, and how often since. */
export interface Refusal {
  /** Known once it proved its key: a refusal before that (a bad proof) names no home. */
  readonly homeId: string | null
  readonly homeVersion: string
  readonly protocol: number
  readonly reason: string
  /** Its protocol is out of the Cloud's range: which side to update. */
  readonly outdated: Outdated | null
  readonly firstAt: number
  readonly lastAt: number
  readonly count: number
}

/** What a refusal is told apart by: its home, else what it said of itself. */
const keyOf = (refusal: Pick<Refusal, "homeId" | "homeVersion" | "protocol" | "reason">) =>
  refusal.homeId ?? `${refusal.homeVersion}|${refusal.protocol}|${refusal.reason}`

/**
 * Which side a Quai Home's protocol says to update, against the Cloud's range: null when it is in
 * the range.
 */
export const outdatedSide = (
  protocol: number,
  range: { readonly min: number; readonly max: number }
): Outdated | null => protocol < range.min ? "quaiHome" : protocol > range.max ? "quaiCloud" : null

/**
 * What the app is told while its Quai Home is refused for its version: what to update, in words. In every language
 * (`say`): whoever answers the app with it reads it in the request's.
 */
export const updateMessage = (refusal: Pick<Refusal, "homeVersion" | "outdated">, cloudVersion: string): string =>
  refusal.outdated === "quaiCloud"
    ? say({
      en: `Quai Cloud ${cloudVersion} is too old for this home's Quai Home ${refusal.homeVersion}: update Quai Cloud.`,
      fr:
        `Quai Cloud ${cloudVersion} est trop ancien pour le Quai Home ${refusal.homeVersion} de cette maison\u00a0: mettez à jour Quai Cloud.`
    })
    : say({
      en:
        `This home's Quai Home ${refusal.homeVersion} is too old for Quai Cloud ${cloudVersion}: update Quai Home on your server.`,
      fr:
        `Le Quai Home ${refusal.homeVersion} de cette maison est trop ancien pour Quai Cloud ${cloudVersion}\u00a0: mettez à jour Quai Home sur votre serveur.`
    })

/**
 * The Quai Homes the Cloud refused lately: for the app of a home refused for its version, which is
 * told to update rather than that its home is offline, and for the Cloud's status. Kept in memory,
 * at most `maxRefusals`, each forgotten `Timing.keptMs` after its last try or once its home is welcomed.
 */
export const makeRefusalLedger = () => {
  const refusals = new Map<string, Refusal>()

  const forgetOld = (now: number) => {
    for (const [key, refusal] of refusals) if (now - refusal.lastAt >= Timing.keptMs) refusals.delete(key)
  }

  return {
    /** A Quai Home was refused now. */
    refused: (refusal: Omit<Refusal, "firstAt" | "lastAt" | "count">, now: number): Refusal => {
      forgetOld(now)
      const key = keyOf(refusal)
      const before = refusals.get(key)
      const kept: Refusal = {
        ...refusal,
        firstAt: before?.firstAt ?? now,
        lastAt: now,
        count: (before?.count ?? 0) + 1
      }
      refusals.delete(key)
      refusals.set(key, kept)
      // The Map keeps the order of insertion: the first one is the one not tried for the longest.
      if (refusals.size > maxRefusals) refusals.delete(refusals.keys().next().value!)
      return kept
    },
    /** The home linked: nothing to tell its app any more. */
    welcomed: (homeId: string) => void refusals.delete(homeId),
    /** The home's last refusal, while its protocol is the reason and it still tries. */
    outdatedOf: (homeId: string, now: number): Refusal | null => {
      const refusal = refusals.get(homeId)
      return refusal !== undefined && refusal.outdated !== null && now - refusal.lastAt < Timing.keptMs
        ? refusal
        : null
    },
    /** Every refusal still remembered, the latest first. */
    recent: (now: number): ReadonlyArray<Refusal> => {
      forgetOld(now)
      return [...refusals.values()].reverse()
    }
  }
}

export type RefusalLedger = ReturnType<typeof makeRefusalLedger>
