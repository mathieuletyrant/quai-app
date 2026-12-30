import type { InstanceId } from "@quai/api"
import { Data } from "effect"

/** A service did not answer, refused Quai Home, or isn't configured. */
export class ServiceError extends Data.TaggedError("ServiceError")<{
  readonly service: InstanceId
  readonly message: string
  /** Which failure it is, when Quai Home itself knows: the service gave no answer, or it has no address or key. */
  readonly why?: "unreachable" | "notConfigured"
  readonly cause?: unknown
}> {}

/** Two instances the environment sets can't be told apart, or a variable of one can't be read: in English, printed at startup. */
export class InvalidInstance extends Data.TaggedError("InvalidInstance")<{ readonly message: string }> {}

/** The home key couldn't be read or created. */
export class HomeKeyError extends Data.TaggedError("HomeKeyError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

/** A home document couldn't be read or written, or its key is invalid. */
export class StoreError extends Data.TaggedError("StoreError")<{
  readonly message: string
  readonly cause?: unknown
}> {}
