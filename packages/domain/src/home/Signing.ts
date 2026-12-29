import type { CurrentDevice } from "@quai/api"
import { Effect } from "effect"

/** The iPhone that asks. */
export type Asking = Pick<CurrentDevice["Service"], "name" | "signs">

/**
 * Only for an iPhone that signs its requests: Quai Cloud, which carries them, could make one for an
 * iPhone known by its token alone. What deletes or restarts asks this first.
 */
export const signing = <E>(device: Pick<Asking, "signs">, refused: () => E): Effect.Effect<void, E> =>
  device.signs ? Effect.void : Effect.fail(refused())
